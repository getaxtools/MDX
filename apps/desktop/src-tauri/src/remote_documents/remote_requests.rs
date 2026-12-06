use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, PoisonError};

use super::address_policy::UrlPolicy;
use super::app_fetcher::AppFetcher;
use super::document_fetch::{DocumentRequest, FetchOutcome, fetch_document};
use super::remote_error::RemoteError;
use super::remote_fetcher::RemoteFetcher;
use super::request_cancellation::{CancelSignal, until_cancelled};

/// A window has no reason to run more web requests than this at once.
pub const MAX_RUNNING_REQUESTS_PER_WINDOW: usize = 8;

/// The window that started a request and the id it gave it.
type RequestKey = (String, String);

/// The web requests running now, each cancellable by the window that started it.
pub struct RemoteRequests<F = AppFetcher> {
    fetcher: F,
    policy: UrlPolicy,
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
    pub fn new(fetcher: F, policy: UrlPolicy) -> Self {
        Self {
            fetcher,
            policy,
            running: Mutex::new(HashMap::new()),
        }
    }

    pub async fn fetch(
        &self,
        window: &str,
        request_id: &str,
        request: &DocumentRequest,
    ) -> Result<FetchOutcome, RemoteError> {
        let running = self.start(window, request_id)?;
        until_cancelled(
            &running.signal,
            fetch_document(&self.fetcher, &self.policy, request),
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
        RemoteRequests::new(FixtureFetcher::for_ui_tests(), UrlPolicy::default())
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
}
