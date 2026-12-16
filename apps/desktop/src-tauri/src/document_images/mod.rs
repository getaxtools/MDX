use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use percent_encoding::percent_decode_str;
use tauri::http::{Request, Response, StatusCode, header};

use crate::documents::{
    DocumentAccessList, is_reserved_device_name, locate_document, names_a_notes_app_folder,
    passes_through_a_notes_app_folder,
};

mod web_image;

pub use web_image::{WebImageAccess, serve_web_image, web_key_of};

pub const IMAGE_PROTOCOL: &str = "mdx-image";
/// The largest picture the preview shows; pictures added to a document keep to it too.
pub const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024;
const IMAGE_CONTENT_TYPES: [(&str, &str); 9] = [
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("avif", "image/avif"),
    ("bmp", "image/bmp"),
    ("ico", "image/x-icon"),
    ("svg", "image/svg+xml"),
];

/// What a picture request names: the document that refers to it and the reference itself.
pub struct ImageRequest {
    pub document: String,
    pub source: String,
}

/// The answer to a request the protocol cannot read at all.
pub fn refused_picture() -> Response<Vec<u8>> {
    empty_response(StatusCode::BAD_REQUEST)
}

/// Reads a picture request; a request that names neither a document nor a source is not one.
pub fn image_request_in(request: &Request<Vec<u8>>) -> Option<ImageRequest> {
    let (document, source) = image_request_of(request.uri().query().unwrap_or_default())?;
    Some(ImageRequest { document, source })
}

/// Serves an image referenced by an open document on this machine, such as
/// `![](images/diagram.png)`. A web document's pictures go through `serve_web_image` instead.
pub fn serve_image(picture: &ImageRequest, access: &Arc<DocumentAccessList>) -> Response<Vec<u8>> {
    let (document, source) = (&picture.document, &picture.source);
    if access.check_before_io(Path::new(&document)).is_err() {
        return empty_response(StatusCode::FORBIDDEN);
    }
    let Ok(location) = locate_document(Path::new(&document)) else {
        return empty_response(StatusCode::NOT_FOUND);
    };
    if !access.is_allowed(&location) {
        return empty_response(StatusCode::FORBIDDEN);
    }
    let Some(image_path) = image_path_for(&location.path(), source) else {
        return empty_response(StatusCode::BAD_REQUEST);
    };
    match image_outside_notes_app_folders(&image_path) {
        Ok(resolved) => read_image(&resolved),
        Err(status) => empty_response(status),
    }
}

/// The image as the system resolves it, unless it lies in a notes location's app folder (trash and
/// protected section). Refused before it is read, so the answer never tells whether it exists.
fn image_outside_notes_app_folders(image_path: &Path) -> Result<PathBuf, StatusCode> {
    if names_a_notes_app_folder(image_path) || passes_through_a_notes_app_folder(image_path) {
        return Err(StatusCode::FORBIDDEN);
    }
    let resolved = dunce::canonicalize(image_path).map_err(|_| StatusCode::NOT_FOUND)?;
    if names_a_notes_app_folder(&resolved) {
        Err(StatusCode::FORBIDDEN)
    } else {
        Ok(resolved)
    }
}

fn image_request_of(query: &str) -> Option<(String, String)> {
    let mut document = None;
    let mut source = None;
    for (name, value) in form_urlencoded::parse(query.as_bytes()) {
        match name.as_ref() {
            "document" => document = Some(value.into_owned()),
            "source" => source = Some(value.into_owned()),
            _ => {}
        }
    }
    Some((document?, source?))
}

/// Resolves a relative image reference against the document's folder; only image files qualify.
fn image_path_for(document: &Path, source: &str) -> Option<PathBuf> {
    let without_suffix = source.split(['?', '#']).next().unwrap_or_default();
    let decoded = percent_decode_str(without_suffix).decode_utf8().ok()?;
    if !is_relative_reference(&decoded) {
        return None;
    }
    let image_path = document.parent()?.join(decoded.as_ref());
    content_type_of(&image_path).map(|_| image_path)
}

