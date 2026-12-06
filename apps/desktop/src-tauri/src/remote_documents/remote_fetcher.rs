use std::future::Future;
use std::net::IpAddr;
use std::pin::Pin;

use super::address_policy::CheckedAddress;
use super::checked_resolver::{ConnectionTargets, LookupFailed};

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// The one way the app reaches a web server: the HTTPS fetcher in the app, the fixture fetcher in UI
/// test builds. Redirects, limits and content checks sit above it, so both pass through them.
pub trait RemoteFetcher: Send + Sync {
    /// Every address of a host; the caller checks them before any connection.
    fn look_up<'a>(&'a self, host: &'a str) -> BoxFuture<'a, Result<Vec<IpAddr>, LookupFailed>>;

    /// One GET that follows no redirect and connects only to the request's checked addresses.
    fn exchange<'a>(
        &'a self,
        request: &'a ExchangeRequest,
    ) -> BoxFuture<'a, Result<ExchangeResponse, TransportFailure>>;
}

/// What a stored copy says about its version, so the server can answer "not modified".
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Validators {
    pub etag: Option<String>,
    pub last_modified: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExchangeRequest {
    pub address: CheckedAddress,
    pub targets: ConnectionTargets,
    pub validators: Validators,
}

/// The response headers the app reads; any other header is dropped by the fetcher.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ResponseHeaders {
    pub content_type: Option<String>,
    pub content_length: Option<String>,
    pub content_encoding: Option<String>,
    pub location: Option<String>,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
}

pub struct ExchangeResponse {
    pub status: u16,
    pub headers: ResponseHeaders,
    pub body: Box<dyn ResponseBody>,
}

/// The body as it arrives, so the size cap can stop reading at the chunk that passes it.
pub trait ResponseBody: Send {
    /// The next piece of the body, or `None` once it is complete.
    fn next_chunk(&mut self) -> BoxFuture<'_, Result<Option<Vec<u8>>, TransportFailure>>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TransportFailure {
    /// No connection could be made to any checked address, or through the proxy.
    Unreachable,
    TimedOut,
    /// The server's certificate is invalid, expired or not trusted by the system.
    Certificate,
    /// The connection broke or the server answered something that is not HTTP.
    Interrupted,
}
