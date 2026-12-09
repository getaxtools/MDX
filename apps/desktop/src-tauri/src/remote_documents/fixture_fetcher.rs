use std::fs::{self, OpenOptions};
use std::io::Write;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use super::address_policy::Host;
use super::checked_resolver::LookupFailed;
use super::remote_fetcher::{
    BoxFuture, ExchangeRequest, ExchangeResponse, RemoteFetcher, ResponseBody, ResponseHeaders,
    TransportFailure, Validators,
};

/// Where a host's address comes from when its folder has no address file: public, so it passes.
pub const FIXTURE_PUBLIC_ADDRESS: IpAddr = IpAddr::V4(Ipv4Addr::new(93, 184, 216, 34));

const ADDRESS_FILE: &str = ".address";
const SIDECAR_EXTENSION: &str = ".headers";
const CHUNK_BYTES: usize = 64 * 1024;

/// Serves `tests/fixtures/remote/<host>/<path>` instead of the network, for UI tests and unit tests.
///
/// A fixture may have a `<file>.headers` file beside it: lines `name: value` set response headers,
/// `@status <code>` sets the status, `@repeat <count>` sends the body that many times, and `@stall`
/// makes the server never answer. A host folder may hold an `.address` file with the address its
/// name resolves to.
pub struct FixtureFetcher {
    root: PathBuf,
    requests: Mutex<Vec<LoggedRequest>>,
    request_log_file: Option<PathBuf>,
}

/// One exchange as the fixture server saw it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoggedRequest {
    pub url: String,
    pub connected_to: Vec<SocketAddr>,
    pub validators: Validators,
}

impl FixtureFetcher {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            requests: Mutex::new(Vec::new()),
            request_log_file: None,
        }
    }

    /// Also appends each request to this file as a line of JSON, so a UI test can read what the app
    /// asked for, across restarts too.
    pub fn with_request_log_file(mut self, file: PathBuf) -> Self {
        self.request_log_file = Some(file);
        self
    }

    #[cfg(all(test, feature = "webdriver"))]
    pub fn request_log_file(&self) -> Option<&Path> {
        self.request_log_file.as_deref()
    }

    /// The fixtures of the source tree the UI test app was built from.
    pub fn for_ui_tests() -> Self {
        Self::new(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tests/fixtures/remote"))
    }

    #[cfg_attr(
        not(test),
        expect(
            dead_code,
            reason = "the desktop UI tests read the request log file instead"
        )
    )]
    pub fn requests(&self) -> Vec<LoggedRequest> {
        self.requests
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    fn host_folder(&self, host: &str) -> Option<PathBuf> {
        let is_plain_name = !host.is_empty()
            && host
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
            && !host.starts_with('.');
        let folder = self.root.join(host);
        (is_plain_name && folder.is_dir()).then_some(folder)
    }

    fn log(&self, request: &ExchangeRequest) {
        let logged = LoggedRequest {
            url: request.address.url(),
            connected_to: request.targets.addresses.clone(),
            validators: request.validators.clone(),
        };
        if let Some(file) = &self.request_log_file {
            append_to_request_log(file, &logged);
        }
        self.requests
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(logged);
    }

    fn answer(&self, request: &ExchangeRequest) -> Option<ExchangeResponse> {
        let Host::Name(host) = &request.address.host else {
            return None;
        };
        let file = fixture_file(&self.host_folder(host)?, &request.address.path_and_query)?;
        let body = fs::read(&file).ok()?;
        let sidecar = fs::read_to_string(sidecar_of(&file)).unwrap_or_default();
        Some(Fixture::read(&file, body, &sidecar).respond(&request.validators))
    }
}

