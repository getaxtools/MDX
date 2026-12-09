use std::error::Error;
use std::net::{IpAddr, ToSocketAddrs};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use reqwest::header::{
    CONTENT_ENCODING, CONTENT_LENGTH, CONTENT_TYPE, ETAG, HOST, HeaderMap, HeaderName, HeaderValue,
    IF_MODIFIED_SINCE, IF_NONE_MATCH, LAST_MODIFIED, LOCATION, USER_AGENT,
};
use reqwest::{Client, ClientBuilder, Method, Request, Url, Version, redirect, retry};
use rustls::ClientConfig;
use rustls_platform_verifier::BuilderVerifierExt;

use super::checked_resolver::{ConnectionTargets, LookupFailed};
use super::remote_fetcher::{
    BoxFuture, ExchangeRequest, ExchangeResponse, RemoteFetcher, ResponseBody, ResponseHeaders,
    TransportFailure,
};

pub const USER_AGENT_TEXT: &str = "MDX";
/// Also the limit for a name lookup, which comes before the connection.
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
pub const READ_TIMEOUT: Duration = Duration::from_secs(15);
pub const TOTAL_TIMEOUT: Duration = Duration::from_secs(30);

/// The only code that opens network connections: HTTP/1.1 over TLS, verified against the Windows
/// certificate store, GET only, no cookies, no compression, no redirects and no kept-alive
/// connections.
///
/// Each exchange gets its own client, pinned to the addresses the checked resolver let through, so
/// the host is never looked up again between the check and the connection. The TLS configuration is
/// built on the first request and kept, so starting the app costs nothing.
///
/// Proxy: the client uses the proxy in the Windows settings or in `HTTPS_PROXY` / `ALL_PROXY`, and
/// connects directly to hosts the proxy settings exclude. Through a proxy the proxy resolves the host
/// itself, so the address check covers only the app's own lookup; the address and domain rules that
/// need no lookup still apply. The proxy's own name is looked up by the system resolver. PAC scripts
/// and proxies that ask for a sign-in are not supported.
#[derive(Default)]
pub struct HttpsFetcher {
    tls: OnceLock<Arc<ClientConfig>>,
}

impl HttpsFetcher {
    fn tls_config(&self) -> Result<ClientConfig, TransportFailure> {
        if let Some(config) = self.tls.get() {
            return Ok(ClientConfig::clone(config));
        }
        let config = Arc::new(system_trust_config()?);
        Ok(ClientConfig::clone(self.tls.get_or_init(|| config)))
    }

    fn pinned_client(&self, targets: &ConnectionTargets) -> Result<Client, TransportFailure> {
        self.pinned_client_builder(targets)?
            .build()
            .map_err(|_| TransportFailure::Unreachable)
    }

    fn pinned_client_builder(
        &self,
        targets: &ConnectionTargets,
    ) -> Result<ClientBuilder, TransportFailure> {
        Ok(Client::builder()
            .tls_backend_preconfigured(self.tls_config()?)
            .https_only(true)
            .http1_only()
            .user_agent(USER_AGENT_TEXT)
            .redirect(redirect::Policy::none())
            .referer(false)
            .retry(retry::never())
            .pool_max_idle_per_host(0)
            .connect_timeout(CONNECT_TIMEOUT)
            .read_timeout(READ_TIMEOUT)
            .timeout(TOTAL_TIMEOUT)
            .resolve_to_addrs(&targets.server_name, &targets.addresses))
    }
}

impl RemoteFetcher for HttpsFetcher {
    fn look_up<'a>(&'a self, host: &'a str) -> BoxFuture<'a, Result<Vec<IpAddr>, LookupFailed>> {
        let host = host.to_owned();
        Box::pin(async move {
            let lookup = tauri::async_runtime::spawn_blocking(move || system_lookup(&host));
            match tokio::time::timeout(CONNECT_TIMEOUT, lookup).await {
                Ok(Ok(answer)) => answer,
                _ => Err(LookupFailed),
            }
        })
    }

    fn exchange<'a>(
        &'a self,
        request: &'a ExchangeRequest,
    ) -> BoxFuture<'a, Result<ExchangeResponse, TransportFailure>> {
        Box::pin(async move {
            let client = self.pinned_client(&request.targets)?;
            let outgoing = document_request(request)?;
            let response = client
                .execute(outgoing)
                .await
                .map_err(|error| failure_of(&error))?;
            Ok(ExchangeResponse {
                status: response.status().as_u16(),
                headers: headers_of(response.headers()),
                body: Box::new(HttpsBody(response)),
            })
        })
    }
}

