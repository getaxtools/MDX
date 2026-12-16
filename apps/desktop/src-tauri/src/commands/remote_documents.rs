use std::collections::HashSet;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{State, WebviewWindow};

use crate::documents::{LineEnding, detect_line_ending};
use crate::open_requests::{MAIN_WINDOW_LABEL, StartupAddresses};
use crate::remote_documents::{
    CopyToStore, DocumentRequest, FetchOutcome, FetchedDocument, MAX_OPEN_WEB_TABS, OpenWebTabs,
    RemoteCache, RemoteError, RemoteFetcher, RemoteRequests, Validators, canonical_web_key,
    is_canonical_web_key, is_sendable_validator,
};

const MAX_REQUEST_ID_LENGTH: usize = 64;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RemoteDocumentRequest {
    /// Chosen by the window, so it can cancel the request while it runs.
    request_id: String,
    address: String,
    /// The validators of a stored copy, for a refresh that asks only for a changed document.
    #[serde(default)]
    etag: Option<String>,
    #[serde(default)]
    last_modified: Option<String>,
    /// The keys of the web tabs open in the window, whose offline copies a new copy may not push out.
    #[serde(default)]
    open_tab_keys: Vec<String>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum RemoteDocumentAnswer {
    #[serde(rename_all = "camelCase")]
    Fetched {
        final_address: String,
        text: String,
        encoding: &'static str,
        has_byte_order_mark: bool,
        has_decoding_errors: bool,
        line_ending: LineEnding,
        etag: Option<String>,
        last_modified: Option<String>,
        fetched_at_ms: u64,
    },
    #[serde(rename_all = "camelCase")]
    NotModified {
        etag: Option<String>,
        last_modified: Option<String>,
    },
}

/// Where fetched documents are kept for reading offline, and the tabs whose copies must stay.
pub struct OfflineCopies {
    pub cache: Arc<RemoteCache>,
    pub open_tabs: OpenWebTabs,
    pub are_remote_images_blocked: bool,
}

/// A fetched document to keep under the key of the address the window asked for.
struct FetchedCopy {
    key: String,
    document: FetchedDocument,
    fetched_at_ms: u64,
    clear_count_at_fetch: u64,
}

/// Fetches a web document and keeps an offline copy of it; only `https` addresses on public hosts,
/// with every limit applied in Rust.
#[tauri::command]
pub async fn fetch_remote_document(
    request: RemoteDocumentRequest,
    window: WebviewWindow,
    requests: State<'_, Arc<RemoteRequests>>,
    offline: State<'_, OfflineCopies>,
) -> Result<RemoteDocumentAnswer, RemoteError> {
    let requests = Arc::clone(&requests);
    fetch_for_window(&requests, &offline, window.label(), request).await
}

/// Stops a running fetch of this window at once; an id that is not running is ignored.
#[tauri::command]
pub fn cancel_remote_request(
    request_id: String,
    window: WebviewWindow,
    requests: State<'_, Arc<RemoteRequests>>,
) -> Result<(), RemoteError> {
    requests.cancel(window.label(), validated_request_id(&request_id)?);
    Ok(())
}

/// Lets the window hide every way to open a web document while the organisation turns them off.
#[tauri::command]
pub fn are_web_documents_turned_off(requests: State<'_, Arc<RemoteRequests>>) -> bool {
    requests.is_turned_off()
}

/// The web addresses the app was started with, for the first window to ask about, once.
#[tauri::command]
pub fn take_startup_addresses(
    window: WebviewWindow,
    startup: State<'_, StartupAddresses>,
) -> Vec<String> {
    if window.label() != MAIN_WINDOW_LABEL {
        return Vec::new();
    }
    startup.take()
}

async fn fetch_for_window<F: RemoteFetcher>(
    requests: &RemoteRequests<F>,
    offline: &OfflineCopies,
    window: &str,
    request: RemoteDocumentRequest,
) -> Result<RemoteDocumentAnswer, RemoteError> {
    let request_id = validated_request_id(&request.request_id)?.to_owned();
    let open_tab_keys = validated_open_tab_keys(request.open_tab_keys)?;
    let document_request = DocumentRequest {
        address: request.address,
        validators: Validators {
            etag: validated_validator(request.etag)?,
            last_modified: validated_validator(request.last_modified)?,
        },
    };
    let key = canonical_web_key(&document_request.address);
    report_open_tabs(&offline.open_tabs, window, open_tab_keys, key.as_deref());
    let clear_count_at_fetch = offline.cache.clear_count();
    let outcome = requests
        .fetch(window, &request_id, &document_request)
        .await?;
    let mut document = match outcome {
        FetchOutcome::Fetched(document) => document,
        FetchOutcome::NotModified(validators) => {
            return Ok(RemoteDocumentAnswer::NotModified {
                etag: validators.etag,
                last_modified: validators.last_modified,
            });
        }
    };
    let fetched_at_ms = now_ms();
    // The copy is kept from the received bytes, so the text goes to the answer without a copy.
    let text = std::mem::take(&mut document.decoded.text);
    let answer = fetched_answer(&document, text, fetched_at_ms);
    if let Some(key) = key {
        let copy = FetchedCopy {
            key,
            document,
            fetched_at_ms,
            clear_count_at_fetch,
        };
        let open_anywhere = offline.open_tabs.open_anywhere();
        keep_offline_copy(Arc::clone(&offline.cache), copy, open_anywhere).await;
    }
    Ok(answer)
}

/// Reported before the fetch waits, so a slower earlier fetch never brings back an older list,
/// and a window closed meanwhile stays forgotten. The requested document comes first, then the
/// window's tabs in their order, up to the limit.
fn report_open_tabs(
    open_tabs: &OpenWebTabs,
    window: &str,
    keys: Vec<String>,
    requested_key: Option<&str>,
) {
    let mut kept: HashSet<String> = requested_key.map(str::to_owned).into_iter().collect();
    for key in keys {
        if kept.len() == MAX_OPEN_WEB_TABS {
            break;
        }
        kept.insert(key);
    }
    open_tabs.report(window, kept);
}

/// A copy that cannot be kept leaves the document shown, only not available offline.
async fn keep_offline_copy(
    cache: Arc<RemoteCache>,
    copy: FetchedCopy,
    open_tab_keys: HashSet<String>,
) {
    let _ = tauri::async_runtime::spawn_blocking(move || {
        let to_store = CopyToStore {
            key: &copy.key,
            document: &copy.document,
            fetched_at_ms: copy.fetched_at_ms,
            clear_count_at_fetch: copy.clear_count_at_fetch,
        };
        cache.store(&to_store, &open_tab_keys)
    })
    .await;
}

/// Only the first keys up to the limit are taken, so a window with more tabs still fetches.
fn validated_open_tab_keys(mut keys: Vec<String>) -> Result<Vec<String>, RemoteError> {
    keys.truncate(MAX_OPEN_WEB_TABS);
    keys.iter()
        .all(|key| is_canonical_web_key(key))
        .then_some(keys)
        .ok_or(RemoteError::InvalidRequest)
}

fn now_ms() -> u64 {
    let since_epoch = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    u64::try_from(since_epoch.as_millis()).unwrap_or(u64::MAX)
}

fn validated_request_id(request_id: &str) -> Result<&str, RemoteError> {
    let is_valid = !request_id.is_empty()
        && request_id.len() <= MAX_REQUEST_ID_LENGTH
        && request_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    is_valid
        .then_some(request_id)
        .ok_or(RemoteError::InvalidRequest)
}

/// Printable ASCII only, so a validator can never add a header line to the request.
fn validated_validator(value: Option<String>) -> Result<Option<String>, RemoteError> {
    let Some(text) = value else {
        return Ok(None);
    };
    if is_sendable_validator(&text) {
        Ok(Some(text))
    } else {
        Err(RemoteError::InvalidRequest)
    }
}

fn fetched_answer(
    document: &FetchedDocument,
    text: String,
    fetched_at_ms: u64,
) -> RemoteDocumentAnswer {
    RemoteDocumentAnswer::Fetched {
        final_address: document.final_address.clone(),
        line_ending: detect_line_ending(&text),
        text,
        encoding: document.decoded.encoding,
        has_byte_order_mark: document.decoded.has_byte_order_mark,
        has_decoding_errors: document.decoded.has_decoding_errors,
        etag: document.validators.etag.clone(),
        last_modified: document.validators.last_modified.clone(),
        fetched_at_ms,
    }
}

#[cfg(test)]
mod tests {
    use std::net::IpAddr;
    use std::sync::Mutex;
    use std::sync::mpsc::{Receiver, Sender, channel};

    use serde_json::json;

    use super::*;
    use crate::organisation_policies::PolicySnapshot;
    use crate::remote_documents::{
        BoxFuture, CacheLimit, ExchangeRequest, ExchangeResponse, FixtureFetcher, LookupFailed,
        MAX_VALIDATOR_LENGTH, RemoteCacheError, TransportFailure,
    };

    const GUIDE_KEY: &str = "https://fixtures.mdx.test/docs/guide.md";
    const README_KEY: &str = "https://fixtures.mdx.test/README.md";

    /// Serves the fixtures, but holds the exchange for the guide until the test releases it.
    struct HeldFetcher {
        fixtures: FixtureFetcher,
        arrived: Mutex<Sender<()>>,
        release: Mutex<Receiver<()>>,
    }

    struct Hold {
        arrived: Receiver<()>,
        release: Sender<()>,
    }

    fn held_requests() -> (RemoteRequests<HeldFetcher>, Hold) {
        let (arrived_sender, arrived) = channel();
        let (release, release_receiver) = channel();
        let fetcher = HeldFetcher {
            fixtures: FixtureFetcher::for_ui_tests(),
            arrived: Mutex::new(arrived_sender),
            release: Mutex::new(release_receiver),
        };
        let requests = RemoteRequests::new(fetcher, &PolicySnapshot::default());
        (requests, Hold { arrived, release })
    }

    impl RemoteFetcher for HeldFetcher {
        fn look_up<'a>(
            &'a self,
            host: &'a str,
        ) -> BoxFuture<'a, Result<Vec<IpAddr>, LookupFailed>> {
            self.fixtures.look_up(host)
        }

        fn exchange<'a>(
            &'a self,
            request: &'a ExchangeRequest,
        ) -> BoxFuture<'a, Result<ExchangeResponse, TransportFailure>> {
            if request.address.url() == GUIDE_KEY {
                self.arrived.lock().unwrap().send(()).unwrap();
                self.release.lock().unwrap().recv().unwrap();
            }
            self.fixtures.exchange(request)
        }
    }

    /// Fetches the guide in the window, runs `while_held` once the guide's exchange has begun, then
    /// lets the guide answer.
    fn with_held_guide<T>(
        (requests, hold): &(RemoteRequests<HeldFetcher>, Hold),
        offline: &OfflineCopies,
        (window, open_tab_keys): (&str, &[&str]),
        while_held: impl FnOnce() -> T,
    ) -> (Result<RemoteDocumentAnswer, RemoteError>, T) {
        let request =
            json!({ "requestId": "held", "address": GUIDE_KEY, "openTabKeys": open_tab_keys });
        std::thread::scope(|scope| {
            let held = scope.spawn(|| {
                tauri::async_runtime::block_on(fetch_for_window(
                    requests,
                    offline,
                    window,
                    request_from(request),
                ))
            });
            hold.arrived.recv().unwrap();
            let observed = while_held();
            hold.release.send(()).unwrap();
            (held.join().unwrap(), observed)
        })
    }

    fn keys(keys: &[&str]) -> HashSet<String> {
        keys.iter().map(|&key| key.to_owned()).collect()
    }

    fn requests() -> RemoteRequests<FixtureFetcher> {
        RemoteRequests::new(FixtureFetcher::for_ui_tests(), &PolicySnapshot::default())
    }

    fn offline_in(folder: &tempfile::TempDir) -> OfflineCopies {
        OfflineCopies {
            cache: Arc::new(RemoteCache::new(folder.path())),
            open_tabs: OpenWebTabs::default(),
            are_remote_images_blocked: false,
        }
    }

    fn request_from(value: serde_json::Value) -> RemoteDocumentRequest {
        serde_json::from_value(value).unwrap()
    }

    fn answer(
        requests: &RemoteRequests<FixtureFetcher>,
        value: serde_json::Value,
    ) -> Result<RemoteDocumentAnswer, RemoteError> {
        let folder = tempfile::tempdir().unwrap();
        answer_keeping(requests, &offline_in(&folder), value)
    }

    fn answer_keeping(
        requests: &RemoteRequests<FixtureFetcher>,
        offline: &OfflineCopies,
        value: serde_json::Value,
    ) -> Result<RemoteDocumentAnswer, RemoteError> {
        tauri::async_runtime::block_on(fetch_for_window(
            requests,
            offline,
            "main",
            request_from(value),
        ))
    }

    #[test]
    fn a_fetch_keeps_no_copy_once_the_cache_limit_is_set_to_0() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);
        offline
            .cache
            .set_limit(CacheLimit::clamped_from_megabytes(0), &HashSet::new())
            .unwrap();

        answer_keeping(
            &requests(),
            &offline,
            json!({ "requestId": "r1", "address": GUIDE_KEY }),
        )
        .unwrap();

        assert_eq!(
            RemoteCache::new(folder.path()).open(GUIDE_KEY),
            Err(RemoteCacheError::NotStored)
        );
    }

    #[test]
    fn a_fresh_fetch_keeps_an_offline_copy_that_opens_without_a_request() {
        let folder = tempfile::tempdir().unwrap();
        let requests = requests();
        let fetched = answer_keeping(
            &requests,
            &offline_in(&folder),
            json!({ "requestId": "r1", "address": GUIDE_KEY }),
        )
        .unwrap();
        let requests_before = requests.fetcher().requests().len();

        let copy = RemoteCache::new(folder.path()).open(GUIDE_KEY).unwrap();

        let fetched = serde_json::to_value(&fetched).unwrap();
        assert_eq!(requests.fetcher().requests().len(), requests_before);
        assert_eq!(fetched["text"], copy.decoded.text);
        assert_eq!(fetched["fetchedAtMs"], copy.fetched_at_ms);
        assert_eq!(copy.validators.etag.as_deref(), Some("\"guide-v1\""));
    }

    #[test]
    fn a_fresh_fetch_answers_when_it_was_fetched() {
        let before = now_ms();

        let fetched = answer(
            &requests(),
            json!({ "requestId": "r1", "address": GUIDE_KEY }),
        )
        .unwrap();

        let fetched_at_ms = serde_json::to_value(&fetched).unwrap()["fetchedAtMs"]
            .as_u64()
            .unwrap();
        assert!((before..=now_ms()).contains(&fetched_at_ms));
    }

    #[test]
    fn a_redirected_document_is_kept_under_the_address_the_window_asked_for() {
        let folder = tempfile::tempdir().unwrap();
        let moved = "https://fixtures.mdx.test/moved.md";

        answer_keeping(
            &requests(),
            &offline_in(&folder),
            json!({ "requestId": "r1", "address": moved }),
        )
        .unwrap();

        let copy = RemoteCache::new(folder.path()).open(moved).unwrap();
        assert_eq!(copy.final_address, GUIDE_KEY);
    }

    #[test]
    fn a_refresh_with_no_changes_keeps_no_copy() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);

        answer_keeping(
            &requests(),
            &offline,
            json!({ "requestId": "r1", "address": GUIDE_KEY, "etag": "\"guide-v1\"" }),
        )
        .unwrap();

        assert_eq!(offline.cache.size().unwrap().copies, 0);
    }

    #[test]
    fn the_window_s_open_web_tabs_are_kept_when_a_copy_is_stored() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);
        let open_tab = "https://example.org/open.md";

        answer_keeping(
            &requests(),
            &offline,
            json!({ "requestId": "r1", "address": GUIDE_KEY, "openTabKeys": [open_tab] }),
        )
        .unwrap();

        assert_eq!(
            offline.open_tabs.open_anywhere(),
            keys(&[open_tab, GUIDE_KEY])
        );
    }

    #[test]
    fn the_window_s_open_tabs_are_reported_before_the_fetch_waits() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);
        let open_tab = "https://example.org/open.md";

        let (_, while_held) =
            with_held_guide(&held_requests(), &offline, ("main", &[open_tab]), || {
                offline.open_tabs.open_anywhere()
            });

        assert_eq!(while_held, keys(&[open_tab, GUIDE_KEY]));
    }

    #[test]
    fn a_window_closed_while_its_fetch_waits_stays_forgotten() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);

        let (fetched, ()) = with_held_guide(
            &held_requests(),
            &offline,
            ("second", &["https://example.org/open.md"]),
            || offline.open_tabs.forget_window("second"),
        );

        assert!(fetched.is_ok());
        assert_eq!(offline.open_tabs.open_anywhere(), HashSet::new());
    }

    #[test]
    fn a_slower_earlier_fetch_never_brings_back_an_older_list_of_tabs() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);
        let requests = held_requests();
        let newer_tab = "https://example.org/newer.md";

        let (older, ()) = with_held_guide(
            &requests,
            &offline,
            ("main", &["https://example.org/older.md"]),
            || {
                let newer =
                    json!({ "requestId": "r2", "address": README_KEY, "openTabKeys": [newer_tab] });
                tauri::async_runtime::block_on(fetch_for_window(
                    &requests.0,
                    &offline,
                    "main",
                    request_from(newer),
                ))
                .unwrap();
            },
        );

        older.unwrap();
        assert_eq!(
            offline.open_tabs.open_anywhere(),
            keys(&[newer_tab, README_KEY])
        );
    }

    #[test]
    fn clearing_the_offline_copies_while_a_fetch_waits_keeps_no_copy_of_it() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);

        let (fetched, ()) = with_held_guide(&held_requests(), &offline, ("main", &[]), || {
            offline.cache.clear().unwrap();
        });

        assert!(matches!(fetched, Ok(RemoteDocumentAnswer::Fetched { .. })));
        assert_eq!(
            offline.cache.open(GUIDE_KEY),
            Err(RemoteCacheError::NotStored)
        );
    }

    #[test]
    fn a_copy_that_cannot_be_kept_still_answers_the_fetched_document() {
        let folder = tempfile::tempdir().unwrap();
        let not_a_folder = folder.path().join("remote");
        std::fs::write(&not_a_folder, "").unwrap();
        let offline = OfflineCopies {
            cache: Arc::new(RemoteCache::new(&not_a_folder)),
            open_tabs: OpenWebTabs::default(),
            are_remote_images_blocked: false,
        };

        let fetched = answer_keeping(
            &requests(),
            &offline,
            json!({ "requestId": "r1", "address": GUIDE_KEY }),
        );

        assert!(matches!(fetched, Ok(RemoteDocumentAnswer::Fetched { .. })));
        assert!(std::fs::metadata(&not_a_folder).unwrap().is_file());
    }

    #[test]
    fn refuses_open_tab_keys_that_are_not_web_keys_before_any_request() {
        let requests = requests();
        let last_kept_is_not_a_web_key: Vec<String> = (0..MAX_OPEN_WEB_TABS)
            .map(|number| {
                if number == MAX_OPEN_WEB_TABS - 1 {
                    "untitled:1".to_owned()
                } else {
                    format!("https://example.org/{number}.md")
                }
            })
            .collect();
        for keys in [
            json!([r"C:\Users\tester\Documents\MDX Notes\protected\secret.md"]),
            json!(["untitled:1"]),
            json!(["https://Example.org/a.md"]),
            json!(["https://example.org/a.md#part"]),
            json!([""]),
            json!(last_kept_is_not_a_web_key),
        ] {
            let result = answer(
                &requests,
                json!({ "requestId": "r1", "address": GUIDE_KEY, "openTabKeys": keys }),
            );

            assert_eq!(result, Err(RemoteError::InvalidRequest));
        }
        assert!(requests.fetcher().requests().is_empty());
    }

    #[test]
    fn only_the_first_open_tabs_up_to_the_limit_are_kept_with_the_requested_one() {
        let folder = tempfile::tempdir().unwrap();
        let offline = offline_in(&folder);
        let mut reported: Vec<String> = (0..MAX_OPEN_WEB_TABS)
            .map(|number| format!("https://example.org/{number}.md"))
            .collect();
        reported.push("untitled:1".to_owned());

        let fetched = answer_keeping(
            &requests(),
            &offline,
            json!({ "requestId": "r1", "address": GUIDE_KEY, "openTabKeys": reported }),
        );

        assert!(matches!(fetched, Ok(RemoteDocumentAnswer::Fetched { .. })));
        let mut expected: HashSet<String> =
            reported[..MAX_OPEN_WEB_TABS - 1].iter().cloned().collect();
        expected.insert(GUIDE_KEY.to_owned());
        assert_eq!(offline.open_tabs.open_anywhere(), expected);
    }

    #[test]
    fn answers_a_fetched_document_with_its_text_and_validators() {
        let fetched = answer(
            &requests(),
            json!({ "requestId": "r1", "address": "https://fixtures.mdx.test/moved.md" }),
        )
        .unwrap();

        let serialized = serde_json::to_value(&fetched).unwrap();

        assert_eq!(serialized["outcome"], "fetched");
        assert_eq!(
            serialized["finalAddress"],
            "https://fixtures.mdx.test/docs/guide.md"
        );
        assert_eq!(serialized["etag"], "\"guide-v1\"");
        assert_eq!(serialized["lastModified"], "Tue, 01 Dec 2026 10:00:00 GMT");
        assert_eq!(serialized["encoding"], "UTF-8");
        assert_eq!(serialized["lineEnding"], "lf");
        assert!(serialized["text"].as_str().unwrap().starts_with("# Guide"));
    }

    #[test]
    fn refresh_with_no_changes_answers_not_modified() {
        let refreshed = answer(
            &requests(),
            json!({
                "requestId": "r1",
                "address": "https://fixtures.mdx.test/docs/guide.md",
                "etag": "\"guide-v1\""
            }),
        );

        assert_eq!(
            refreshed,
            Ok(RemoteDocumentAnswer::NotModified {
                etag: Some("\"guide-v1\"".into()),
                last_modified: Some("Tue, 01 Dec 2026 10:00:00 GMT".into()),
            })
        );
        assert_eq!(
            serde_json::to_value(refreshed.unwrap()).unwrap()["outcome"],
            "notModified"
        );
    }

    #[test]
    fn maps_a_failed_fetch_to_an_error_code_for_the_window() {
        let failure = answer(
            &requests(),
            json!({ "requestId": "r1", "address": "https://fixtures.mdx.test/missing.md" }),
        )
        .unwrap_err();

        assert_eq!(
            serde_json::to_value(failure).unwrap(),
            json!({ "code": "notFound" })
        );
    }

    #[test]
    fn refuses_invalid_request_ids_before_any_request() {
        let requests = requests();
        let too_long = "a".repeat(MAX_REQUEST_ID_LENGTH + 1);
        for request_id in ["", " ", "r 1", "r/1", "r\n1", "é", too_long.as_str()] {
            let result = answer(
                &requests,
                json!({ "requestId": request_id, "address": "https://fixtures.mdx.test/README.md" }),
            );

            assert_eq!(result, Err(RemoteError::InvalidRequest), "{request_id:?}");
        }
        assert!(requests.fetcher().requests().is_empty());
    }

    #[test]
    fn refuses_validators_that_could_break_a_header_or_are_too_long() {
        let requests = requests();
        let too_long = "a".repeat(MAX_VALIDATOR_LENGTH + 1);
        for validator in [
            "",
            "  ",
            "\"a\"\r\nCookie: x=1",
            "\"tag\u{7f}\"",
            "\"é\"",
            too_long.as_str(),
        ] {
            for field in ["etag", "lastModified"] {
                let result = answer(
                    &requests,
                    json!({
                        "requestId": "r1",
                        "address": "https://fixtures.mdx.test/docs/guide.md",
                        field: validator
                    }),
                );

                assert_eq!(
                    result,
                    Err(RemoteError::InvalidRequest),
                    "{field} {validator:?}"
                );
            }
        }
        assert!(requests.fetcher().requests().is_empty());
    }

    #[test]
    fn refuses_an_invalid_address_with_its_reason_before_any_request() {
        let requests = requests();
        let too_long = format!("https://fixtures.mdx.test/{}", "a".repeat(2048));
        let cases = [
            ("http://fixtures.mdx.test/a.md", RemoteError::NotHttps),
            (
                "https://u:p@fixtures.mdx.test/a.md",
                RemoteError::HasUserInfo,
            ),
            ("https://localhost/a.md", RemoteError::LocalNetwork),
            ("not an address", RemoteError::NotHttps),
            (too_long.as_str(), RemoteError::AddressTooLong),
        ];
        for (address, expected) in cases {
            let result = answer(&requests, json!({ "requestId": "r1", "address": address }));

            assert_eq!(result, Err(expected), "{address}");
        }
        assert!(requests.fetcher().requests().is_empty());
    }

    #[test]
    fn refuses_unknown_fields_and_missing_ones() {
        let unknown = serde_json::from_value::<RemoteDocumentRequest>(json!({
            "requestId": "r1",
            "address": "https://fixtures.mdx.test/README.md",
            "cookie": "x=1"
        }));
        let missing = serde_json::from_value::<RemoteDocumentRequest>(json!({ "requestId": "r1" }));

        assert!(unknown.is_err());
        assert!(missing.is_err());
    }

    #[test]
    fn accepts_request_ids_of_letters_digits_dashes_and_underscores() {
        for request_id in ["r1", "0b6c7f2e-4a1d-4c55-9a0e-9f0d1f2a3b4c", "fetch_2"] {
            assert_eq!(validated_request_id(request_id), Ok(request_id));
        }
    }
}
