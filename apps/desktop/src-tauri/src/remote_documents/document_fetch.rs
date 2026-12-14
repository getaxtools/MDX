use std::future::Future;
use std::net::IpAddr;
use std::pin::Pin;
use std::time::Duration;

use crate::documents::DecodedText;

use super::address_policy::{CheckedAddress, Host, UrlPolicy};
use super::checked_resolver::{AddressLookup, LookupFailed};
use super::redirect_steps::RedirectChain;
use super::remote_error::RemoteError;
use super::remote_fetcher::{
    ExchangeRequest, ExchangeResponse, RemoteFetcher, ResponseBody, ResponseHeaders, Validators,
};
use super::response_limits::{
    MAX_DOCUMENT_BYTES, ResponseRefusal, StreamCap, check_content_type, check_declared_length,
    decode_response_body,
};

/// Everything from the first lookup to the last byte, redirects included.
pub const MAX_FETCH_TIME: Duration = Duration::from_secs(30);
/// Longer than any version tag or HTTP date a server sends.
pub const MAX_VALIDATOR_LENGTH: usize = 256;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DocumentRequest {
    pub address: String,
    /// Sent as conditional headers when a stored copy has them, so an unchanged document is not sent.
    pub validators: Validators,
}

/// What a fetch gave back: something new to keep, or word that the stored copy is still current.
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome<T> {
    Fetched(T),
    /// The stored copy is current; the validators are the server's latest.
    NotModified(Validators),
}

pub type FetchOutcome = Outcome<FetchedDocument>;

#[derive(Debug, PartialEq, Eq)]
pub struct FetchedDocument {
    /// The address after redirects, without the default port or a fragment.
    pub final_address: String,
    /// Exactly as received, so a copy can be saved byte for byte.
    pub bytes: Vec<u8>,
    pub decoded: DecodedText,
    pub validators: Validators,
}

/// Fetches a document with every rule applied: checked addresses, at most five checked redirects, the
/// status, type and size checks, and the time limit.
pub async fn fetch_document(
    fetcher: &dyn RemoteFetcher,
    policy: &UrlPolicy,
    request: &DocumentRequest,
) -> Result<FetchOutcome, RemoteError> {
    fetch_document_within(fetcher, policy, request, MAX_FETCH_TIME).await
}

async fn fetch_document_within(
    fetcher: &dyn RemoteFetcher,
    policy: &UrlPolicy,
    request: &DocumentRequest,
    time_limit: Duration,
) -> Result<FetchOutcome, RemoteError> {
    let web = Web { fetcher, policy };
    fetch_within(&web, request, time_limit, |exchange, response| {
        Box::pin(read_document(exchange.address.clone(), response))
    })
    .await
}

/// Where requests go and which addresses they may reach: the pair every hop of a fetch needs.
pub(super) struct Web<'a> {
    pub fetcher: &'a dyn RemoteFetcher,
    pub policy: &'a UrlPolicy,
}

/// Reads the response the server finally gave, once its status says there is a body to read.
pub type ReadingResponse<T> = Pin<Box<dyn Future<Output = Result<T, RemoteError>> + Send>>;

/// Everything both documents and images do: the address check, the lookup, at most five checked
/// redirects, the status check and the whole-fetch time limit. `read` takes it from there.
pub(super) async fn fetch_within<T, R>(
    web: &Web<'_>,
    request: &DocumentRequest,
    time_limit: Duration,
    read: R,
) -> Result<Outcome<T>, RemoteError>
where
    R: FnOnce(&ExchangeRequest, ExchangeResponse) -> ReadingResponse<T>,
{
    tokio::time::timeout(time_limit, follow_and_read(web, request, read))
        .await
        .unwrap_or(Err(RemoteError::TimedOut))
}