impl RemoteFetcher for FixtureFetcher {
    fn look_up<'a>(&'a self, host: &'a str) -> BoxFuture<'a, Result<Vec<IpAddr>, LookupFailed>> {
        Box::pin(async move {
            let folder = self.host_folder(host).ok_or(LookupFailed)?;
            match fs::read_to_string(folder.join(ADDRESS_FILE)) {
                Ok(text) => text
                    .trim()
                    .parse()
                    .map(|address| vec![address])
                    .map_err(|_| LookupFailed),
                Err(_) => Ok(vec![FIXTURE_PUBLIC_ADDRESS]),
            }
        })
    }

    fn exchange<'a>(
        &'a self,
        request: &'a ExchangeRequest,
    ) -> BoxFuture<'a, Result<ExchangeResponse, TransportFailure>> {
        self.log(request);
        let Some(response) = self.answer(request) else {
            return Box::pin(async { Ok(not_found()) });
        };
        if response.status == STALLED_STATUS {
            return Box::pin(std::future::pending());
        }
        Box::pin(async move { Ok(response) })
    }
}

/// A status no server sends, used inside the fetcher only to mark a stalled fixture.
const STALLED_STATUS: u16 = 0;

/// The file for a path, when every segment is plain and it is neither a sidecar nor an address file.
fn fixture_file(host_folder: &Path, path_and_query: &str) -> Option<PathBuf> {
    let path = path_and_query.split('?').next().unwrap_or_default();
    let segments: Vec<&str> = path.split('/').skip(1).collect();
    let is_plain = |segment: &&str| {
        !segment.is_empty()
            && !segment.starts_with('.')
            && segment
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
    };
    if segments.is_empty() || !segments.iter().all(is_plain) || path.ends_with(SIDECAR_EXTENSION) {
        return None;
    }
    let file = segments
        .iter()
        .fold(host_folder.to_path_buf(), |folder, segment| {
            folder.join(segment)
        });
    file.is_file().then_some(file)
}

/// A test that cannot read the log fails on its own, so a write that fails is not reported here.
fn append_to_request_log(file: &Path, logged: &LoggedRequest) {
    let line = serde_json::json!({
        "url": logged.url,
        "etag": logged.validators.etag,
        "lastModified": logged.validators.last_modified,
    });
    if let Ok(mut log) = OpenOptions::new().create(true).append(true).open(file) {
        let _ = writeln!(log, "{line}");
    }
}

fn sidecar_of(file: &Path) -> PathBuf {
    let mut name = file.as_os_str().to_owned();
    name.push(SIDECAR_EXTENSION);
    PathBuf::from(name)
}

struct Fixture {
    status: u16,
    headers: ResponseHeaders,
    body: Vec<u8>,
    repeat: usize,
    stalls: bool,
}

impl Fixture {
    fn read(file: &Path, body: Vec<u8>, sidecar: &str) -> Self {
        let mut fixture = Self {
            status: 200,
            headers: ResponseHeaders {
                content_type: Some(content_type_of(file).to_owned()),
                content_length: Some(body.len().to_string()),
                ..ResponseHeaders::default()
            },
            body,
            repeat: 1,
            stalls: false,
        };
        for line in sidecar.lines().map(str::trim) {
            fixture.apply(line);
        }
        fixture
    }

    fn apply(&mut self, line: &str) {
        if line == "@stall" {
            self.stalls = true;
        } else if let Some(code) = line.strip_prefix("@status ") {
            self.status = code.trim().parse().unwrap_or(500);
        } else if let Some(count) = line.strip_prefix("@repeat ") {
            self.repeat = count.trim().parse().unwrap_or(1);
            self.headers.content_length = None;
        } else if let Some((name, value)) = line.split_once(':') {
            self.set_header(&name.trim().to_ascii_lowercase(), value.trim());
        }
    }

    fn set_header(&mut self, name: &str, value: &str) {
        let value = (!value.is_empty()).then(|| value.to_owned());
        let headers = &mut self.headers;
        match name {
            "content-type" => headers.content_type = value,
            "content-length" => headers.content_length = value,
            "content-encoding" => headers.content_encoding = value,
            "location" => headers.location = value,
            "etag" => headers.etag = value,
            "last-modified" => headers.last_modified = value,
            _ => {}
        }
    }

