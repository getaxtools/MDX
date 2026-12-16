use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, PoisonError};

use super::address_policy::{PolicyList, UrlPolicy};
use super::app_fetcher::AppFetcher;
use super::document_fetch::{DocumentRequest, FetchOutcome, fetch_document};
use super::remote_error::RemoteError;
use super::remote_fetcher::RemoteFetcher;
use super::remote_images::{FetchedImage, fetch_image};
use super::request_cancellation::{CancelSignal, until_cancelled};
use crate::organisation_policies::PolicySnapshot;

/// A window has no reason to run more web requests than this at once.
pub const MAX_RUNNING_REQUESTS_PER_WINDOW: usize = 8;

/// The window that started a request and the id it gave it.
type RequestKey = (String, String);

/// The web requests running now, each cancellable by the window that started it.
pub struct RemoteRequests<F = AppFetcher> {
    fetcher: F,
    policy: UrlPolicy,
    is_turned_off: bool,
    running: Mutex<HashMap<RequestKey, CancelSignal>>,
}

/// Keeps a request in the running list for as long as it lives, so a failed one never blocks its id.
struct RunningRequest<'a, F> {
    requests: &'a RemoteRequests<F>,
    key: RequestKey,
    signal: CancelSignal,
}

impl<F> Drop for RunningRequest<'_, F> {
    fn drop(&mut self) {
        self.requests.running_list().remove(&self.key);
    }
}

impl<F: RemoteFetcher> RemoteRequests<F> {
    pub fn new(fetcher: F, policies: &PolicySnapshot) -> Self {
        let policy = UrlPolicy::new(&policies.allowed_url_domains, &policies.blocked_url_domains);
        // A blocked entry that is not understood could be any site, so no site is fetched.
        let has_unenforceable_block = policy
            .rejected_entries()
            .iter()
            .any(|rejected| rejected.list == PolicyList::Blocked);
        Self {
            fetcher,
            policy,
            is_turned_off: policies.is_url_open_turned_off || has_unenforceable_block,
            running: Mutex::new(HashMap::new()),
        }
    }

    pub async fn fetch(
        &self,
        window: &str,
        request_id: &str,
        request: &DocumentRequest,
    ) -> Result<FetchOutcome, RemoteError> {
        if self.is_turned_off {
            return Err(RemoteError::TurnedOffByOrganisation);
        }
        let running = self.start(window, request_id)?;
        until_cancelled(
            &running.signal,
            fetch_document(&self.fetcher, &self.policy, request),
        )
        .await
        .ok_or(RemoteError::Cancelled)?
    }

    /// Fetches one picture for a web document, under the same running-request limit as a document,
    /// so a page full of pictures cannot crowd out the window's other requests.
    pub async fn fetch_image(
        &self,
        window: &str,
        request_id: &str,
        address: &str,
    ) -> Result<FetchedImage, RemoteError> {
        if self.is_turned_off {
            return Err(RemoteError::TurnedOffByOrganisation);
        }
        let running = self.start(window, request_id)?;
        until_cancelled(
            &running.signal,
            fetch_image(&self.fetcher, &self.policy, address),
        )
        .await
        .ok_or(RemoteError::Cancelled)?
    }

    /// Stops the window's request with this id; an id that is not running is ignored.
    pub fn cancel(&self, window: &str, request_id: &str) {
        let key = (window.to_owned(), request_id.to_owned());
        if let Some(signal) = self.running_list().get(&key) {
            signal.cancel();
        }
    }

    fn start(&self, window: &str, request_id: &str) -> Result<RunningRequest<'_, F>, RemoteError> {
        let key = (window.to_owned(), request_id.to_owned());
        let signal = CancelSignal::default();
        let mut running = self.running_list();
        if running.contains_key(&key) {
            return Err(RemoteError::InvalidRequest);
        }
        let window_running = running.keys().filter(|(owner, _)| owner == window).count();
        if window_running >= MAX_RUNNING_REQUESTS_PER_WINDOW {
            return Err(RemoteError::Busy);
        }
        running.insert(key.clone(), signal.clone());
        Ok(RunningRequest {
            requests: self,
            key,
            signal,
        })
    }
}

impl<F> RemoteRequests<F> {
    /// The organisation turned web documents off, so no address may even be offered.
    pub fn is_turned_off(&self) -> bool {
        self.is_turned_off
    }

    fn running_list(&self) -> MutexGuard<'_, HashMap<RequestKey, CancelSignal>> {
        self.running.lock().unwrap_or_else(PoisonError::into_inner)
    }

    #[cfg(test)]
    pub fn fetcher(&self) -> &F {
        &self.fetcher
    }
}

#[cfg(test)]
mod tests {
    use super::super::fixture_fetcher::FixtureFetcher;
    use super::super::remote_fetcher::Validators;
    use super::*;

    fn requests() -> RemoteRequests<FixtureFetcher> {
        RemoteRequests::new(FixtureFetcher::for_ui_tests(), &PolicySnapshot::default())
    }