fn system_trust_config() -> Result<ClientConfig, TransportFailure> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .and_then(BuilderVerifierExt::with_platform_verifier)
        .map_err(|_| TransportFailure::Certificate)?
        .with_no_client_auth();
    Ok(config)
}

fn system_lookup(host: &str) -> Result<Vec<IpAddr>, LookupFailed> {
    (host, 0)
        .to_socket_addrs()
        .map(|found| found.map(|socket| socket.ip()).collect())
        .map_err(|_| LookupFailed)
}

/// Every header the request carries, apart from the `Accept: */*` the client adds when none is set.
fn document_request(request: &ExchangeRequest) -> Result<Request, TransportFailure> {
    let url = Url::parse(&request.address.url()).map_err(|_| TransportFailure::Interrupted)?;
    let mut outgoing = Request::new(Method::GET, url);
    *outgoing.version_mut() = Version::HTTP_11;
    let headers = outgoing.headers_mut();
    headers.insert(HOST, header_value(&request.address.authority())?);
    headers.insert(USER_AGENT, HeaderValue::from_static(USER_AGENT_TEXT));
    if let Some(etag) = &request.validators.etag {
        headers.insert(IF_NONE_MATCH, header_value(etag)?);
    }
    if let Some(modified) = &request.validators.last_modified {
        headers.insert(IF_MODIFIED_SINCE, header_value(modified)?);
    }
    Ok(outgoing)
}

fn header_value(text: &str) -> Result<HeaderValue, TransportFailure> {
    HeaderValue::from_str(text).map_err(|_| TransportFailure::Interrupted)
}

fn headers_of(headers: &HeaderMap) -> ResponseHeaders {
    let text_of = |name: HeaderName| {
        headers
            .get(name)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned)
    };
    ResponseHeaders {
        content_type: text_of(CONTENT_TYPE),
        content_length: text_of(CONTENT_LENGTH),
        content_encoding: text_of(CONTENT_ENCODING),
        location: text_of(LOCATION),
        etag: text_of(ETAG),
        last_modified: text_of(LAST_MODIFIED),
    }
}

struct HttpsBody(reqwest::Response);

impl ResponseBody for HttpsBody {
    fn next_chunk(&mut self) -> BoxFuture<'_, Result<Option<Vec<u8>>, TransportFailure>> {
        Box::pin(async move {
            self.0
                .chunk()
                .await
                .map(|chunk| chunk.map(|bytes| bytes.to_vec()))
                .map_err(|error| failure_of(&error))
        })
    }
}

fn failure_of(error: &reqwest::Error) -> TransportFailure {
    if error.is_timeout() {
        TransportFailure::TimedOut
    } else if has_certificate_problem(error) {
        TransportFailure::Certificate
    } else if error.is_connect() {
        TransportFailure::Unreachable
    } else {
        TransportFailure::Interrupted
    }
}