    fn is_unchanged_for(&self, validators: &Validators) -> bool {
        let same = |sent: &Option<String>, kept: &Option<String>| sent.is_some() && sent == kept;
        same(&validators.etag, &self.headers.etag)
            || same(&validators.last_modified, &self.headers.last_modified)
    }

    fn respond(self, validators: &Validators) -> ExchangeResponse {
        if self.stalls {
            return ExchangeResponse {
                status: STALLED_STATUS,
                headers: ResponseHeaders::default(),
                body: Box::new(RepeatedBody::empty()),
            };
        }
        if self.status == 200 && self.is_unchanged_for(validators) {
            return ExchangeResponse {
                status: 304,
                headers: ResponseHeaders {
                    etag: self.headers.etag,
                    last_modified: self.headers.last_modified,
                    ..ResponseHeaders::default()
                },
                body: Box::new(RepeatedBody::empty()),
            };
        }
        ExchangeResponse {
            status: self.status,
            headers: self.headers,
            body: Box::new(RepeatedBody::new(self.body, self.repeat)),
        }
    }
}

fn content_type_of(file: &Path) -> &'static str {
    let extension = file
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    match extension.as_str() {
        "md" | "markdown" => "text/markdown; charset=utf-8",
        "txt" => "text/plain; charset=utf-8",
        "html" => "text/html; charset=utf-8",
        "png" => "image/png",
        _ => "application/octet-stream",
    }
}

fn not_found() -> ExchangeResponse {
    let body = b"not found".to_vec();
    ExchangeResponse {
        status: 404,
        headers: ResponseHeaders {
            content_type: Some("text/plain".into()),
            content_length: Some(body.len().to_string()),
            ..ResponseHeaders::default()
        },
        body: Box::new(RepeatedBody::new(body, 1)),
    }
}

/// Hands out the body in chunks, made only when asked for, so a large body never sits in memory.
struct RepeatedBody {
    unit: Vec<u8>,
    remaining_units: usize,
    offset: usize,
}

impl RepeatedBody {
    fn new(unit: Vec<u8>, count: usize) -> Self {
        let remaining_units = if unit.is_empty() { 0 } else { count };
        Self {
            unit,
            remaining_units,
            offset: 0,
        }
    }

    fn empty() -> Self {
        Self::new(Vec::new(), 0)
    }

    fn next_piece(&mut self) -> Option<Vec<u8>> {
        if self.remaining_units == 0 {
            return None;
        }
        let end = (self.offset + CHUNK_BYTES).min(self.unit.len());
        let piece = self.unit.get(self.offset..end).unwrap_or_default().to_vec();
        self.offset = end;
        if self.offset == self.unit.len() {
            self.offset = 0;
            self.remaining_units -= 1;
        }
        Some(piece)
    }
}

impl ResponseBody for RepeatedBody {
    fn next_chunk(&mut self) -> BoxFuture<'_, Result<Option<Vec<u8>>, TransportFailure>> {
        let piece = self.next_piece();
        Box::pin(async move { Ok(piece) })
    }
}

#[cfg(test)]
mod tests {
    use std::task::{Context, Poll, Waker};

    use super::super::address_policy::UrlPolicy;
    use super::super::checked_resolver::ConnectionTargets;
    use super::*;

    const FIXTURE_HOST: &str = "fixtures.mdx.test";

    fn fetcher() -> FixtureFetcher {
        FixtureFetcher::for_ui_tests()
    }

    fn request_for(address: &str, validators: Validators) -> ExchangeRequest {
        let address = UrlPolicy::default().check_address(address).unwrap();
        ExchangeRequest {
            targets: ConnectionTargets {
                server_name: address.host_text(),
                addresses: vec![SocketAddr::new(FIXTURE_PUBLIC_ADDRESS, address.port)],
            },
            address,
            validators,
        }
    }