    fn requests_under(policies: &PolicySnapshot) -> RemoteRequests<FixtureFetcher> {
        RemoteRequests::new(FixtureFetcher::for_ui_tests(), policies)
    }

    fn domains(entries: &[&str]) -> Vec<String> {
        entries.iter().map(|&entry| entry.to_owned()).collect()
    }

    fn fetch_address(
        requests: &RemoteRequests<FixtureFetcher>,
        address: &str,
    ) -> Result<FetchOutcome, RemoteError> {
        let request = DocumentRequest {
            address: address.to_owned(),
            validators: Validators::default(),
        };
        tauri::async_runtime::block_on(requests.fetch("main", "r1", &request))
    }

    fn request_for(path: &str) -> DocumentRequest {
        DocumentRequest {
            address: format!("https://fixtures.mdx.test{path}"),
            validators: Validators::default(),
        }
    }

    /// Starts a stalled fetch on another thread and waits until the fixture server has seen it.
    fn with_stalled_fetch<T>(
        requests: &RemoteRequests<FixtureFetcher>,
        window: &str,
        request_id: &str,
        while_stalled: impl FnOnce() -> T,
    ) -> (Result<FetchOutcome, RemoteError>, T) {
        std::thread::scope(|scope| {
            let stalled = scope.spawn(|| {
                tauri::async_runtime::block_on(requests.fetch(
                    window,
                    request_id,
                    &request_for("/slow.md"),
                ))
            });
            while requests.fetcher().requests().is_empty() && !stalled.is_finished() {
                std::thread::yield_now();
            }
            let observed = while_stalled();
            requests.cancel(window, request_id);
            (stalled.join().unwrap(), observed)
        })
    }

    fn fetch_picture(
        requests: &RemoteRequests<FixtureFetcher>,
        path: &str,
    ) -> Result<FetchedImage, RemoteError> {
        tauri::async_runtime::block_on(requests.fetch_image(
            "main",
            "i1",
            &format!("https://fixtures.mdx.test/images{path}"),
        ))
    }

    #[test]
    fn fetches_a_picture_for_a_window_and_frees_its_id_afterwards() {
        let requests = requests();

        let image = fetch_picture(&requests, "/diagram.png").expect("diagram");

        assert_eq!(
            image.final_address,
            "https://fixtures.mdx.test/images/diagram.png"
        );
        assert!(requests.running_list().is_empty());
    }

    #[test]
    fn refuses_a_picture_when_the_organisation_turned_web_documents_off() {
        let policies = PolicySnapshot {
            is_url_open_turned_off: true,
            ..PolicySnapshot::default()
        };
        let requests = requests_under(&policies);

        let refused = fetch_picture(&requests, "/diagram.png");

        assert_eq!(refused, Err(RemoteError::TurnedOffByOrganisation));
        assert!(requests.fetcher().requests().is_empty());
    }

    #[test]
    fn a_picture_counts_against_the_windows_running_request_limit() {
        let requests = requests();
        let held: Vec<_> = (0..MAX_RUNNING_REQUESTS_PER_WINDOW)
            .map(|number| requests.start("main", &format!("r{number}")).unwrap())
            .collect();

        let refused = fetch_picture(&requests, "/diagram.png");

        assert_eq!(refused, Err(RemoteError::Busy));
        drop(held);
    }

    #[test]
    fn user_cancels_a_slow_fetch_and_it_stops_at_once() {
        let requests = requests();

        let (result, _) = with_stalled_fetch(&requests, "main", "r1", || ());

        assert_eq!(result, Err(RemoteError::Cancelled));
        assert!(requests.running_list().is_empty());
    }

    #[test]
    fn cancel_reaches_only_the_window_that_started_the_request() {
        let requests = requests();

        let (result, other_window_result) = with_stalled_fetch(&requests, "main", "r1", || {
            requests.cancel("window-2", "r1");
            requests.running_list().len()
        });

        assert_eq!(other_window_result, 1);
        assert_eq!(result, Err(RemoteError::Cancelled));
    }

    #[test]
    fn refuses_a_second_request_with_the_id_of_a_running_one() {
        let requests = requests();

        let (_, duplicate) = with_stalled_fetch(&requests, "main", "r1", || {
            tauri::async_runtime::block_on(requests.fetch("main", "r1", &request_for("/README.md")))
        });

        assert_eq!(duplicate, Err(RemoteError::InvalidRequest));
    }

    #[test]
    fn refuses_a_request_while_the_window_runs_the_most_allowed_but_not_for_another_window() {
        let requests = requests();
        let held: Vec<_> = (0..MAX_RUNNING_REQUESTS_PER_WINDOW)
            .map(|number| requests.start("main", &format!("r{number}")).unwrap())
            .collect();

        let refused = tauri::async_runtime::block_on(requests.fetch(
            "main",
            "one-more",
            &request_for("/README.md"),
        ));
        let other_window = tauri::async_runtime::block_on(requests.fetch(
            "window-2",
            "r0",
            &request_for("/README.md"),
        ));

        assert_eq!(refused, Err(RemoteError::Busy));
        assert!(matches!(other_window, Ok(FetchOutcome::Fetched(_))));
        drop(held);
        assert!(requests.running_list().is_empty());
    }

