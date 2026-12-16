use std::time::Duration;

use crate::attachments::ImageKind;

use super::address_policy::UrlPolicy;
use super::document_fetch::{
    DocumentRequest, Outcome, Web, check_response_type, fetch_within, read_capped_body,
};
use super::remote_error::RemoteError;
use super::remote_fetcher::{ExchangeResponse, RemoteFetcher, Validators};
use super::response_limits::{ResponseRefusal, check_declared_length};

/// Pictures are held to far less than a document, since a page may ask for many of them.
pub const MAX_REMOTE_IMAGE_BYTES: u64 = 10 * 1024 * 1024;
/// A picture must not hold a page open as long as the document it belongs to may.
pub const MAX_IMAGE_FETCH_TIME: Duration = Duration::from_secs(15);

/// A picture fetched from the web, ready to be served to the document window.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FetchedImage {
    /// The address after redirects, so a kept copy records where the bytes came from.
    pub final_address: String,
    pub bytes: Vec<u8>,
    /// Taken from the bytes, so the window is told what the picture really is.
    pub kind: ImageKind,
}

/// Fetches one picture with the rules documents follow - checked addresses, checked redirects, no
/// compression, a time limit - and its own size limit and picture check.
pub async fn fetch_image(
    fetcher: &dyn RemoteFetcher,
    policy: &UrlPolicy,
    address: &str,
) -> Result<FetchedImage, RemoteError> {
    let web = Web { fetcher, policy };
    // No stored copy is consulted for a picture, so no validators go out and a 304 cannot be right.
    let request = DocumentRequest {
        address: address.to_owned(),
        validators: Validators::default(),
    };
    match fetch_within(
        &web,
        &request,
        MAX_IMAGE_FETCH_TIME,
        |exchange, response| Box::pin(read_image(exchange.address.url(), response)),
    )
    .await?
    {
        Outcome::Fetched(image) => Ok(image),
        // No validators are sent, so a server answering "not modified" is answering something else.
        Outcome::NotModified(_) => Err(RemoteError::InvalidResponse),
    }
}

async fn read_image(
    final_address: String,
    response: ExchangeResponse,
) -> Result<FetchedImage, RemoteError> {
    let ExchangeResponse {
        headers, mut body, ..
    } = response;
    let declared = check_response_type(&headers, check_image_type)?;
    check_declared_length(headers.content_length.as_deref(), MAX_REMOTE_IMAGE_BYTES)?;
    let bytes = read_capped_body(body.as_mut(), MAX_REMOTE_IMAGE_BYTES).await?;
    let kind = ImageKind::of(&bytes).ok_or(RemoteError::NotAnImage)?;
    if kind.media_type() != declared {
        return Err(RemoteError::NotAnImage);
    }
    Ok(FetchedImage {
        final_address,
        bytes,
        kind,
    })
}

/// The media type the server named, when it is one the bytes themselves can be checked against.
///
/// Drawings are refused from the web however they are announced: a drawing is read as markup, so a
/// hostile server could hide a page of script in one, and the check for it is a search for `<svg`
/// rather than a signature, which such a page passes.
fn check_image_type(content_type: Option<&str>) -> Result<&'static str, ResponseRefusal> {
    let header = content_type.ok_or(ResponseRefusal::NotAnImage)?;
    let media_type = header
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    [
        ImageKind::Png,
        ImageKind::Jpeg,
        ImageKind::Gif,
        ImageKind::WebP,
    ]
    .into_iter()
    .map(ImageKind::media_type)
    .find(|known| *known == media_type)
    .ok_or(ResponseRefusal::NotAnImage)
}

#[cfg(test)]
mod tests {
    use super::super::fixture_fetcher::FixtureFetcher;
    use super::*;

    const IMAGES: &str = "https://fixtures.mdx.test/images";

    fn fetch(path: &str) -> Result<FetchedImage, RemoteError> {
        let fetcher = FixtureFetcher::for_ui_tests();
        tauri::async_runtime::block_on(fetch_image(
            &fetcher,
            &UrlPolicy::default(),
            &format!("{IMAGES}{path}"),
        ))
    }

    #[test]
    fn fetches_a_picture_and_tells_its_kind_from_the_bytes() {
        let image = fetch("/diagram.png").expect("diagram");

        assert_eq!(image.kind, ImageKind::Png);
        assert!(image.bytes.starts_with(b"\x89PNG\r\n\x1a\n"));
    }

    #[test]
    fn a_fetched_picture_records_the_address_it_came_from() {
        let image = fetch("/diagram.png").expect("diagram");

        assert_eq!(image.final_address, format!("{IMAGES}/diagram.png"));
    }

    #[test]
    fn refuses_an_address_that_answers_with_a_web_page() {
        assert_eq!(fetch("/not-an-image.png"), Err(RemoteError::NotAnImage));
    }

    #[test]
    fn refuses_a_picture_whose_bytes_are_not_the_type_the_server_named() {
        assert_eq!(fetch("/wrong-type.png"), Err(RemoteError::NotAnImage));
    }

    #[test]
    fn refuses_a_web_page_that_calls_itself_a_drawing() {
        assert_eq!(fetch("/claims-svg.png"), Err(RemoteError::NotAnImage));
    }

    #[test]
    fn refuses_a_picture_announced_as_larger_than_the_limit() {
        assert_eq!(fetch("/announced-huge.png"), Err(RemoteError::TooLarge));
    }

    #[test]
    fn refuses_a_picture_whose_body_passes_the_limit_as_it_arrives() {
        assert_eq!(fetch("/streamed-huge.png"), Err(RemoteError::TooLarge));
    }

    #[test]
    fn refuses_an_address_with_no_picture_at_all() {
        assert_eq!(fetch("/missing.png"), Err(RemoteError::NotFound));
    }

    #[test]
    fn accepts_only_the_picture_types_the_app_shows() {
        for named in [
            "image/png",
            "IMAGE/PNG",
            "image/jpeg",
            "image/gif",
            "image/webp",
            "image/png; charset=binary",
        ] {
            assert!(check_image_type(Some(named)).is_ok(), "{named}");
        }
        for refused in [
            None,
            Some("text/html"),
            Some("application/octet-stream"),
            Some("image/svg+xml"),
            Some("image/avif"),
            Some("image/bmp"),
            Some("image/x-icon"),
            Some(""),
        ] {
            assert_eq!(
                check_image_type(refused),
                Err(ResponseRefusal::NotAnImage),
                "{refused:?}"
            );
        }
    }
}
