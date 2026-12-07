#[cfg_attr(
    not(test),
    expect(
        dead_code,
        reason = "the domain lists come from the organisation's policy, which is read later"
    )
)]
mod address_policy;
mod app_fetcher;
#[cfg_attr(
    not(test),
    expect(
        dead_code,
        reason = "offline copies are opened and stored by later commands"
    )
)]
mod cache_eviction;
#[cfg_attr(
    not(test),
    expect(
        dead_code,
        reason = "offline copies are opened and stored by later commands"
    )
)]
mod cache_index;
mod checked_resolver;
mod document_fetch;
#[cfg(any(test, feature = "webdriver"))]
mod fixture_fetcher;
mod https_fetcher;
mod public_ip;
mod redirect_steps;
#[cfg_attr(
    not(test),
    expect(
        dead_code,
        reason = "offline copies are opened and stored by later commands"
    )
)]
mod remote_cache;
mod remote_error;
mod remote_fetcher;
mod remote_requests;
mod request_cancellation;
mod response_limits;
mod web_address;
#[cfg_attr(
    not(test),
    expect(
        dead_code,
        reason = "offline copies are opened and stored by later commands"
    )
)]
mod web_key;

pub use address_policy::UrlPolicy;
pub use app_fetcher::fetcher_for_app;
#[cfg(test)]
pub use document_fetch::MAX_VALIDATOR_LENGTH;
pub use document_fetch::{DocumentRequest, FetchOutcome, is_sendable_validator};
#[cfg(test)]
pub use fixture_fetcher::FixtureFetcher;
pub use remote_error::RemoteError;
pub use remote_fetcher::{RemoteFetcher, Validators};
pub use remote_requests::RemoteRequests;