async fn follow_and_read<T, R>(
    web: &Web<'_>,
    request: &DocumentRequest,
    read: R,
) -> Result<Outcome<T>, RemoteError>
where
    R: FnOnce(&ExchangeRequest, ExchangeResponse) -> ReadingResponse<T>,
{
    let Web { fetcher, policy } = *web;
    let DocumentRequest {
        address,
        validators: stored,
    } = request;
    let first = policy.check_address(address)?;
    let answers = look_up(fetcher, &first).await?;
    let (mut chain, mut targets) = RedirectChain::start(policy, &answers, address)?;
    loop {
        let exchange = ExchangeRequest {
            address: chain.current().clone(),
            targets,
            validators: validators_for_hop(chain.current(), &first, stored),
        };
        let response = fetcher.exchange(&exchange).await?;
        if !is_redirect(response.status) {
            return outcome_of(&exchange, response, read).await;
        }
        let location = response
            .headers
            .location
            .ok_or(RemoteError::InvalidRedirect)?;
        let answers = look_up(fetcher, &chain.target_of(&location)?).await?;
        targets = chain.follow(&location, &answers)?;
    }
}

/// The stored copy's validators go only to the site that gave them, never to a redirect target
/// elsewhere.
fn validators_for_hop(
    hop: &CheckedAddress,
    first: &CheckedAddress,
    stored: &Validators,
) -> Validators {
    if hop.host == first.host && hop.port == first.port {
        stored.clone()
    } else {
        Validators::default()
    }
}

/// Printable ASCII of a sane length, so a kept validator can always be sent back as a header.
pub fn is_sendable_validator(text: &str) -> bool {
    !text.trim().is_empty()
        && text.len() <= MAX_VALIDATOR_LENGTH
        && text.bytes().all(|byte| (0x20..=0x7e).contains(&byte))
}

fn sendable(value: Option<String>) -> Option<String> {
    value.filter(|text| is_sendable_validator(text))
}

fn is_redirect(status: u16) -> bool {
    matches!(status, 301 | 302 | 303 | 307 | 308)
}

async fn outcome_of<T, R>(
    exchange: &ExchangeRequest,
    response: ExchangeResponse,
    read: R,
) -> Result<Outcome<T>, RemoteError>
where
    R: FnOnce(&ExchangeRequest, ExchangeResponse) -> ReadingResponse<T>,
{
    let sent = &exchange.validators;
    let has_sent_validators = sent.etag.is_some() || sent.last_modified.is_some();
    match response.status {
        200 | 203 => read(exchange, response).await.map(Outcome::Fetched),
        304 if has_sent_validators => Ok(Outcome::NotModified(Validators {
            etag: sendable(response.headers.etag).or_else(|| sent.etag.clone()),
            last_modified: sendable(response.headers.last_modified)
                .or_else(|| sent.last_modified.clone()),
        })),
        status => Err(RemoteError::of_status(status)),
    }
}

async fn read_document(
    address: CheckedAddress,
    response: ExchangeResponse,
) -> Result<FetchedDocument, RemoteError> {
    let ExchangeResponse {
        headers, mut body, ..
    } = response;
    let accepted = check_response_type(&headers, |content_type| {
        check_content_type(content_type, &address.path_and_query)
    })?;
    check_declared_length(headers.content_length.as_deref(), MAX_DOCUMENT_BYTES)?;
    let bytes = read_capped_body(body.as_mut(), MAX_DOCUMENT_BYTES).await?;
    Ok(FetchedDocument {
        final_address: address.url(),
        decoded: decode_response_body(&bytes, accepted.charset),
        bytes,
        validators: Validators {
            etag: sendable(headers.etag),
            last_modified: sendable(headers.last_modified),
        },
    })
}

/// Refuses an encoded body, then asks the caller's own check what this kind of response may be.
pub(super) fn check_response_type<T, C>(
    headers: &ResponseHeaders,
    check: C,
) -> Result<T, RemoteError>
where
    C: FnOnce(Option<&str>) -> Result<T, ResponseRefusal>,
{
    if is_encoded(headers) {
        return Err(RemoteError::InvalidResponse);
    }
    Ok(check(headers.content_type.as_deref())?)
}

/// No compression is asked for, so an encoded body would be shown as bytes it is not.
fn is_encoded(headers: &ResponseHeaders) -> bool {
    headers
        .content_encoding
        .as_deref()
        .is_some_and(|encoding| !encoding.trim().eq_ignore_ascii_case("identity"))
}