    fn fetch(fetcher: &FixtureFetcher, address: &str) -> (u16, ResponseHeaders, Vec<u8>) {
        fetch_with(fetcher, address, Validators::default())
    }

    fn fetch_with(
        fetcher: &FixtureFetcher,
        address: &str,
        validators: Validators,
    ) -> (u16, ResponseHeaders, Vec<u8>) {
        let request = request_for(address, validators);
        tauri::async_runtime::block_on(async {
            let mut response = fetcher.exchange(&request).await.unwrap();
            let mut body = Vec::new();
            while let Some(chunk) = response.body.next_chunk().await.unwrap() {
                body.extend(chunk);
            }
            (response.status, response.headers, body)
        })
    }

    fn fixture_bytes(path: &str) -> Vec<u8> {
        fs::read(fetcher().root.join(FIXTURE_HOST).join(path)).unwrap()
    }

    #[test]
    fn serves_a_fixture_with_the_headers_of_its_sidecar_file() {
        let (status, headers, body) = fetch(
            &fetcher(),
            "https://fixtures.mdx.test/docs/guide.md?plain=1",
        );

        assert_eq!(status, 200);
        assert_eq!(body, fixture_bytes("docs/guide.md"));
        assert_eq!(
            headers.content_type.as_deref(),
            Some("text/markdown; charset=utf-8")
        );
        assert_eq!(headers.etag.as_deref(), Some("\"guide-v1\""));
        assert_eq!(
            headers.last_modified.as_deref(),
            Some("Tue, 01 Dec 2026 10:00:00 GMT")
        );
        assert_eq!(headers.content_length, Some(body.len().to_string()));
    }

    #[test]
    fn serves_a_fixture_without_a_sidecar_with_a_type_from_its_extension() {
        let (status, headers, body) = fetch(&fetcher(), "https://fixtures.mdx.test/README.md");

        assert_eq!(status, 200);
        assert_eq!(body, fixture_bytes("README.md"));
        assert_eq!(
            headers.content_type.as_deref(),
            Some("text/markdown; charset=utf-8")
        );
        assert_eq!(headers.etag, None);
    }

    #[test]
    fn serves_the_status_and_location_of_a_redirect_fixture() {
        let (status, headers, _) = fetch(&fetcher(), "https://fixtures.mdx.test/moved.md");

        assert_eq!(status, 301);
        assert_eq!(headers.location.as_deref(), Some("/docs/guide.md"));
    }

    #[test]
    fn answers_not_found_for_a_missing_fixture_a_sidecar_or_an_address_file() {
        for address in [
            "https://fixtures.mdx.test/missing.md",
            "https://fixtures.mdx.test/docs/guide.md.headers",
            "https://fixtures.mdx.test/.address",
            "https://fixtures.mdx.test/docs",
            "https://fixtures.mdx.test/",
            "https://unknown.mdx.test/README.md",
        ] {
            assert_eq!(fetch(&fetcher(), address).0, 404, "{address}");
        }
    }

    #[test]
    fn answers_not_modified_when_a_validator_matches() {
        let etag = Validators {
            etag: Some("\"guide-v1\"".into()),
            last_modified: None,
        };
        let date = Validators {
            etag: None,
            last_modified: Some("Tue, 01 Dec 2026 10:00:00 GMT".into()),
        };
        let stale = Validators {
            etag: Some("\"guide-v0\"".into()),
            last_modified: None,
        };
        let address = "https://fixtures.mdx.test/docs/guide.md";

        let (status, headers, body) = fetch_with(&fetcher(), address, etag);

        assert_eq!((status, body.len()), (304, 0));
        assert_eq!(headers.etag.as_deref(), Some("\"guide-v1\""));
        assert_eq!(fetch_with(&fetcher(), address, date).0, 304);
        assert_eq!(fetch_with(&fetcher(), address, stale).0, 200);
    }