/// rustls reports a bad certificate inside an I/O error, whose `source` skips the wrapped error.
fn has_certificate_problem(error: &(dyn Error + 'static)) -> bool {
    let mut current = Some(error);
    while let Some(layer) = current {
        let wrapped = layer
            .downcast_ref::<std::io::Error>()
            .and_then(std::io::Error::get_ref)
            .and_then(|inner| inner.downcast_ref::<rustls::Error>());
        if layer
            .downcast_ref::<rustls::Error>()
            .or(wrapped)
            .is_some_and(is_certificate_error)
        {
            return true;
        }
        current = layer.source();
    }
    false
}

fn is_certificate_error(error: &rustls::Error) -> bool {
    matches!(
        error,
        rustls::Error::InvalidCertificate(_)
            | rustls::Error::NoCertificatesPresented
            | rustls::Error::InvalidCertRevocationList(_)
    )
}

#[cfg(test)]
mod tests {
    use std::io;
    use std::net::SocketAddr;

    use rustls::CertificateError;

    use super::super::address_policy::{Host, UrlPolicy};
    use super::super::checked_resolver::resolve_for_connection;
    use super::super::remote_fetcher::Validators;
    use super::*;

    fn exchange_request(address: &str, validators: Validators) -> ExchangeRequest {
        let address = UrlPolicy::default().check_address(address).unwrap();
        let targets = ConnectionTargets {
            server_name: address.host_text(),
            addresses: vec![SocketAddr::new(
                "93.184.216.34".parse().unwrap(),
                address.port,
            )],
        };
        ExchangeRequest {
            address,
            targets,
            validators,
        }
    }

    fn header_pairs(request: &Request) -> Vec<(String, String)> {
        request
            .headers()
            .iter()
            .map(|(name, value)| (name.to_string(), value.to_str().unwrap().to_owned()))
            .collect()
    }

    #[test]
    fn headers_of_a_document_request_are_only_the_host_and_the_user_agent_mdx() {
        let request = document_request(&exchange_request(
            "https://Example.org/docs/guide.md?plain=1#usage",
            Validators::default(),
        ))
        .unwrap();

        assert_eq!(request.method(), Method::GET);
        assert_eq!(
            request.url().as_str(),
            "https://example.org/docs/guide.md?plain=1"
        );
        assert_eq!(request.version(), Version::HTTP_11);
        assert!(request.body().is_none());
        assert_eq!(
            header_pairs(&request),
            [
                ("host".to_owned(), "example.org".to_owned()),
                ("user-agent".to_owned(), "MDX".to_owned()),
            ]
        );
    }

    #[test]
    fn writes_the_host_header_with_ipv6_brackets_and_a_non_default_port() {
        let request = document_request(&exchange_request(
            "https://[2606:4700:4700::1111]:8443/a.md",
            Validators::default(),
        ))
        .unwrap();

        assert_eq!(
            request.headers().get(HOST).unwrap(),
            "[2606:4700:4700::1111]:8443"
        );
        assert_eq!(
            request.url().as_str(),
            "https://[2606:4700:4700::1111]:8443/a.md"
        );
    }

    #[test]
    fn leaves_the_default_port_out_of_the_host_header() {
        let request = document_request(&exchange_request(
            "https://example.org:443/a.md",
            Validators::default(),
        ))
        .unwrap();

        assert_eq!(request.headers().get(HOST).unwrap(), "example.org");
    }

    #[test]
    fn sends_the_validators_of_a_stored_copy_as_conditional_headers() {
        let validators = Validators {
            etag: Some("\"abc123\"".into()),
            last_modified: Some("Wed, 21 Oct 2026 07:28:00 GMT".into()),
        };

        let request =
            document_request(&exchange_request("https://example.org/a.md", validators)).unwrap();

        assert_eq!(request.headers().get(IF_NONE_MATCH).unwrap(), "\"abc123\"");
        assert_eq!(
            request.headers().get(IF_MODIFIED_SINCE).unwrap(),
            "Wed, 21 Oct 2026 07:28:00 GMT"
        );
        assert_eq!(request.headers().len(), 4);
    }

    #[test]
    fn refuses_a_validator_that_would_break_the_header() {
        let validators = Validators {
            etag: Some("\"a\"\r\nCookie: x=1".into()),
            last_modified: None,
        };

        let request = document_request(&exchange_request("https://example.org/a.md", validators));

        assert_eq!(request.err(), Some(TransportFailure::Interrupted));
    }

    #[test]
    fn server_cookie_ignored_and_never_sent_back_on_refresh() {
        let mut answered = HeaderMap::new();
        answered.insert("set-cookie", HeaderValue::from_static("session=1; Path=/"));
        answered.insert(ETAG, HeaderValue::from_static("\"v1\""));
        let kept = headers_of(&answered);

        let refresh = document_request(&exchange_request(
            "https://example.org/a.md",
            Validators {
                etag: kept.etag.clone(),
                last_modified: kept.last_modified.clone(),
            },
        ))
        .unwrap();

        assert_eq!(kept.etag.as_deref(), Some("\"v1\""));
        assert!(refresh.headers().get("cookie").is_none());
        assert_eq!(
            refresh
                .headers()
                .keys()
                .map(HeaderName::as_str)
                .collect::<Vec<_>>(),
            ["host", "user-agent", "if-none-match"]
        );
    }

    #[test]
    fn reads_only_the_headers_the_app_uses_and_skips_values_that_are_not_text() {
        let mut answered = HeaderMap::new();
        answered.insert(
            CONTENT_TYPE,
            HeaderValue::from_static("text/markdown; charset=utf-8"),
        );
        answered.insert(CONTENT_LENGTH, HeaderValue::from_static("12"));
        answered.insert(CONTENT_ENCODING, HeaderValue::from_static("gzip"));
        answered.insert(LOCATION, HeaderValue::from_bytes(b"/caf\xE9.md").unwrap());
        answered.insert(
            LAST_MODIFIED,
            HeaderValue::from_static("Wed, 21 Oct 2026 07:28:00 GMT"),
        );

        let headers = headers_of(&answered);

        assert_eq!(
            headers,
            ResponseHeaders {
                content_type: Some("text/markdown; charset=utf-8".into()),
                content_length: Some("12".into()),
                content_encoding: Some("gzip".into()),
                location: None,
                etag: None,
                last_modified: Some("Wed, 21 Oct 2026 07:28:00 GMT".into()),
            }
        );
    }

    #[test]
    fn finds_a_certificate_problem_wrapped_in_an_io_error() {
        let expired =
            io::Error::other(rustls::Error::InvalidCertificate(CertificateError::Expired));
        let untrusted = rustls::Error::InvalidCertificate(CertificateError::UnknownIssuer);
        let other_tls = io::Error::other(rustls::Error::DecryptError);
        let plain = io::Error::from(io::ErrorKind::ConnectionReset);

        assert!(has_certificate_problem(&expired));
        assert!(has_certificate_problem(&untrusted));
        assert!(!has_certificate_problem(&other_tls));
        assert!(!has_certificate_problem(&plain));
    }

    #[test]
    fn builds_a_client_pinned_to_checked_addresses_without_any_request() {
        let fetcher = HttpsFetcher::default();
        let targets = ConnectionTargets {
            server_name: "example.org".into(),
            addresses: vec![
                "93.184.216.34:443".parse().unwrap(),
                "[2606:2800:220:1::1]:443".parse().unwrap(),
            ],
        };

        assert!(fetcher.pinned_client(&targets).is_ok());
        assert!(fetcher.tls.get().is_some());
    }

    fn has_refused_connection(error: &(dyn Error + 'static)) -> bool {
        let mut current = Some(error);
        while let Some(layer) = current {
            if layer
                .downcast_ref::<io::Error>()
                .is_some_and(|io_error| io_error.kind() == io::ErrorKind::ConnectionRefused)
            {
                return true;
            }
            current = layer.source();
        }
        false
    }

    #[test]
    fn connects_to_the_pinned_address_and_never_looks_the_name_up() {
        let closed_port = std::net::TcpListener::bind("127.0.0.1:0")
            .and_then(|listener| listener.local_addr())
            .unwrap()
            .port();
        let pinned = ConnectionTargets {
            server_name: "pinned.invalid".into(),
            addresses: vec![SocketAddr::from(([127, 0, 0, 1], closed_port))],
        };
        let address = UrlPolicy::default()
            .check_address(&format!("https://pinned.invalid:{closed_port}/a.md"))
            .unwrap();
        let request = ExchangeRequest {
            address,
            targets: pinned.clone(),
            validators: Validators::default(),
        };
        let fetcher = HttpsFetcher::default();

        let error = tauri::async_runtime::block_on(async {
            let client = fetcher
                .pinned_client_builder(&pinned)
                .unwrap()
                .no_proxy()
                .build()
                .unwrap();
            client.execute(document_request(&request).unwrap()).await
        })
        .unwrap_err();

        assert!(error.is_connect(), "{error:?}");
        assert!(has_refused_connection(&error), "{error:?}");
    }

    fn live_exchange(address: &str) -> Result<(u16, ResponseHeaders, Vec<u8>), TransportFailure> {
        tauri::async_runtime::block_on(async {
            let fetcher = HttpsFetcher::default();
            let policy = UrlPolicy::default();
            let checked = policy.check_address(address).unwrap();
            let Host::Name(name) = &checked.host else {
                panic!("{address} has no host name");
            };
            let answers = fetcher.look_up(name).await.unwrap();
            let lookup = move |_: &str| Ok(answers.clone());
            let targets = resolve_for_connection(&policy, &lookup, &checked).unwrap();
            let request = ExchangeRequest {
                address: checked,
                targets,
                validators: Validators::default(),
            };
            let mut response = fetcher.exchange(&request).await?;
            let mut body = Vec::new();
            while let Some(chunk) = response.body.next_chunk().await? {
                body.extend(chunk);
            }
            Ok((response.status, response.headers, body))
        })
    }

    #[test]
    #[ignore = "reaches the internet; run by hand with --run-ignored only"]
    fn expired_certificate_refused() {
        assert_eq!(
            live_exchange("https://expired.badssl.com/").err(),
            Some(TransportFailure::Certificate)
        );
    }

    #[test]
    #[ignore = "reaches the internet; run by hand with --run-ignored only"]
    fn self_signed_certificate_refused() {
        assert_eq!(
            live_exchange("https://self-signed.badssl.com/").err(),
            Some(TransportFailure::Certificate)
        );
    }

    #[test]
    #[ignore = "reaches the internet; run by hand with --run-ignored only"]
    fn fetches_a_github_raw_file() {
        let (status, headers, body) =
            live_exchange("https://raw.githubusercontent.com/rust-lang/rust/HEAD/README.md")
                .unwrap();

        assert_eq!(status, 200);
        assert!(headers.content_type.unwrap().starts_with("text/plain"));
        assert!(!body.is_empty());
    }
}