fn is_relative_reference(reference: &str) -> bool {
    let relative = Path::new(reference);
    !reference.is_empty()
        && !reference.contains(['\0', ':'])
        && !relative.is_absolute()
        && !relative.has_root()
        && !relative.components().any(|component| match component {
            Component::Prefix(_) => true,
            Component::Normal(name) => name.to_str().is_some_and(is_reserved_device_name),
            _ => false,
        })
}

fn content_type_of(path: &Path) -> Option<&'static str> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    IMAGE_CONTENT_TYPES
        .iter()
        .find(|(known, _)| *known == extension)
        .map(|(_, content_type)| *content_type)
}

fn read_image(resolved: &Path) -> Response<Vec<u8>> {
    let Some(content_type) = content_type_of(resolved) else {
        return empty_response(StatusCode::FORBIDDEN);
    };
    let is_small_enough = fs::metadata(resolved).is_ok_and(|metadata| {
        u64::try_from(MAX_IMAGE_BYTES).is_ok_and(|largest| metadata.len() <= largest)
    });
    let bytes = if is_small_enough {
        fs::read(resolved).ok()
    } else {
        None
    };
    let Some(bytes) = bytes else {
        return empty_response(StatusCode::NOT_FOUND);
    };
    Response::builder()
        .header(header::CONTENT_TYPE, content_type)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(
            header::CONTENT_SECURITY_POLICY,
            "default-src 'none'; style-src 'unsafe-inline'",
        )
        .body(bytes)
        .unwrap_or_else(|_| empty_response(StatusCode::INTERNAL_SERVER_ERROR))
}