    #[test]
    fn frees_the_id_when_a_request_ends_so_it_can_be_used_again() {
        let requests = requests();
        let request = request_for("/missing.md");

        let first = tauri::async_runtime::block_on(requests.fetch("main", "r1", &request));
        let again = tauri::async_runtime::block_on(requests.fetch("main", "r1", &request));

        assert_eq!(first, Err(RemoteError::NotFound));
        assert_eq!(again, Err(RemoteError::NotFound));
        assert!(requests.running_list().is_empty());
    }

    #[test]
    fn ignores_a_cancel_for_a_request_that_is_not_running() {
        let requests = requests();

        requests.cancel("main", "never-started");

        assert!(requests.running_list().is_empty());
    }

    #[test]
    fn policy_on_refuses_every_fetch_before_any_request() {
        let requests = requests_under(&PolicySnapshot {
            is_url_open_turned_off: true,
            ..PolicySnapshot::default()
        });

        let refused = fetch_address(&requests, "https://fixtures.mdx.test/README.md");

        assert_eq!(refused, Err(RemoteError::TurnedOffByOrganisation));
        assert!(requests.fetcher().requests().is_empty());
    }

    #[test]
    fn domain_not_allowed_is_refused_with_no_request() {
        let requests = requests_under(&PolicySnapshot {
            allowed_url_domains: domains(&["docs.example.com"]),
            ..PolicySnapshot::default()
        });

        let refused = fetch_address(&requests, "https://github.com/owner/project/README.md");

        assert_eq!(refused, Err(RemoteError::NotAllowedDomain));
        assert!(requests.fetcher().requests().is_empty());
    }

    #[test]
    fn allowed_intranet_host_is_fetched_from_its_private_address() {
        let intranet_document = "https://private.mdx.test/notes.md";
        let unlisted = fetch_address(&requests(), intranet_document);
        let requests = requests_under(&PolicySnapshot {
            allowed_url_domains: domains(&["private.mdx.test"]),
            ..PolicySnapshot::default()
        });

        let fetched = fetch_address(&requests, intranet_document);

        assert_eq!(unlisted, Err(RemoteError::LocalNetwork));
        assert!(matches!(fetched, Ok(FetchOutcome::Fetched(_))));
    }

    #[test]
    fn an_allowed_host_lifts_the_local_network_refusal_for_that_host_only() {
        let requests = requests_under(&PolicySnapshot {
            allowed_url_domains: domains(&["*.private.mdx.test"]),
            ..PolicySnapshot::default()
        });

        let base_host = fetch_address(&requests, "https://private.mdx.test/notes.md");

        assert_eq!(base_host, Err(RemoteError::NotAllowedDomain));
        assert!(requests.fetcher().requests().is_empty());
    }

    #[test]
    fn a_blocked_domain_is_never_fetched_even_when_also_allowed() {
        let requests = requests_under(&PolicySnapshot {
            allowed_url_domains: domains(&["fixtures.mdx.test"]),
            blocked_url_domains: domains(&["fixtures.mdx.test"]),
            ..PolicySnapshot::default()
        });

        let refused = fetch_address(&requests, "https://fixtures.mdx.test/README.md");

        assert_eq!(refused, Err(RemoteError::BlockedDomain));
        assert!(requests.fetcher().requests().is_empty());
    }

    #[test]
    fn a_redirect_to_a_blocked_or_unlisted_domain_is_not_followed() {
        let blocking = requests_under(&PolicySnapshot {
            blocked_url_domains: domains(&["mirror.mdx.test"]),
            ..PolicySnapshot::default()
        });
        let restricting = requests_under(&PolicySnapshot {
            allowed_url_domains: domains(&["fixtures.mdx.test"]),
            ..PolicySnapshot::default()
        });
        let to_mirror = "https://fixtures.mdx.test/to-mirror.md";

        let blocked = fetch_address(&blocking, to_mirror);
        let not_allowed = fetch_address(&restricting, to_mirror);

        assert_eq!(blocked, Err(RemoteError::BlockedDomain));
        assert_eq!(not_allowed, Err(RemoteError::NotAllowedDomain));
        assert_eq!(restricting.fetcher().requests().len(), 1);
    }

    #[test]
    fn a_blocked_entry_that_is_not_understood_turns_off_every_fetch() {
        let requests = requests_under(&PolicySnapshot {
            blocked_url_domains: domains(&["https://bad.example/path"]),
            ..PolicySnapshot::default()
        });

        let refused = fetch_address(&requests, "https://fixtures.mdx.test/README.md");

        assert_eq!(refused, Err(RemoteError::TurnedOffByOrganisation));
        assert!(requests.fetcher().requests().is_empty());
    }
}