    #[test]
    fn logs_every_request_with_its_address_connection_and_validators() {
        let fetcher = fetcher();
        let validators = Validators {
            etag: Some("\"x\"".into()),
            last_modified: None,
        };

        fetch(&fetcher, "https://fixtures.mdx.test/README.md");
        fetch_with(
            &fetcher,
            "https://fixtures.mdx.test/missing.md",
            validators.clone(),
        );

        assert_eq!(
            fetcher.requests(),
            [
                LoggedRequest {
                    url: "https://fixtures.mdx.test/README.md".into(),
                    connected_to: vec!["93.184.216.34:443".parse().unwrap()],
                    validators: Validators::default(),
                },
                LoggedRequest {
                    url: "https://fixtures.mdx.test/missing.md".into(),
                    connected_to: vec!["93.184.216.34:443".parse().unwrap()],
                    validators,
                },
            ]
        );
    }

    #[test]
    fn appends_every_request_to_the_request_log_file_as_a_line_of_json() {
        let folder = tempfile::tempdir().unwrap();
        let log_file = folder.path().join("requests.log");
        let fetcher = fetcher().with_request_log_file(log_file.clone());
        let validators = Validators {
            etag: Some("\"guide-v1\"".into()),
            last_modified: None,
        };

        fetch(&fetcher, "https://fixtures.mdx.test/README.md");
        fetch_with(
            &fetcher,
            "https://fixtures.mdx.test/docs/guide.md",
            validators,
        );

        let lines: Vec<serde_json::Value> = fs::read_to_string(&log_file)
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(
            lines,
            [
                serde_json::json!({
                    "url": "https://fixtures.mdx.test/README.md",
                    "etag": null,
                    "lastModified": null,
                }),
                serde_json::json!({
                    "url": "https://fixtures.mdx.test/docs/guide.md",
                    "etag": "\"guide-v1\"",
                    "lastModified": null,
                }),
            ]
        );
    }

    #[test]
    fn sends_a_repeated_body_in_chunks_without_announcing_its_length() {
        let request = request_for("https://fixtures.mdx.test/large.md", Validators::default());
        let unit = fixture_bytes("large.md");

        let (headers, chunk_lengths) = tauri::async_runtime::block_on(async {
            let mut response = fetcher().exchange(&request).await.unwrap();
            let mut lengths = Vec::new();
            while let Some(chunk) = response.body.next_chunk().await.unwrap() {
                lengths.push(chunk.len());
            }
            (response.headers, lengths)
        });

        assert_eq!(headers.content_length, None);
        assert!(chunk_lengths.iter().all(|length| *length <= CHUNK_BYTES));
        assert_eq!(chunk_lengths.iter().sum::<usize>(), unit.len() * 21_000);
    }

    #[test]
    fn never_answers_for_a_stalled_fixture() {
        let fetcher = fetcher();
        let request = request_for("https://fixtures.mdx.test/slow.md", Validators::default());
        let mut exchange = fetcher.exchange(&request);

        let first_poll = exchange
            .as_mut()
            .poll(&mut Context::from_waker(Waker::noop()));

        assert!(matches!(first_poll, Poll::Pending));
        assert_eq!(fetcher.requests().len(), 1);
    }

    #[test]
    fn looks_up_a_fixture_host_as_public_or_as_its_address_file_says() {
        let fetcher = fetcher();
        tauri::async_runtime::block_on(async {
            assert_eq!(
                fetcher.look_up(FIXTURE_HOST).await,
                Ok(vec![FIXTURE_PUBLIC_ADDRESS])
            );
            assert_eq!(
                fetcher.look_up("private.mdx.test").await,
                Ok(vec!["192.168.1.10".parse().unwrap()])
            );
            assert_eq!(fetcher.look_up("unknown.mdx.test").await, Err(LookupFailed));
            assert_eq!(fetcher.look_up("..").await, Err(LookupFailed));
        });
    }
}
