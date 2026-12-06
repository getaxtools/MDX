use std::net::IpAddr;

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

#[cfg(feature = "webdriver")]
pub fn fetcher_for_app(identifier: &str) -> AppFetcher {
    if is_ui_test_identity(identifier) {
        AppFetcher::Fixtures(FixtureFetcher::for_ui_tests())
    } else {
        AppFetcher::Network(HttpsFetcher::default())
    }
}

#[cfg(not(feature = "webdriver"))]
pub fn fetcher_for_app(_identifier: &str) -> AppFetcher {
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

    #[test]
    fn the_released_app_reaches_the_network() {
        assert!(matches!(
            fetcher_for_app(RELEASED_IDENTIFIER),
            AppFetcher::Network(_)
        ));
    }

    #[cfg(not(feature = "webdriver"))]
    #[test]
    fn a_build_without_the_ui_test_driver_has_no_fixture_fetcher_even_under_the_ui_test_name() {
        assert!(matches!(
            fetcher_for_app(UI_TEST_IDENTIFIER),
            AppFetcher::Network(_)
        ));
    }

    #[cfg(feature = "webdriver")]
    #[test]
    fn the_ui_test_app_serves_fixtures() {
        assert!(matches!(
            fetcher_for_app(UI_TEST_IDENTIFIER),
            AppFetcher::Fixtures(_)
        ));
    }
}
