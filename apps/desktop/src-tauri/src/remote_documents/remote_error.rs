use serde::Serialize;
use thiserror::Error;

use super::address_policy::AddressRefusal;
use super::checked_resolver::ResolveError;
use super::redirect_steps::RedirectRefusal;
use super::remote_fetcher::TransportFailure;
use super::response_limits::ResponseRefusal;

/// Why a web document was not fetched; the window shows the message `errors.remote.<code>`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error, Serialize)]
#[serde(tag = "code", rename_all = "camelCase")]
pub enum RemoteError {
    #[error("the request was invalid")]
    InvalidRequest,
    #[error("too many web requests are running")]
    Busy,
    #[error("the request was cancelled")]
    Cancelled,
    #[error("the address is too long")]
    AddressTooLong,
    #[error("only https addresses can be opened")]
    NotHttps,
    #[error("addresses with sign-in details are not supported")]
    HasUserInfo,
    #[error("the address is not valid")]
    InvalidAddress,
    #[error("local network addresses cannot be opened")]
    LocalNetwork,
    #[error("the organisation blocks this site")]
    BlockedDomain,
    #[error("the organisation does not allow this site")]
    NotAllowedDomain,
    #[error("the organisation turned off web documents")]
    TurnedOffByOrganisation,
    #[error("the site could not be found")]
    HostNotFound,
    #[error("the site could not be reached")]
    Unreachable,
    #[error("the site took too long to answer")]
    TimedOut,
    #[error("the site's certificate could not be trusted")]
    CertificateProblem,
    #[error("the connection was lost")]
    ConnectionLost,
    #[error("the address redirected too many times")]
    TooManyRedirects,
    #[error("the site redirected to an address that cannot be used")]
    InvalidRedirect,
    #[error("the document was not found at that address")]
    NotFound,
    #[error("the site requires a sign-in, which is not supported")]
    SignInRequired,
    #[error("the site asked to slow down")]
    RateLimited,
    #[error("the site had an error")]
    ServerError,
    #[error("the site gave an answer the app does not handle")]
    UnexpectedStatus,
    #[error("the site sent a response the app cannot read")]
    InvalidResponse,
    #[error("the document is larger than the limit")]
    TooLarge,
    #[error("the address is a web page, not a Markdown file")]
    WebPage,
    #[error("the address is not a Markdown or text file")]
    NotMarkdown,
    #[error("the address is not a picture the app can show")]
    NotAnImage,
}

impl RemoteError {
    /// The failure for a final status that is neither a document, a redirect nor "not modified".
    pub fn of_status(status: u16) -> Self {
        match status {
            401 | 403 | 407 => Self::SignInRequired,
            404 | 410 => Self::NotFound,
            429 => Self::RateLimited,
            500..=599 => Self::ServerError,
            _ => Self::UnexpectedStatus,
        }
    }
}

impl From<AddressRefusal> for RemoteError {
    fn from(refusal: AddressRefusal) -> Self {
        match refusal {
            AddressRefusal::TooLong => Self::AddressTooLong,
            AddressRefusal::NotHttps => Self::NotHttps,
            AddressRefusal::HasUserInfo => Self::HasUserInfo,
            AddressRefusal::InvalidAddress => Self::InvalidAddress,
            AddressRefusal::LocalNetwork => Self::LocalNetwork,
            AddressRefusal::BlockedDomain => Self::BlockedDomain,
            AddressRefusal::NotAllowedDomain => Self::NotAllowedDomain,
        }
    }
}

impl From<ResolveError> for RemoteError {
    fn from(error: ResolveError) -> Self {
        match error {
            ResolveError::Refused(refusal) => refusal.into(),
            ResolveError::LookupFailed => Self::HostNotFound,
        }
    }
}

impl From<RedirectRefusal> for RemoteError {
    fn from(refusal: RedirectRefusal) -> Self {
        match refusal {
            RedirectRefusal::TooManyRedirects => Self::TooManyRedirects,
            RedirectRefusal::InvalidLocation => Self::InvalidRedirect,
            RedirectRefusal::Target(error) => error.into(),
        }
    }
}

impl From<TransportFailure> for RemoteError {
    fn from(failure: TransportFailure) -> Self {
        match failure {
            TransportFailure::Unreachable => Self::Unreachable,
            TransportFailure::TimedOut => Self::TimedOut,
            TransportFailure::Certificate => Self::CertificateProblem,
            TransportFailure::Interrupted => Self::ConnectionLost,
        }
    }
}

