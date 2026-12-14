use std::sync::Arc;

use tauri::http::{Response, StatusCode, header};

use crate::attachments::ImageKind;
use crate::remote_documents::{
    PictureToStore, RemoteCache, RemoteError, RemoteFetcher, RemoteRequests, canonical_web_key,
    is_canonical_web_key,
};

/// What the protocol needs to serve a picture for a web document: where copies are kept, who may
/// fetch, and whether the organisation allows web pictures at all.
pub struct WebImageAccess<F: RemoteFetcher> {
    pub cache: Arc<RemoteCache>,
    pub requests: Arc<RemoteRequests<F>>,
    pub are_remote_images_blocked: bool,
}

/// Serves a picture a web document refers to. The picture is fetched only after the reader allowed
/// web pictures in that document; until then every request is refused, so opening a web document
/// tells its server nothing about the pictures in it.
pub async fn serve_web_image<F: RemoteFetcher>(
    document: &str,
    source: &str,
    window: &str,
    access: &WebImageAccess<F>,
) -> Response<Vec<u8>> {
    if access.are_remote_images_blocked {
        return refused(StatusCode::FORBIDDEN);
    }
    let Some(document_key) = web_key_of(document) else {
        return refused(StatusCode::BAD_REQUEST);
    };
    let Some(picture_key) = picture_key_for(source) else {
        return refused(StatusCode::BAD_REQUEST);
    };
    if access.cache.are_images_allowed(&document_key) != Ok(true) {
        return refused(StatusCode::FORBIDDEN);
    }
    // The cache drops a copy it cannot read as a picture, so a damaged one falls through
    // to the fetch below instead of being shown or refused for good.
    if let Ok(bytes) = access.cache.open_picture(&picture_key)
        && let Some(kind) = ImageKind::of(&bytes)
    {
        return picture_response(kind, bytes);
    }
    fetch_and_keep(&picture_key, window, access).await
}

async fn fetch_and_keep<F: RemoteFetcher>(
    picture_key: &str,
    window: &str,
    access: &WebImageAccess<F>,
) -> Response<Vec<u8>> {
    let clear_count_at_fetch = access.cache.clear_count();
    let request_id = format!("image:{picture_key}");
    let fetched = access
        .requests
        .fetch_image(window, &request_id, picture_key)
        .await;
    let image = match fetched {
        Ok(image) => image,
        Err(error) => return refused(status_for(error)),
    };
    // A picture that cannot be kept is still shown; the cache only saves the next fetch.
    let _ = access.cache.store_picture(
        &PictureToStore {
            key: picture_key,
            final_address: &image.final_address,
            bytes: &image.bytes,
            fetched_at_ms: fetched_at_ms(),
            clear_count_at_fetch,
        },
        &Default::default(),
    );
    picture_response(image.kind, image.bytes)
}

fn fetched_at_ms() -> u64 {
    u64::try_from(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |since| since.as_millis()),
    )
    .unwrap_or(u64::MAX)
}

/// The document's own address, when the request names a web document rather than a file.
pub fn web_key_of(document: &str) -> Option<String> {
    is_canonical_web_key(document).then(|| document.to_owned())
}

/// The address of a picture in a web document. The window resolves a relative reference against the
/// document's address before asking, so a reference that is not an address of its own is refused
/// here rather than guessed at.
fn picture_key_for(source: &str) -> Option<String> {
    canonical_web_key(source)
}

/// The reader is told only that the picture is not there. A web document's server must not learn
/// from the status which of its addresses the app refused and why.
fn status_for(error: RemoteError) -> StatusCode {
    match error {
        RemoteError::TurnedOffByOrganisation
        | RemoteError::BlockedDomain
        | RemoteError::NotAllowedDomain
        | RemoteError::LocalNetwork => StatusCode::FORBIDDEN,
        _ => StatusCode::NOT_FOUND,
    }
}

fn picture_response(kind: ImageKind, bytes: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .header(header::CONTENT_TYPE, kind.media_type())
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CONTENT_SECURITY_POLICY, "default-src 'none'")
        .body(bytes)
        .unwrap_or_else(|_| refused(StatusCode::INTERNAL_SERVER_ERROR))
}

