use std::net::IpAddr;
use std::path::Path;

use super::checked_resolver::LookupFailed;
#[cfg(feature = "webdriver")]
use super::fixture_fetcher::FixtureFetcher;
use super::https_fetcher::HttpsFetcher;
use super::remote_fetcher::{
    BoxFuture, ExchangeRequest, ExchangeResponse, RemoteFetcher, TransportFailure,
};
#[cfg(feature = "webdriver")]
use crate::ui_test_identity::is_ui_test_identity;

/// The fetcher of this build: the network, or fixtures in the UI test app only. A build without the
/// UI test driver has no fixture variant, so it cannot be switched to fixtures at run time.
pub enum AppFetcher {
    Network(HttpsFetcher),
    #[cfg(feature = "webdriver")]
    Fixtures(FixtureFetcher),
}

/// The file in the UI test app's own data folder where the fixture fetcher logs each request.
#[cfg(feature = "webdriver")]
pub const FIXTURE_REQUEST_LOG_FILE: &str = "fixture-requests.log";

#[cfg(feature = "webdriver")]
pub fn fetcher_for_app(identifier: &str, data_folder: &Path) -> AppFetcher {
    if is_ui_test_identity(identifier) {
        AppFetcher::Fixtures(
            FixtureFetcher::for_ui_tests()
                .with_request_log_file(data_folder.join(FIXTURE_REQUEST_LOG_FILE)),
        )
    } else {
        AppFetcher::Network(HttpsFetcher::default())
    }
}

#[cfg(not(feature = "webdriver"))]
pub fn fetcher_for_app(_identifier: &str, _data_folder: &Path) -> AppFetcher {
    AppFetcher::Network(HttpsFetcher::default())
}

impl AppFetcher {
    fn chosen(&self) -> &dyn RemoteFetcher {
        match self {
            Self::Network(fetcher) => fetcher,
            #[cfg(feature = "webdriver")]
            Self::Fixtures(fetcher) => fetcher,
        }
    }
}

impl RemoteFetcher for AppFetcher {
    fn look_up<'a>(&'a self, host: &'a str) -> BoxFuture<'a, Result<Vec<IpAddr>, LookupFailed>> {
        self.chosen().look_up(host)
    }

    fn exchange<'a>(
        &'a self,
        request: &'a ExchangeRequest,
    ) -> BoxFuture<'a, Result<ExchangeResponse, TransportFailure>> {
        self.chosen().exchange(request)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ui_test_identity::UI_TEST_IDENTIFIER;

    const RELEASED_IDENTIFIER: &str = "io.github.getaxtools.mdx";

    fn data_folder() -> &'static Path {
        Path::new("unused-data-folder")
    }

    #[test]
    fn the_released_app_reaches_the_network() {
        assert!(matches!(
            fetcher_for_app(RELEASED_IDENTIFIER, data_folder()),
            AppFetcher::Network(_)
        ));
    }

    #[cfg(not(feature = "webdriver"))]
    #[test]
    fn a_build_without_the_ui_test_driver_has_no_fixture_fetcher_even_under_the_ui_test_name() {
        assert!(matches!(
            fetcher_for_app(UI_TEST_IDENTIFIER, data_folder()),
            AppFetcher::Network(_)
        ));
    }

    #[cfg(feature = "webdriver")]
    #[test]
    fn the_ui_test_app_serves_fixtures_and_logs_requests_in_its_data_folder() {
        let folder = tempfile::tempdir().unwrap();
        let AppFetcher::Fixtures(fetcher) = fetcher_for_app(UI_TEST_IDENTIFIER, folder.path())
        else {
            panic!("the UI test app must serve fixtures");
        };
        assert_eq!(
            fetcher.request_log_file(),
            Some(folder.path().join(FIXTURE_REQUEST_LOG_FILE).as_path())
        );
    }
}