impl From<ResponseRefusal> for RemoteError {
    fn from(refusal: ResponseRefusal) -> Self {
        match refusal {
            ResponseRefusal::TooLarge => Self::TooLarge,
            ResponseRefusal::InvalidLength => Self::InvalidResponse,
            ResponseRefusal::WebPage => Self::WebPage,
            ResponseRefusal::NotMarkdown => Self::NotMarkdown,
            ResponseRefusal::NotAnImage => Self::NotAnImage,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn code_of(error: RemoteError) -> String {
        serde_json::to_value(error).unwrap()["code"]
            .as_str()
            .unwrap()
            .to_owned()
    }

    #[test]
    fn serializes_as_a_code_the_window_turns_into_an_errors_remote_message() {
        assert_eq!(
            serde_json::to_string(&RemoteError::CertificateProblem).unwrap(),
            r#"{"code":"certificateProblem"}"#
        );
        assert_eq!(code_of(RemoteError::NotHttps), "notHttps");
        assert_eq!(code_of(RemoteError::TooManyRedirects), "tooManyRedirects");
    }

    #[test]
    fn names_the_request_failures_that_come_before_any_fetch() {
        assert_eq!(code_of(RemoteError::InvalidRequest), "invalidRequest");
        assert_eq!(code_of(RemoteError::Busy), "busy");
        assert_eq!(code_of(RemoteError::Cancelled), "cancelled");
        assert_eq!(
            code_of(RemoteError::TurnedOffByOrganisation),
            "turnedOffByOrganisation"
        );
    }

    #[test]
    fn maps_final_statuses_to_plain_failures() {
        let cases = [
            (401, RemoteError::SignInRequired),
            (403, RemoteError::SignInRequired),
            (407, RemoteError::SignInRequired),
            (404, RemoteError::NotFound),
            (410, RemoteError::NotFound),
            (429, RemoteError::RateLimited),
            (500, RemoteError::ServerError),
            (503, RemoteError::ServerError),
            (599, RemoteError::ServerError),
            (204, RemoteError::UnexpectedStatus),
            (400, RemoteError::UnexpectedStatus),
            (418, RemoteError::UnexpectedStatus),
            (600, RemoteError::UnexpectedStatus),
        ];
        for (status, expected) in cases {
            assert_eq!(RemoteError::of_status(status), expected, "{status}");
        }
    }

    #[test]
    fn keeps_the_reason_of_an_address_refusal_however_deep_it_arrives() {
        let refusal = AddressRefusal::LocalNetwork;
        assert_eq!(RemoteError::from(refusal), RemoteError::LocalNetwork);
        assert_eq!(
            RemoteError::from(ResolveError::Refused(refusal)),
            RemoteError::LocalNetwork
        );
        assert_eq!(
            RemoteError::from(RedirectRefusal::Target(ResolveError::Refused(
                AddressRefusal::NotHttps
            ))),
            RemoteError::NotHttps
        );
        assert_eq!(
            RemoteError::from(AddressRefusal::TooLong),
            RemoteError::AddressTooLong
        );
    }

    #[test]
    fn maps_lookup_redirect_transport_and_response_failures() {
        let cases: [(RemoteError, RemoteError); 11] = [
            (ResolveError::LookupFailed.into(), RemoteError::HostNotFound),
            (
                RedirectRefusal::TooManyRedirects.into(),
                RemoteError::TooManyRedirects,
            ),
            (
                RedirectRefusal::InvalidLocation.into(),
                RemoteError::InvalidRedirect,
            ),
            (
                TransportFailure::Certificate.into(),
                RemoteError::CertificateProblem,
            ),
            (TransportFailure::TimedOut.into(), RemoteError::TimedOut),
            (
                TransportFailure::Unreachable.into(),
                RemoteError::Unreachable,
            ),
            (
                TransportFailure::Interrupted.into(),
                RemoteError::ConnectionLost,
            ),
            (ResponseRefusal::TooLarge.into(), RemoteError::TooLarge),
            (
                ResponseRefusal::InvalidLength.into(),
                RemoteError::InvalidResponse,
            ),
            (ResponseRefusal::WebPage.into(), RemoteError::WebPage),
            (
                ResponseRefusal::NotMarkdown.into(),
                RemoteError::NotMarkdown,
            ),
        ];
        for (mapped, expected) in cases {
            assert_eq!(mapped, expected);
        }
    }
}
