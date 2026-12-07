#[cfg_attr(
    not(test),
    expect(
        dead_code,
        reason = "the domain lists come from the organisation's policy, which is read later"
    )
)]
mod address_policy;
mod app_fetcher;
mod cache_eviction;
mod cache_index;
mod checked_resolver;
mod document_fetch;
#[cfg(any(test, feature = "webdriver"))]
mod fixture_fetcher;
mod https_fetcher;
mod open_web_tabs;
mod public_ip;
mod redirect_steps;
mod remote_cache;
mod remote_error;
mod remote_fetcher;
mod remote_requests;
mod request_cancellation;
mod response_limits;
mod web_address;
mod web_key;

pub use address_policy::UrlPolicy;
pub use app_fetcher::fetcher_for_app;
pub use cache_eviction::CacheLimit;
#[cfg(test)]
pub use checked_resolver::LookupFailed;
pub use document_fetch::FetchedDocument;
#[cfg(test)]
pub use document_fetch::MAX_VALIDATOR_LENGTH;
pub use document_fetch::{DocumentRequest, FetchOutcome, is_sendable_validator};
#[cfg(test)]
pub use fixture_fetcher::FixtureFetcher;
pub use open_web_tabs::{MAX_OPEN_WEB_TABS, OpenWebTabs};
pub use remote_cache::{
    CacheRules, CacheSize, CopyToStore, RemoteCache, RemoteCacheError, StoredCopy,
};
pub use remote_error::RemoteError;
#[cfg(test)]
pub use remote_fetcher::{BoxFuture, ExchangeRequest, ExchangeResponse, TransportFailure};
pub use remote_fetcher::{RemoteFetcher, Validators};
pub use remote_requests::RemoteRequests;
pub use web_key::{canonical_web_key, is_canonical_web_key};