pub(super) async fn read_capped_body(
    body: &mut dyn ResponseBody,
    limit: u64,
) -> Result<Vec<u8>, RemoteError> {
    let mut cap = StreamCap::new(limit);
    let mut bytes = Vec::new();
    while let Some(chunk) = body.next_chunk().await? {
        cap.accept_chunk(chunk.len())?;
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

/// The answer of one lookup, handed to the checked resolver so it never looks the host up itself.
#[derive(Default)]
struct LookedUp {
    host: Option<String>,
    addresses: Vec<IpAddr>,
}

impl AddressLookup for LookedUp {
    fn lookup(&self, host: &str) -> Result<Vec<IpAddr>, LookupFailed> {
        match &self.host {
            Some(looked_up) if looked_up == host => Ok(self.addresses.clone()),
            _ => Err(LookupFailed),
        }
    }
}

async fn look_up(
    fetcher: &dyn RemoteFetcher,
    address: &CheckedAddress,
) -> Result<LookedUp, RemoteError> {
    let Host::Name(name) = &address.host else {
        return Ok(LookedUp::default());
    };
    let addresses = fetcher
        .look_up(name)
        .await
        .map_err(|_| RemoteError::HostNotFound)?;
    Ok(LookedUp {
        host: Some(name.clone()),
        addresses,
    })
}

#[cfg(test)]
mod tests {
    use super::super::fixture_fetcher::FixtureFetcher;
    use super::*;

    const SITE: &str = "https://fixtures.mdx.test";

    fn fetch_with(
        fetcher: &FixtureFetcher,
        path: &str,
        validators: Validators,
    ) -> Result<FetchOutcome, RemoteError> {
        let request = DocumentRequest {
            address: format!("{SITE}{path}"),
            validators,
        };
        tauri::async_runtime::block_on(fetch_document(fetcher, &UrlPolicy::default(), &request))
    }

    fn fetch(fetcher: &FixtureFetcher, path: &str) -> Result<FetchOutcome, RemoteError> {
        fetch_with(fetcher, path, Validators::default())
    }

    fn fetched(fetcher: &FixtureFetcher, path: &str) -> FetchedDocument {
        match fetch(fetcher, path) {
            Ok(FetchOutcome::Fetched(document)) => document,
            other => panic!("{path}: {other:?}"),
        }
    }

    fn refusal(path: &str) -> RemoteError {
        fetch(&FixtureFetcher::for_ui_tests(), path).expect_err(path)
    }

    fn refusal_of_address(address: &str) -> (RemoteError, usize) {
        let fetcher = FixtureFetcher::for_ui_tests();
        let request = DocumentRequest {
            address: address.to_owned(),
            validators: Validators::default(),
        };
        let result = tauri::async_runtime::block_on(fetch_document(
            &fetcher,
            &UrlPolicy::default(),
            &request,
        ));
        (result.expect_err(address), fetcher.requests().len())
    }

    fn guide_etag() -> Validators {
        Validators {
            etag: Some("\"guide-v1\"".into()),
            last_modified: None,
        }
    }

    #[test]
    fn fetches_a_markdown_document_with_its_text_bytes_and_validators() {
        let document = fetched(&FixtureFetcher::for_ui_tests(), "/docs/guide.md");

        assert_eq!(document.final_address, format!("{SITE}/docs/guide.md"));
        assert!(document.decoded.text.starts_with("# Guide\n"));
        assert_eq!(document.decoded.text.as_bytes(), document.bytes);
        assert_eq!(
            document.validators,
            Validators {
                etag: Some("\"guide-v1\"".into()),
                last_modified: Some("Tue, 01 Dec 2026 10:00:00 GMT".into()),
            }
        );
    }

    #[test]
    fn keeps_the_fetched_bytes_exactly_and_reports_the_byte_order_mark() {
        let document = fetched(&FixtureFetcher::for_ui_tests(), "/bom-crlf.md");

        assert_eq!(
            document.bytes,
            b"\xEF\xBB\xBF# Byte order mark\r\n\r\nWindows line endings.\r\n"
        );
        assert!(document.decoded.has_byte_order_mark);
        assert_eq!(
            document.decoded.text,
            "# Byte order mark\r\n\r\nWindows line endings.\r\n"
        );
    }

    #[test]
    fn follows_a_redirect_and_reports_the_final_address() {
        let fetcher = FixtureFetcher::for_ui_tests();

        let document = fetched(&fetcher, "/moved.md");

        assert_eq!(document.final_address, format!("{SITE}/docs/guide.md"));
        let urls: Vec<String> = fetcher.requests().into_iter().map(|r| r.url).collect();
        assert_eq!(
            urls,
            [format!("{SITE}/moved.md"), format!("{SITE}/docs/guide.md")]
        );
    }

    #[test]
    fn follows_five_redirects() {
        let fetcher = FixtureFetcher::for_ui_tests();

        let document = fetched(&fetcher, "/hops/2.md");

        assert_eq!(document.final_address, format!("{SITE}/docs/guide.md"));
        assert_eq!(fetcher.requests().len(), 6);
    }

    #[test]
    fn too_many_redirects_stop_the_request_after_the_fifth() {
        let fetcher = FixtureFetcher::for_ui_tests();

        let result = fetch(&fetcher, "/hops/1.md");

        assert_eq!(result, Err(RemoteError::TooManyRedirects));
        assert_eq!(fetcher.requests().len(), 6);
    }

    #[test]
    fn redirect_to_plain_http_stops_the_request_before_any_http_request() {
        let fetcher = FixtureFetcher::for_ui_tests();

        let result = fetch(&fetcher, "/to-http.md");

        assert_eq!(result, Err(RemoteError::NotHttps));
        assert_eq!(fetcher.requests().len(), 1);
    }

    #[test]
    fn refuses_a_redirect_to_a_host_that_resolves_to_a_private_address() {
        let fetcher = FixtureFetcher::for_ui_tests();

        let result = fetch(&fetcher, "/to-private.md");

        assert_eq!(result, Err(RemoteError::LocalNetwork));
        assert_eq!(fetcher.requests().len(), 1);
    }

    #[test]
    fn loopback_address_refused_without_a_connection() {
        assert_eq!(
            refusal_of_address("https://127.0.0.1:8443/notes.md"),
            (RemoteError::LocalNetwork, 0)
        );
    }

    #[test]
    fn public_name_that_resolves_to_a_private_address_is_refused_without_a_connection() {
        assert_eq!(
            refusal_of_address("https://private.mdx.test/notes.md"),
            (RemoteError::LocalNetwork, 0)
        );
    }

    #[test]
    fn plain_http_address_refused_without_a_request() {
        assert_eq!(
            refusal_of_address("http://fixtures.mdx.test/README.md"),
            (RemoteError::NotHttps, 0)
        );
    }

    #[test]
    fn address_with_a_password_refused_without_a_request() {
        assert_eq!(
            refusal_of_address("https://user:secret@fixtures.mdx.test/README.md"),
            (RemoteError::HasUserInfo, 0)
        );
    }

    #[test]
    fn offline_or_unknown_host_reports_that_the_site_was_not_found() {
        assert_eq!(
            refusal_of_address("https://unknown.mdx.test/README.md"),
            (RemoteError::HostNotFound, 0)
        );
    }

    #[test]
    fn oversized_document_stops_reading_at_the_limit() {
        assert_eq!(refusal("/large.md"), RemoteError::TooLarge);
    }

    #[test]
    fn refuses_at_once_when_the_server_announces_more_than_the_limit() {
        assert_eq!(refusal("/announced-large.md"), RemoteError::TooLarge);
    }

    #[test]
    fn web_page_instead_of_markdown_is_refused() {
        assert_eq!(refusal("/page.md"), RemoteError::WebPage);
    }

    #[test]
    fn refuses_a_compressed_body_it_did_not_ask_for() {
        assert_eq!(refusal("/compressed.md"), RemoteError::InvalidResponse);
    }

    #[test]
    fn server_names_a_legacy_character_set_and_the_text_is_decoded_with_it() {
        let document = fetched(&FixtureFetcher::for_ui_tests(), "/legacy-charset.md");

        assert_eq!(document.decoded.text, "# Café \u{201c}menu\u{201d}\n");
        assert_eq!(document.decoded.encoding, "windows-1252");
    }

    #[test]
    fn not_found_and_other_failed_statuses_map_to_their_failures() {
        assert_eq!(refusal("/missing.md"), RemoteError::NotFound);
        assert_eq!(refusal("/unauthorized.md"), RemoteError::SignInRequired);
        assert_eq!(refusal("/rate-limited.md"), RemoteError::RateLimited);
        assert_eq!(refusal("/server-error.md"), RemoteError::ServerError);
    }

    #[test]
    fn no_changes_when_the_server_answers_not_modified() {
        let fetcher = FixtureFetcher::for_ui_tests();

        let result = fetch_with(&fetcher, "/docs/guide.md", guide_etag());

        assert_eq!(
            result,
            Ok(FetchOutcome::NotModified(Validators {
                etag: Some("\"guide-v1\"".into()),
                last_modified: Some("Tue, 01 Dec 2026 10:00:00 GMT".into()),
            }))
        );
        assert_eq!(
            fetcher.requests().first().map(|r| r.validators.clone()),
            Some(guide_etag())
        );
    }

    #[test]
    fn sends_the_stored_validators_after_a_redirect_on_the_same_site() {
        let fetcher = FixtureFetcher::for_ui_tests();

        let result = fetch_with(&fetcher, "/moved.md", guide_etag());

        assert!(matches!(result, Ok(FetchOutcome::NotModified(_))));
        let sent: Vec<Validators> = fetcher
            .requests()
            .into_iter()
            .map(|r| r.validators)
            .collect();
        assert_eq!(sent, [guide_etag(), guide_etag()]);
    }

    #[test]
    fn never_sends_the_stored_validators_to_a_redirect_target_on_another_site() {
        let fetcher = FixtureFetcher::for_ui_tests();

        let result = fetch_with(&fetcher, "/to-mirror.md", guide_etag());

        assert!(matches!(result, Ok(FetchOutcome::Fetched(document))
            if document.final_address == "https://mirror.mdx.test/docs/guide.md"));
        let sent: Vec<(String, Validators)> = fetcher
            .requests()
            .into_iter()
            .map(|r| (r.url, r.validators))
            .collect();
        assert_eq!(
            sent,
            [
                (format!("{SITE}/to-mirror.md"), guide_etag()),
                (
                    "https://mirror.mdx.test/docs/guide.md".to_owned(),
                    Validators::default()
                ),
            ]
        );
    }

    #[test]
    fn drops_validators_that_could_not_be_sent_back_as_a_header() {
        let document = fetched(&FixtureFetcher::for_ui_tests(), "/odd-validators.md");

        assert_eq!(document.validators, Validators::default());
        assert!(is_sendable_validator("\"guide-v1\""));
        assert!(is_sendable_validator(&"a".repeat(MAX_VALIDATOR_LENGTH)));
        for text in [
            "",
            " ",
            "\"a\tb\"",
            "\"a\"\r\nX: y",
            "\"\u{7f}\"",
            "\"é\"",
            &"a".repeat(MAX_VALIDATOR_LENGTH + 1),
        ] {
            assert!(!is_sendable_validator(text), "{text:?}");
        }
    }

    #[test]
    fn changed_document_is_sent_again_when_the_validator_is_out_of_date() {
        let stale = Validators {
            etag: Some("\"guide-v0\"".into()),
            last_modified: None,
        };

        let result = fetch_with(&FixtureFetcher::for_ui_tests(), "/docs/guide.md", stale);

        assert!(matches!(result, Ok(FetchOutcome::Fetched(document))
            if document.validators.etag.as_deref() == Some("\"guide-v1\"")));
    }

    #[test]
    fn slow_server_stops_at_the_time_limit() {
        let request = DocumentRequest {
            address: format!("{SITE}/slow.md"),
            validators: Validators::default(),
        };
        let fetcher = FixtureFetcher::for_ui_tests();

        let result = tauri::async_runtime::block_on(fetch_document_within(
            &fetcher,
            &UrlPolicy::default(),
            &request,
            Duration::from_millis(50),
        ));

        assert_eq!(result, Err(RemoteError::TimedOut));
        assert_eq!(MAX_FETCH_TIME, Duration::from_secs(30));
    }

    #[test]
    fn refuses_a_domain_the_organisation_blocks_without_a_request() {
        let fetcher = FixtureFetcher::for_ui_tests();
        let policy = UrlPolicy::new(Vec::<&str>::new(), ["fixtures.mdx.test"]);
        let request = DocumentRequest {
            address: format!("{SITE}/README.md"),
            validators: Validators::default(),
        };

        let result = tauri::async_runtime::block_on(fetch_document(&fetcher, &policy, &request));

        assert_eq!(result, Err(RemoteError::BlockedDomain));
        assert!(fetcher.requests().is_empty());
    }
}
