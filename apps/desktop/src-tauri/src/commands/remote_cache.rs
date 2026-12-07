use std::sync::Arc;

use serde::Serialize;
use tauri::{State, WebviewWindow};

use crate::commands::remote_documents::OfflineCopies;
use crate::documents::{LineEnding, detect_line_ending};
use crate::remote_documents::{
    CacheSize, RemoteCache, RemoteCacheError, StoredCopy, is_canonical_web_key,
};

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
        CacheLimit, CacheRules, CopyToStore, DocumentRequest, FetchOutcome, FixtureFetcher,
        OpenWebTabs, RemoteError, RemoteRequests, Validators,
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
        let rules = CacheRules {
            limit: CacheLimit::default(),
            open_tab_keys: &HashSet::new(),
        };
        cache.store(&copy, &rules).unwrap();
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
    fn reports_the_size_of_the_offline_copies() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let (_, fetched_text) = fetch_and_store(&cache);

        let size = serde_json::to_value(cache.size().unwrap()).unwrap();

        assert_eq!(size, json!({ "bytes": fetched_text.len(), "copies": 1 }));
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