fn refused(status: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = status;
    response
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;
    use std::path::Path;

    use tempfile::TempDir;

    use super::*;
    use crate::documents::decode_document_bytes;
    use crate::organisation_policies::PolicySnapshot;
    use crate::remote_documents::{
        CopyToStore, FetchedDocument, FixtureFetcher, RemoteCacheError, Validators,
    };

    const DOCUMENT: &str = "https://fixtures.mdx.test/docs/guide.md";
    const DIAGRAM: &str = "https://fixtures.mdx.test/images/diagram.png";
    const NOT_AN_IMAGE: &str = "https://fixtures.mdx.test/images/not-an-image.png";
    const NOT_FETCHABLE: &str = "https://fixtures.mdx.test/images/absent.png";

    struct Fixture {
        _folder: TempDir,
        access: WebImageAccess<FixtureFetcher>,
    }

    impl Fixture {
        fn new() -> Self {
            let folder = tempfile::tempdir().unwrap();
            Self {
                access: WebImageAccess {
                    cache: Arc::new(RemoteCache::new(folder.path())),
                    requests: Arc::new(RemoteRequests::new(
                        FixtureFetcher::for_ui_tests(),
                        &PolicySnapshot::default(),
                    )),
                    are_remote_images_blocked: false,
                },
                _folder: folder,
            }
        }

        /// Keeps a copy of the document, which is what consent is recorded against.
        fn with_the_document_open(self) -> Self {
            self.access
                .cache
                .store(
                    &CopyToStore {
                        key: DOCUMENT,
                        document: &document(),
                        fetched_at_ms: 1_796_119_200_000,
                        clear_count_at_fetch: self.access.cache.clear_count(),
                    },
                    &HashSet::new(),
                )
                .expect("the document is kept");
            self
        }

        fn with_images_allowed(self) -> Self {
            self.access
                .cache
                .allow_images(DOCUMENT)
                .expect("consent is recorded");
            self
        }

        fn serve(&self, source: &str) -> Response<Vec<u8>> {
            tauri::async_runtime::block_on(serve_web_image(DOCUMENT, source, "main", &self.access))
        }

        fn exchanges(&self) -> usize {
            self.access.requests.fetcher().requests().len()
        }
    }

    fn document() -> FetchedDocument {
        let bytes = b"# Guide\n\n![](diagram.png)\n".to_vec();
        FetchedDocument {
            final_address: DOCUMENT.to_owned(),
            decoded: decode_document_bytes(&bytes),
            bytes,
            validators: Validators::default(),
        }
    }

    #[test]
    fn serves_a_picture_the_reader_allowed() {
        let fixture = Fixture::new()
            .with_the_document_open()
            .with_images_allowed();

        let response = fixture.serve(DIAGRAM);

        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CONTENT_TYPE], "image/png");
        assert_eq!(
            response.headers()[header::X_CONTENT_TYPE_OPTIONS],
            "nosniff"
        );
    }

    #[test]
    fn a_window_never_connects_before_the_reader_allows_web_pictures() {
        let fixture = Fixture::new().with_the_document_open();

        let response = fixture.serve(DIAGRAM);

        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        assert_eq!(fixture.exchanges(), 0, "nothing reached the server");
    }

    #[test]
    fn a_document_with_no_offline_copy_has_allowed_nothing() {
        let fixture = Fixture::new();

        let response = fixture.serve(DIAGRAM);

        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        assert_eq!(fixture.exchanges(), 0);
    }

    #[test]
    fn refuses_every_picture_when_the_organisation_blocks_web_pictures() {
        let mut fixture = Fixture::new()
            .with_the_document_open()
            .with_images_allowed();
        fixture.access.are_remote_images_blocked = true;

        let response = fixture.serve(DIAGRAM);

        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        assert_eq!(fixture.exchanges(), 0);
    }

    #[test]
    fn a_non_image_refused_by_the_fetch_is_not_shown() {
        let fixture = Fixture::new()
            .with_the_document_open()
            .with_images_allowed();

        let response = fixture.serve(NOT_AN_IMAGE);

        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert!(response.body().is_empty());
    }

    #[test]
    fn a_kept_picture_is_served_without_asking_the_server_again() {
        let fixture = Fixture::new()
            .with_the_document_open()
            .with_images_allowed();
        assert_eq!(fixture.serve(DIAGRAM).status(), StatusCode::OK);
        let after_the_first = fixture.exchanges();
        assert!(
            after_the_first > 0,
            "the first request did reach the server"
        );

        let response = fixture.serve(DIAGRAM);

        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(fixture.exchanges(), after_the_first, "the copy was enough");
    }

    #[test]
    fn refuses_a_source_that_is_not_an_address_of_its_own() {
        let fixture = Fixture::new()
            .with_the_document_open()
            .with_images_allowed();

        let response = fixture.serve("diagram.png");

        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert_eq!(fixture.exchanges(), 0);
    }

    #[test]
    fn refuses_a_picture_asked_for_by_a_file_on_this_machine() {
        let fixture = Fixture::new();

        let response = tauri::async_runtime::block_on(serve_web_image(
            &Path::new("C:/notes/guide.md").to_string_lossy(),
            DIAGRAM,
            "main",
            &fixture.access,
        ));

        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        assert_eq!(fixture.exchanges(), 0);
    }

    #[test]
    fn a_damaged_copy_is_dropped_and_the_picture_is_fetched_again() {
        let fixture = Fixture::new()
            .with_the_document_open()
            .with_images_allowed();
        fixture
            .access
            .cache
            .store_picture(
                &PictureToStore {
                    key: DIAGRAM,
                    final_address: DIAGRAM,
                    bytes: b"not a picture at all",
                    fetched_at_ms: 1_796_119_200_000,
                    clear_count_at_fetch: fixture.access.cache.clear_count(),
                },
                &Default::default(),
            )
            .expect("the bytes are kept");

        let response = fixture.serve(DIAGRAM);

        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()["content-type"], "image/png");
        assert_eq!(fixture.exchanges(), 1, "the damaged copy was fetched again");
    }

    #[test]
    fn a_damaged_copy_is_never_served_as_a_picture() {
        let fixture = Fixture::new()
            .with_the_document_open()
            .with_images_allowed();
        let damaged = b"not a picture at all";
        fixture
            .access
            .cache
            .store_picture(
                &PictureToStore {
                    key: NOT_FETCHABLE,
                    final_address: NOT_FETCHABLE,
                    bytes: damaged,
                    fetched_at_ms: 1_796_119_200_000,
                    clear_count_at_fetch: fixture.access.cache.clear_count(),
                },
                &Default::default(),
            )
            .expect("the bytes are kept");

        let response = fixture.serve(NOT_FETCHABLE);

        assert_ne!(response.status(), StatusCode::OK);
        assert_ne!(response.body().as_slice(), damaged);
    }

    #[test]
    fn asking_for_a_picture_of_a_document_that_is_not_an_address_is_refused_by_the_cache() {
        let cache = RemoteCache::new(Path::new("."));

        assert_eq!(
            cache.are_images_allowed("not an address"),
            Err(RemoteCacheError::InvalidRequest)
        );
    }
}
