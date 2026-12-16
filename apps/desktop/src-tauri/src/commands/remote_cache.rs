use std::path::PathBuf;
use std::sync::Arc;

use percent_encoding::percent_decode_str;
use serde::Serialize;
use tauri::{Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::commands::documents::MARKDOWN_FILTER_EXTENSIONS;
use crate::commands::remote_documents::OfflineCopies;
use crate::documents::{
    DocumentAccessList, DocumentError, LineEnding, detect_line_ending, is_reserved_device_name,
    locate_document, validated_file_name, with_markdown_extension, write_bytes_atomically,
};
use crate::remote_documents::{
    CacheLimit, CacheSize, RemoteCache, RemoteCacheError, StoredCopy, is_canonical_web_key,
};

const FALLBACK_COPY_NAME: &str = "document.md";

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedRemoteDocument {
    final_address: String,
    text: String,
    encoding: &'static str,
    has_byte_order_mark: bool,
    has_decoding_errors: bool,
    line_ending: LineEnding,
    etag: Option<String>,
    last_modified: Option<String>,
    fetched_at_ms: u64,
    images_allowed: bool,
}

/// Shows a web document from its offline copy, without any request; `notStored` when there is none.
#[tauri::command]
pub async fn open_cached_remote_document(
    document_key: String,
    window: WebviewWindow,
    offline: State<'_, OfflineCopies>,
) -> Result<CachedRemoteDocument, RemoteCacheError> {
    open_for_window(&offline, window.label(), document_key).await
}

/// How much the offline copies of web documents take.
#[tauri::command]
pub async fn remote_cache_size(
    cache: State<'_, Arc<RemoteCache>>,
) -> Result<CacheSize, RemoteCacheError> {
    let cache = Arc::clone(&cache);
    in_background(move || cache.size()).await
}

/// Removes every offline copy of a web document; recent documents, favourites and settings stay.
#[tauri::command]
pub async fn clear_remote_cache(
    cache: State<'_, Arc<RemoteCache>>,
) -> Result<usize, RemoteCacheError> {
    let cache = Arc::clone(&cache);
    in_background(move || cache.clear()).await
}

/// Sets how much the offline copies may take, from the privacy settings, and removes the copies of
/// closed documents at once until the rest fit; returns how many were removed.
#[tauri::command]
pub async fn set_remote_cache_limit(
    megabytes: u32,
    offline: State<'_, OfflineCopies>,
) -> Result<usize, RemoteCacheError> {
    apply_cache_limit(&offline, megabytes).await
}

/// The copies of tabs open in any window stay, even when the cache is then over its limit.
async fn apply_cache_limit(
    offline: &OfflineCopies,
    megabytes: u32,
) -> Result<usize, RemoteCacheError> {
    let limit = CacheLimit::clamped_from_megabytes(megabytes);
    let cache = Arc::clone(&offline.cache);
    let open_tab_keys = offline.open_tabs.open_anywhere();
    in_background(move || cache.set_limit(limit, &open_tab_keys)).await
}

/// Records that the reader allowed web pictures in this document, so the picture protocol may
/// fetch them. An organisation that blocks web pictures refuses the request outright, rather than
/// recording an answer the protocol would then ignore.
#[tauri::command]
pub async fn allow_remote_images(
    document_key: String,
    offline: State<'_, OfflineCopies>,
) -> Result<(), RemoteCacheError> {
    record_images_allowed(&offline, document_key).await
}

async fn record_images_allowed(
    offline: &OfflineCopies,
    document_key: String,
) -> Result<(), RemoteCacheError> {
    if offline.are_remote_images_blocked {
        return Err(RemoteCacheError::InvalidRequest);
    }
    let cache = Arc::clone(&offline.cache);
    in_background(move || cache.allow_images(&document_key)).await
}

/// Asks where to keep a copy of a web document and writes the bytes as they were fetched; returns
/// the saved path, or `None` on cancel. The window names only the document and the fetch time of the
/// version it shows, never a path or bytes.
#[tauri::command]
pub async fn save_remote_document_copy(
    document_key: String,
    fetched_at_ms: u64,
    window: WebviewWindow,
    offline: State<'_, OfflineCopies>,
) -> Result<Option<String>, RemoteCacheError> {
    if !is_canonical_web_key(&document_key) {
        return Err(RemoteCacheError::InvalidRequest);
    }
    let cache = Arc::clone(&offline.cache);
    let access = Arc::clone(&window.state::<Arc<DocumentAccessList>>());
    in_background(move || {
        let bytes = cache.stored_bytes(&document_key, fetched_at_ms)?;
        #[cfg(feature = "webdriver")]
        if let Some(chosen) = ui_test_saved_file(&window)? {
            return write_copy_to(&access, &bytes, chosen).map(Some);
        }
        // Owned by the window, so the dialog is modal.
        let Some(chosen) = window
            .dialog()
            .file()
            .set_parent(&window)
            .add_filter("Markdown", &MARKDOWN_FILTER_EXTENSIONS)
            .set_file_name(suggested_copy_name(&document_key))
            .blocking_save_file()
            .and_then(|file| file.into_path().ok())
        else {
            return Ok(None);
        };
        write_copy_to(&access, &bytes, chosen).map(Some)
    })
    .await
}

/// UI tests cannot reach the system save dialog, so the UI test app answers it with the file in
/// `MDX_UI_TEST_SAVED_FILE`, which must lie in the temporary folder, clear of the app's own.
#[cfg(feature = "webdriver")]
fn ui_test_saved_file(window: &WebviewWindow) -> Result<Option<PathBuf>, RemoteCacheError> {
    use crate::ui_test_identity::{SAVED_FILE_VARIABLE, saved_test_file, ui_test_variable};

    let Some(file) = ui_test_variable(&window.config().identifier, SAVED_FILE_VARIABLE) else {
        return Ok(None);
    };
    let real_folders = crate::app_setup::real_app_folders(window);
    let real_paths: Vec<&std::path::Path> = real_folders.iter().map(PathBuf::as_path).collect();
    saved_test_file(&file, &real_paths)
        .map(Some)
        .map_err(|_| RemoteCacheError::NotSaved)
}

/// The last part of the address path, readable, or a plain name when it could mislead or is not a
/// safe file name.
fn suggested_copy_name(document_key: &str) -> String {
    let path = document_key.split(['?', '#']).next().unwrap_or_default();
    let last_part = path.rsplit('/').next().unwrap_or_default();
    let decoded = percent_decode_str(last_part).decode_utf8_lossy();
    match validated_file_name(&decoded) {
        Ok(name) if is_plain_file_name(name) => name.to_owned(),
        _ => FALLBACK_COPY_NAME.to_owned(),
    }
}

fn is_plain_file_name(name: &str) -> bool {
    let is_plain_character = |character: char| {
        !character.is_control()
            && !is_format_control(character)
            && !r#"<>:"/\|?*%"#.contains(character)
    };
    name.chars().all(is_plain_character)
        && !name.ends_with(['.', ' '])
        && !is_reserved_device_name(name)
}

/// Invisible characters that change how a name reads, such as a right-to-left override that shows
/// `dm.exe` as `exe.md`.
fn is_format_control(character: char) -> bool {
    matches!(
        character,
        '\u{00AD}'
            | '\u{061C}'
            | '\u{180E}'
            | '\u{200B}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{206F}'
            | '\u{FEFF}'
            | '\u{FFF9}'..='\u{FFFB}'
    )
}

fn write_copy_to(
    access: &DocumentAccessList,
    bytes: &[u8],
    chosen: PathBuf,
) -> Result<String, RemoteCacheError> {
    let write = || -> Result<String, DocumentError> {
        let destination = with_markdown_extension(chosen);
        access.check_writable_destination(&destination)?;
        write_bytes_atomically(&destination, bytes)?;
        access.grant_folder_of(&destination)?;
        Ok(locate_document(&destination)?.display_path)
    };
    write().map_err(|_| RemoteCacheError::NotSaved)
}

/// The tab joins the window's open tabs before the read waits, so a later fetch never pushes its
/// copy out and a window closed meanwhile stays forgotten.
async fn open_for_window(
    offline: &OfflineCopies,
    window: &str,
    document_key: String,
) -> Result<CachedRemoteDocument, RemoteCacheError> {
    if !is_canonical_web_key(&document_key) {
        return Err(RemoteCacheError::InvalidRequest);
    }
    offline.open_tabs.add(window, &document_key);
    let cache = Arc::clone(&offline.cache);
    let mut answer = in_background(move || open_cached_copy(&cache, &document_key)).await?;
    answer.images_allowed &= !offline.are_remote_images_blocked;
    Ok(answer)
}

fn open_cached_copy(
    cache: &RemoteCache,
    document_key: &str,
) -> Result<CachedRemoteDocument, RemoteCacheError> {
    cache.open(document_key).map(answer_of)
}

fn answer_of(copy: StoredCopy) -> CachedRemoteDocument {
    CachedRemoteDocument {
        final_address: copy.final_address,
        line_ending: detect_line_ending(&copy.decoded.text),
        text: copy.decoded.text,
        encoding: copy.decoded.encoding,
        has_byte_order_mark: copy.decoded.has_byte_order_mark,
        has_decoding_errors: copy.decoded.has_decoding_errors,
        etag: copy.validators.etag,
        last_modified: copy.validators.last_modified,
        fetched_at_ms: copy.fetched_at_ms,
        images_allowed: copy.images_allowed,
    }
}

async fn in_background<Output: Send + 'static>(
    work: impl FnOnce() -> Result<Output, RemoteCacheError> + Send + 'static,
) -> Result<Output, RemoteCacheError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| RemoteCacheError::StorageUnavailable)?
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use serde_json::json;

    use super::*;
    use crate::organisation_policies::PolicySnapshot;
    use crate::remote_documents::{
        CopyToStore, DocumentRequest, FetchOutcome, FixtureFetcher, OpenWebTabs, RemoteError,
        RemoteRequests, Validators,
    };

    const GUIDE_KEY: &str = "https://fixtures.mdx.test/docs/guide.md";

    /// Fetches the fixture guide through the moved address and keeps it, as a fetch will; returns
    /// the requests and the fetched text.
    fn fetch_and_store(cache: &RemoteCache) -> (RemoteRequests<FixtureFetcher>, String) {
        let requests =
            RemoteRequests::new(FixtureFetcher::for_ui_tests(), &PolicySnapshot::default());
        let request = DocumentRequest {
            address: "https://fixtures.mdx.test/moved.md".to_owned(),
            validators: Validators::default(),
        };
        let Ok(FetchOutcome::Fetched(document)) =
            tauri::async_runtime::block_on(requests.fetch("main", "r1", &request))
        else {
            panic!("the fixture guide was not fetched");
        };
        let copy = CopyToStore {
            key: GUIDE_KEY,
            document: &document,
            fetched_at_ms: 1_796_119_200_000,
            clear_count_at_fetch: 0,
        };
        cache.store(&copy, &HashSet::new()).unwrap();
        (requests, document.decoded.text)
    }

    #[test]
    fn cached_open_without_fetch_answers_the_stored_document() {
        let folder = tempfile::tempdir().unwrap();
        let (requests, fetched_text) = fetch_and_store(&RemoteCache::new(folder.path()));
        let requests_before = requests.fetcher().requests().len();

        let answer = open_cached_copy(&RemoteCache::new(folder.path()), GUIDE_KEY).unwrap();

        assert_eq!(requests.fetcher().requests().len(), requests_before);
        assert_eq!(
            serde_json::to_value(&answer).unwrap(),
            json!({
                "finalAddress": "https://fixtures.mdx.test/docs/guide.md",
                "text": fetched_text,
                "encoding": "UTF-8",
                "hasByteOrderMark": false,
                "hasDecodingErrors": false,
                "lineEnding": "lf",
                "etag": "\"guide-v1\"",
                "lastModified": "Tue, 01 Dec 2026 10:00:00 GMT",
                "fetchedAtMs": 1_796_119_200_000_u64,
                "imagesAllowed": false
            })
        );
    }

    #[test]
    fn missing_entry_reported_as_not_stored_to_the_window() {
        let folder = tempfile::tempdir().unwrap();

        let failure = open_cached_copy(&RemoteCache::new(folder.path()), GUIDE_KEY).unwrap_err();

        assert_eq!(
            serde_json::to_value(failure).unwrap(),
            json!({ "code": "notStored" })
        );
    }

    #[test]
    fn refuses_a_key_that_is_not_a_web_document_before_reading_the_cache() {
        let folder = tempfile::tempdir().unwrap();
        let too_long = format!("https://fixtures.mdx.test/{}", "a".repeat(2048));
        for key in [
            "",
            r"C:\Users\tester\Documents\MDX Notes\protected\secret.md",
            "untitled:1",
            "http://fixtures.mdx.test/docs/guide.md",
            "https://fixtures.mdx.test/docs/guide.md#part",
            "https://fixtures.mdx.test/docs/../guide.md",
            too_long.as_str(),
        ] {
            let result = open_cached_copy(&RemoteCache::new(folder.path()), key);

            assert_eq!(result, Err(RemoteCacheError::InvalidRequest), "{key:?}");
        }
        assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 0);
    }

    fn offline_in(folder: &tempfile::TempDir) -> OfflineCopies {
        OfflineCopies {
            cache: Arc::new(RemoteCache::new(folder.path())),
            open_tabs: OpenWebTabs::default(),
            are_remote_images_blocked: false,
        }
    }

    fn open_in_main(offline: &OfflineCopies) -> Result<CachedRemoteDocument, RemoteCacheError> {
        tauri::async_runtime::block_on(open_for_window(offline, "main", GUIDE_KEY.to_owned()))
    }

    fn allow_images_in(
        offline: &OfflineCopies,
        document_key: &str,
    ) -> Result<(), RemoteCacheError> {
        tauri::async_runtime::block_on(record_images_allowed(offline, document_key.to_owned()))
    }

    #[test]
    fn policy_on_still_shows_a_tab_from_its_offline_copy_without_a_request() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);
        let (_, fetched_text) = fetch_and_store(&offline.cache);
        let turned_off = RemoteRequests::new(
            FixtureFetcher::for_ui_tests(),
            &PolicySnapshot {
                is_url_open_turned_off: true,
                ..PolicySnapshot::default()
            },
        );
        let refresh = DocumentRequest {
            address: GUIDE_KEY.to_owned(),
            validators: Validators::default(),
        };

        let refreshed = tauri::async_runtime::block_on(turned_off.fetch("main", "r2", &refresh));
        let shown = open_in_main(&offline).unwrap();

        assert_eq!(refreshed, Err(RemoteError::TurnedOffByOrganisation));
        assert!(turned_off.fetcher().requests().is_empty());
        assert_eq!(shown.text, fetched_text);
    }

    #[test]
    fn images_blocked_by_policy_never_lets_a_shown_copy_load_its_images() {
        let folder = tempfile::tempdir().unwrap();
        let offline = OfflineCopies {
            are_remote_images_blocked: true,
            ..offline_in(&folder)
        };
        fetch_and_store(&offline.cache);
        offline.cache.allow_images(GUIDE_KEY).unwrap();

        let shown = open_in_main(&offline).unwrap();

        assert!(!shown.images_allowed);
    }

    #[test]
    fn images_the_user_allowed_stay_allowed_when_the_policy_is_not_set() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);
        fetch_and_store(&offline.cache);
        offline.cache.allow_images(GUIDE_KEY).unwrap();

        let shown = open_in_main(&offline).unwrap();

        assert!(shown.images_allowed);
    }

    #[test]
    fn allowing_web_pictures_lets_the_copy_load_them() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);
        fetch_and_store(&offline.cache);

        let answer = allow_images_in(&offline, GUIDE_KEY);

        assert_eq!(answer, Ok(()));
        assert_eq!(offline.cache.are_images_allowed(GUIDE_KEY), Ok(true));
    }

    #[test]
    fn an_organisation_that_blocks_web_pictures_refuses_to_record_an_answer() {
        let folder = tempfile::tempdir().unwrap();
        let offline = OfflineCopies {
            are_remote_images_blocked: true,
            ..offline_in(&folder)
        };
        fetch_and_store(&offline.cache);

        let answer = allow_images_in(&offline, GUIDE_KEY);

        assert_eq!(answer, Err(RemoteCacheError::InvalidRequest));
        assert_eq!(offline.cache.are_images_allowed(GUIDE_KEY), Ok(false));
    }

    #[test]
    fn allowing_web_pictures_in_a_document_that_is_not_an_address_is_refused() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);

        let answer = allow_images_in(&offline, "not an address");

        assert_eq!(answer, Err(RemoteCacheError::InvalidRequest));
    }

    #[test]
    fn allowing_web_pictures_in_a_document_with_no_copy_is_refused() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);

        let answer = allow_images_in(&offline, GUIDE_KEY);

        assert_eq!(answer, Err(RemoteCacheError::NotStored));
    }

    #[test]
    fn a_tab_opened_from_its_copy_joins_the_window_s_open_tabs() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);
        fetch_and_store(&offline.cache);

        tauri::async_runtime::block_on(open_for_window(&offline, "main", GUIDE_KEY.to_owned()))
            .unwrap();

        assert_eq!(
            offline.open_tabs.open_anywhere(),
            HashSet::from([GUIDE_KEY.to_owned()])
        );
    }

    #[test]
    fn a_tab_whose_copy_is_not_stored_still_joins_the_window_s_open_tabs() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);

        let failure =
            tauri::async_runtime::block_on(open_for_window(&offline, "main", GUIDE_KEY.to_owned()));

        assert_eq!(failure, Err(RemoteCacheError::NotStored));
        assert_eq!(
            offline.open_tabs.open_anywhere(),
            HashSet::from([GUIDE_KEY.to_owned()])
        );
    }

    #[test]
    fn a_key_that_is_not_a_web_document_adds_no_open_tab() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);

        let failure = tauri::async_runtime::block_on(open_for_window(
            &offline,
            "main",
            "https://fixtures.mdx.test/docs/guide.md#part".to_owned(),
        ));

        assert_eq!(failure, Err(RemoteCacheError::InvalidRequest));
        assert_eq!(offline.open_tabs.open_anywhere(), HashSet::new());
    }

    #[test]
    fn copy_keeps_the_bytes_in_the_file_the_user_chose() {
        let folder = tempfile::tempdir().unwrap();
        let bytes = b"\xEF\xBB\xBF# Guide\r\nText\r\n";
        let access = DocumentAccessList::default();

        let saved = write_copy_to(&access, bytes, folder.path().join("guide copy")).unwrap();

        let destination = folder.path().join("guide copy.md");
        assert_eq!(std::fs::read(&destination).unwrap(), bytes);
        assert!(saved.ends_with("guide copy.md"));
        assert_eq!(
            std::fs::read_dir(folder.path()).unwrap().count(),
            1,
            "no temporary file stays behind"
        );
    }

    #[test]
    fn copy_to_a_chosen_program_name_is_kept_as_markdown() {
        let folder = tempfile::tempdir().unwrap();
        let access = DocumentAccessList::default();

        write_copy_to(&access, b"# Guide\n", folder.path().join("evil.exe")).unwrap();

        assert_eq!(
            std::fs::read(folder.path().join("evil.exe.md")).unwrap(),
            b"# Guide\n"
        );
        assert!(!folder.path().join("evil.exe").exists());
    }

    #[test]
    fn copy_to_a_folder_that_is_gone_is_reported_as_not_saved() {
        let folder = tempfile::tempdir().unwrap();
        let access = DocumentAccessList::default();
        let chosen = folder.path().join("gone").join("guide.md");

        let saved = write_copy_to(&access, b"# Guide\n", chosen);

        assert_eq!(saved, Err(RemoteCacheError::NotSaved));
        assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 0);
    }

    const DOCS: &str = "https://fixtures.mdx.test/docs/";

    #[test]
    fn suggests_the_last_part_of_the_address_as_the_copy_name() {
        let cases = [
            ("guide.md", "guide.md"),
            ("read%20me.md", "read me.md"),
            ("guide.md?ref=main", "guide.md"),
            ("guide.md?path=a/b.md", "guide.md"),
            ("guide.md#part", "guide.md"),
        ];

        for (path, expected) in cases {
            assert_eq!(
                suggested_copy_name(&format!("{DOCS}{path}")),
                expected,
                "{path}"
            );
        }
    }

    #[test]
    fn suggests_a_plain_name_for_an_address_whose_last_part_is_not_a_safe_file_name() {
        let paths = [
            "a%2F..%2Fb.md",
            "%2E%2E",
            "",
            "x%3F.md",
            "NUL.md",
            "%E2%80%AEdm.exe",
            "%0Aa.md",
            "%25APPDATA%25",
            "guide.md.",
            "guide.md%20",
            "a%E2%80%8Bb.md",
        ];

        for path in paths {
            assert_eq!(
                suggested_copy_name(&format!("{DOCS}{path}")),
                FALLBACK_COPY_NAME,
                "{path}"
            );
        }
        assert_eq!(
            suggested_copy_name("https://fixtures.mdx.test/"),
            FALLBACK_COPY_NAME
        );
    }

    #[test]
    fn reports_the_size_of_the_offline_copies() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let (_, fetched_text) = fetch_and_store(&cache);

        let size = serde_json::to_value(cache.size().unwrap()).unwrap();

        assert_eq!(size, json!({ "bytes": fetched_text.len(), "copies": 1 }));
    }

    #[test]
    fn a_lower_cache_limit_removes_the_copies_of_closed_documents_at_once() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);
        fetch_and_store(&offline.cache);

        let removed = tauri::async_runtime::block_on(apply_cache_limit(&offline, 0)).unwrap();

        assert_eq!(removed, 1);
        assert_eq!(
            offline.cache.open(GUIDE_KEY),
            Err(RemoteCacheError::NotStored)
        );
        assert_eq!(offline.cache.limit(), CacheLimit::clamped_from_megabytes(0));
    }

    #[test]
    fn a_lower_cache_limit_never_removes_the_copy_of_an_open_tab() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);
        fetch_and_store(&offline.cache);
        offline.open_tabs.add("second", GUIDE_KEY);

        let removed = tauri::async_runtime::block_on(apply_cache_limit(&offline, 0)).unwrap();

        assert_eq!(removed, 0);
        assert!(offline.cache.open(GUIDE_KEY).is_ok());
    }

    #[test]
    fn a_cache_limit_above_1000_mb_is_kept_as_1000_mb() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);

        tauri::async_runtime::block_on(apply_cache_limit(&offline, u32::MAX)).unwrap();

        assert_eq!(
            offline.cache.limit(),
            CacheLimit::clamped_from_megabytes(1000)
        );
    }

    #[test]
    fn a_cache_limit_that_is_not_a_whole_number_of_megabytes_is_refused() {
        for value in [json!(-1), json!(1.5), json!("100"), json!(null)] {
            assert!(serde_json::from_value::<u32>(value).is_err());
        }
    }

    #[test]
    fn clear_only_offline_copies_keeps_the_other_files_of_the_data_folder() {
        let data = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(&data.path().join("Cache").join("remote"));
        fetch_and_store(&cache);
        std::fs::write(data.path().join("app-state.json"), "{}").unwrap();

        let cleared = cache.clear().unwrap();

        assert_eq!(cleared, 1);
        assert_eq!(cache.open(GUIDE_KEY), Err(RemoteCacheError::NotStored));
        assert!(data.path().join("app-state.json").exists());
    }
}