fn empty_response(status: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = status;
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};

    const PNG_BYTES: [u8; 4] = [137, 80, 78, 71];

    /// Goes through the protocol's own reading of the query, so the tests cover that too.
    fn request_for(document: &Path, source: &str) -> ImageRequest {
        let query = form_urlencoded::Serializer::new(String::new())
            .append_pair("document", &document.to_string_lossy())
            .append_pair("source", source)
            .finish();
        let request = Request::builder()
            .uri(format!("http://mdx-image.localhost/?{query}"))
            .body(Vec::new())
            .unwrap();
        image_request_in(&request).expect("a document and a source")
    }

    fn folder_with_document() -> (tempfile::TempDir, PathBuf, Arc<DocumentAccessList>) {
        let folder = tempfile::tempdir().unwrap();
        let document = folder.path().join("guide.md");
        fs::write(&document, "![](images/diagram.png)").unwrap();
        fs::create_dir(folder.path().join("images")).unwrap();
        fs::write(folder.path().join("images").join("diagram.png"), PNG_BYTES).unwrap();
        fs::write(folder.path().join("secret.txt"), "secret").unwrap();
        let access = Arc::new(DocumentAccessList::default());
        access.grant_folder(folder.path()).unwrap();
        (folder, document, access)
    }

    #[cfg(windows)]
    #[test]
    fn refuses_a_document_on_a_share_nobody_granted_without_asking_for_it() {
        let (_folder, _document, access) = folder_with_document();

        let response = serve_image(
            &request_for(
                Path::new(r"\\mdx-unreachable.invalid\share\guide.md"),
                "a.png",
            ),
            &access,
        );

        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }

    #[test]
    fn serves_an_image_next_to_an_open_document() {
        let (_folder, document, access) = folder_with_document();

        let response = serve_image(&request_for(&document, "images/diagram.png?v=2"), &access);

        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CONTENT_TYPE], "image/png");
        assert_eq!(
            response.headers()[header::X_CONTENT_TYPE_OPTIONS],
            "nosniff"
        );
        assert_eq!(response.body(), &PNG_BYTES.to_vec());
    }

    #[test]
    fn refuses_files_that_are_not_images() {
        let (_folder, document, access) = folder_with_document();

        let response = serve_image(&request_for(&document, "secret.txt"), &access);

        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

    #[test]
    fn refuses_images_for_documents_the_user_has_not_opened() {
        let (_folder, document, _access) = folder_with_document();

        let response = serve_image(
            &request_for(&document, "images/diagram.png"),
            &Arc::new(DocumentAccessList::default()),
        );

        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }

    #[test]
    fn reports_a_missing_image_as_not_found() {
        let (_folder, document, access) = folder_with_document();

        let response = serve_image(&request_for(&document, "images/missing.png"), &access);

        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    const DELETED_PICTURE: &str = ".mdx-notes/trash/entry-1/deleted.png";

    fn write_image(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, PNG_BYTES).unwrap();
    }

    /// A granted notes location whose trash holds a deleted picture.
    fn notes_location_with_a_deleted_picture()
    -> (tempfile::TempDir, PathBuf, Arc<DocumentAccessList>) {
        let root = tempfile::tempdir().unwrap();
        let document = root.path().join("Plan.md");
        fs::write(&document, "#").unwrap();
        write_image(&root.path().join(DELETED_PICTURE));
        let access = Arc::new(DocumentAccessList::default());
        access.grant_folder(root.path()).unwrap();
        (root, document, access)
    }

    #[test]
    fn refuses_an_image_inside_a_notes_app_folder_of_a_granted_location() {
        let (_root, document, access) = notes_location_with_a_deleted_picture();

        for source in [
            DELETED_PICTURE,
            "%2emdx-notes%2ftrash/entry-1/deleted.png",
            "./.MDX-Notes/trash/entry-1/deleted.png",
            "images/../.mdx-notes/trash/entry-1/deleted.png",
        ] {
            let response = serve_image(&request_for(&document, source), &access);

            assert_eq!(response.status(), StatusCode::FORBIDDEN, "{source}");
            assert!(response.body().is_empty(), "{source}");
        }
    }

    #[test]
    fn refuses_a_missing_image_in_a_notes_app_folder_as_it_refuses_a_present_one() {
        let (_root, document, access) = notes_location_with_a_deleted_picture();

        let response = serve_image(
            &request_for(&document, ".mdx-notes/trash/entry-1/missing.png"),
            &access,
        );

        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }

    #[cfg(windows)]
    #[test]
    fn refuses_an_image_in_a_notes_app_folder_under_a_spelling_windows_trims() {
        let (_root, document, access) = notes_location_with_a_deleted_picture();

        for source in [
            ".mdx-notes./trash/entry-1/deleted.png",
            ".mdx-notes%20/trash/entry-1/deleted.png",
            ".mdx-notes./trash/entry-1/missing.png",
            ".mdx-notes%20/missing.png",
        ] {
            let response = serve_image(&request_for(&document, source), &access);

            assert_eq!(response.status(), StatusCode::FORBIDDEN, "{source}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn refuses_an_image_reached_through_a_junction_into_a_notes_app_folder() {
        let (root, document, access) = notes_location_with_a_deleted_picture();
        crate::spec_projects::test_support::link_folder(
            &root.path().join("Linked trash"),
            &root.path().join(".mdx-notes").join("trash"),
        );

        for source in [
            "Linked trash/entry-1/deleted.png",
            "Linked trash/entry-1/missing.png",
        ] {
            let response = serve_image(&request_for(&document, source), &access);

            assert_eq!(response.status(), StatusCode::FORBIDDEN, "{source}");
            assert!(response.body().is_empty(), "{source}");
        }
    }

    #[cfg(windows)]
    fn has_the_short_name_of_the_app_folder(folder: &Path) -> bool {
        let has_it = fs::symlink_metadata(folder.join("MDX-NO~1")).is_ok();
        if !has_it {
            eprintln!("skipped: this volume makes no short names");
        }
        has_it
    }

    #[cfg(windows)]
    #[test]
    fn refuses_an_image_in_a_notes_app_folder_reached_by_its_short_name() {
        let (root, document, access) = notes_location_with_a_deleted_picture();
        if !has_the_short_name_of_the_app_folder(root.path()) {
            return;
        }

        for source in [
            "MDX-NO~1/trash/entry-1/deleted.png",
            "MDX-NO~1/trash/entry-1/missing.png",
        ] {
            let response = serve_image(&request_for(&document, source), &access);

            assert_eq!(response.status(), StatusCode::FORBIDDEN, "{source}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn refuses_an_image_in_a_notes_app_folder_that_is_itself_a_link() {
        let root = tempfile::tempdir().unwrap();
        let document = root.path().join("Plan.md");
        fs::write(&document, "#").unwrap();
        let store = tempfile::tempdir().unwrap();
        write_image(&store.path().join("trash").join("old.png"));
        crate::spec_projects::test_support::link_folder(
            &root.path().join(".mdx-notes"),
            store.path(),
        );
        if !has_the_short_name_of_the_app_folder(root.path()) {
            return;
        }
        crate::spec_projects::test_support::link_folder(
            &root.path().join("shortcut"),
            &root.path().join("MDX-NO~1"),
        );
        let access = Arc::new(DocumentAccessList::default());
        access.grant_folder(root.path()).unwrap();

        for source in [
            ".mdx-notes/trash/old.png",
            "MDX-NO~1/trash/old.png",
            "MDX-NO~1/trash/missing.png",
            "shortcut/trash/old.png",
            "shortcut/trash/missing.png",
        ] {
            let response = serve_image(&request_for(&document, source), &access);

            assert_eq!(response.status(), StatusCode::FORBIDDEN, "{source}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn refuses_an_image_reached_through_a_symbolic_link_into_a_notes_app_folder() {
        let (root, document, access) = notes_location_with_a_deleted_picture();
        std::os::unix::fs::symlink(
            root.path().join(DELETED_PICTURE),
            root.path().join("linked.png"),
        )
        .unwrap();

        let response = serve_image(&request_for(&document, "linked.png"), &access);

        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }

    #[test]
    fn serves_an_image_in_a_folder_that_only_contains_the_app_folder_name() {
        let (root, document, access) = notes_location_with_a_deleted_picture();
        write_image(&root.path().join(".mdx-notes-old").join("kept.png"));

        let response = serve_image(&request_for(&document, ".mdx-notes-old/kept.png"), &access);

        assert_eq!(response.status(), StatusCode::OK);
    }

    #[test]
    fn serves_an_image_above_the_folder_of_the_opened_document() {
        let root = tempfile::tempdir().unwrap();
        let document = root.path().join("docs").join("guide.md");
        fs::create_dir_all(document.parent().unwrap()).unwrap();
        fs::write(&document, "![](../images/logo.png)").unwrap();
        write_image(&root.path().join("images").join("logo.png"));
        let access = Arc::new(DocumentAccessList::default());
        access.grant_folder(&root.path().join("docs")).unwrap();

        let response = serve_image(&request_for(&document, "../images/logo.png"), &access);

        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.body(), &PNG_BYTES.to_vec());
    }

    #[cfg(windows)]
    #[test]
    fn rejects_absolute_sources_and_malformed_requests() {
        let document = Path::new(r"C:\Docs\guide.md");

        assert_eq!(image_path_for(document, r"C:\Windows\image.png"), None);
        assert_eq!(image_path_for(document, "/etc/image.png"), None);
        assert_eq!(image_path_for(document, ""), None);
        assert_eq!(image_request_of("document=a.md"), None);
    }

    #[test]
    fn serves_a_picture_whose_name_is_percent_encoded_in_the_link() {
        let (folder, document, access) = folder_with_document();
        fs::write(
            folder.path().join("images").join("team photo [1].png"),
            PNG_BYTES,
        )
        .unwrap();

        let response = serve_image(
            &request_for(&document, "images/team%20photo%20%5B1%5D.png"),
            &access,
        );

        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.body(), &PNG_BYTES.to_vec());
    }

    #[test]
    fn serves_a_picture_whose_name_has_an_encoded_hash_despite_a_query() {
        let (folder, document, access) = folder_with_document();
        fs::write(folder.path().join("a#1.png"), PNG_BYTES).unwrap();

        let response = serve_image(&request_for(&document, "a%231.png?v=2"), &access);

        assert_eq!(response.status(), StatusCode::OK);
    }

    #[test]
    fn decodes_the_link_only_once() {
        let (folder, document, access) = folder_with_document();
        fs::write(folder.path().join("a%20b.png"), PNG_BYTES).unwrap();

        let response = serve_image(&request_for(&document, "a%2520b.png"), &access);

        assert_eq!(response.status(), StatusCode::OK);
    }

    #[cfg(windows)]
    #[test]
    fn refuses_encoded_drive_unc_device_and_rooted_paths() {
        let document = Path::new(r"C:\Docs\guide.md");

        assert_eq!(image_path_for(document, "C%3Ax.png"), None);
        assert_eq!(
            image_path_for(document, "%5C%5Cserver%5Cshare%5Cx.png"),
            None
        );
        assert_eq!(image_path_for(document, "%5C%5C%3F%5CC%3A%5Cx.png"), None);
        assert_eq!(image_path_for(document, "%2Fetc%2Fimage.png"), None);
    }

    #[test]
    fn refuses_alternate_data_streams_null_characters_and_invalid_text() {
        let document = Path::new("docs").join("guide.md");

        assert_eq!(image_path_for(&document, "x.png%3Ahidden.png"), None);
        assert_eq!(image_path_for(&document, "x%00.png"), None);
        assert_eq!(image_path_for(&document, "%FF.png"), None);
    }

    #[test]
    fn refuses_a_picture_named_after_a_windows_device() {
        let document = Path::new("docs").join("guide.md");

        for source in [
            "CON.png",
            "com1.png",
            "images/LPT1.jpg",
            "nul%20.png",
            "AUX.tar.png",
            "PRN/diagram.png",
            "COM%C2%B9.png",
            "LPT%C2%B2.jpg",
            "%43ON.png",
            "CON..png",
            "COM1%20.png",
        ] {
            assert_eq!(image_path_for(&document, source), None, "{source:?}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn refuses_a_device_name_after_a_backslash() {
        let document = Path::new(r"C:\Docs\guide.md");

        assert_eq!(image_path_for(document, r"images\LPT1.jpg"), None);
        assert_eq!(image_path_for(document, "images%5CCOM2.png"), None);
    }

    #[test]
    fn serves_a_picture_whose_name_only_starts_like_a_device() {
        let document = Path::new("docs").join("guide.md");

        for source in ["console.png", "com10.png", "images/nullable.png"] {
            assert!(image_path_for(&document, source).is_some(), "{source:?}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn encoding_a_reference_never_changes_where_it_resolves() {
        let document = Path::new(r"C:\Docs\guide\intro.md");
        let references = [
            "images/diagram.png",
            "../images/logo.svg",
            "team photo [1].png",
            r"C:\Windows\image.png",
            "C:image.png",
            r"\\server\share\image.png",
            r"\\?\C:\image.png",
            "/etc/image.png",
            "image.png:hidden.png",
            "image\0.png",
            "notes.txt",
        ];

        for reference in references {
            let encoded = utf8_percent_encode(reference, NON_ALPHANUMERIC).to_string();

            assert_eq!(
                image_path_for(document, &encoded),
                image_path_for(document, reference),
                "{reference}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn resolves_an_encoded_parent_folder_like_a_plain_one() {
        let image = image_path_for(
            Path::new(r"C:\Docs\guide\intro.md"),
            "%2e%2e%2fimages/logo.svg",
        );

        assert_eq!(
            image,
            Some(PathBuf::from(r"C:\Docs\guide\../images/logo.svg"))
        );
    }

    #[cfg(windows)]
    #[test]
    fn resolves_images_in_parent_folders_relative_to_the_document() {
        let image = image_path_for(Path::new(r"C:\Docs\guide\intro.md"), "../images/logo.svg");

        assert_eq!(
            image,
            Some(PathBuf::from(r"C:\Docs\guide\../images/logo.svg"))
        );
    }
}
