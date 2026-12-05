use std::fs;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::Arc;

use percent_encoding::percent_decode_str;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use serde::Serialize;

use crate::documents::{
    DocumentAccessList, DocumentError, DocumentLocation, canonical_key_of, is_markdown_path,
    locate_document, names_a_notes_app_folder,
};

const MAX_LINK_CHARACTERS: usize = 4_096;
const EXTERNAL_SCHEMES: [&str; 3] = ["http://", "https://", "mailto:"];
const MAX_LINK_HOPS: usize = 32;
/// The longest path Windows takes, shared by every hop so a link that keeps growing ends early.
const MAX_FOLLOWED_PATH_LENGTH: usize = 32_767;

/// Resolves a link such as `../guide/intro.md` in an open document to the linked document's path and
/// grants its folder. With `expected_target`, the link must still lead to that document, the one the user
/// was asked about.
#[tauri::command]
pub async fn resolve_document_link(
    document: String,
    href: String,
    expected_target: Option<String>,
    access: State<'_, Arc<DocumentAccessList>>,
) -> Result<String, DocumentError> {
    if href.chars().count() > MAX_LINK_CHARACTERS {
        return Err(DocumentError::InvalidRequest);
    }
    let access = Arc::clone(&access);
    tauri::async_runtime::spawn_blocking(move || {
        linked_document(&document, &href, expected_target.as_deref(), &access)
    })
    .await
    .map_err(|_| DocumentError::Unreadable)?
}

/// Where a link of an open document really leads, and whether the app may read it already.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectedLink {
    pub path: String,
    pub is_granted: bool,
}

/// Resolves a link the way `resolve_document_link` does, through any links on the way, but grants nothing,
/// so the window can ask before a document outside the granted folders is opened.
#[tauri::command]
pub async fn inspect_document_link(
    document: String,
    href: String,
    access: State<'_, Arc<DocumentAccessList>>,
) -> Result<InspectedLink, DocumentError> {
    if href.chars().count() > MAX_LINK_CHARACTERS {
        return Err(DocumentError::InvalidRequest);
    }
    let access = Arc::clone(&access);
    tauri::async_runtime::spawn_blocking(move || inspected_link(&document, &href, &access))
        .await
        .map_err(|_| DocumentError::Unreadable)?
}

/// Opens a web or mail link in the user's default browser or mail program.
#[tauri::command]
pub fn open_external_link(url: String, app: AppHandle) -> Result<(), DocumentError> {
    if !is_external_link(&url) {
        return Err(DocumentError::InvalidRequest);
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| DocumentError::InvalidRequest)
}

fn linked_location(
    document: &str,
    href: &str,
    access: &DocumentAccessList,
) -> Result<DocumentLocation, DocumentError> {
    let source = locate_document(Path::new(document))?;
    if !access.is_allowed(&source) {
        return Err(DocumentError::AccessDenied);
    }
    let target = linked_path(&source.path(), href).ok_or(DocumentError::InvalidRequest)?;
    if !is_markdown_path(&target) {
        return Err(DocumentError::NotMarkdown);
    }
    // Refused before the disk is asked, so the answer never tells whether such a file exists.
    if names_a_notes_app_folder(&target) {
        return Err(DocumentError::AccessDenied);
    }
    if passes_through_a_notes_app_folder(&target) {
        return Err(DocumentError::AccessDenied);
    }
    let location = locate_document(&target)?;
    if names_a_notes_app_folder(&location.path()) {
        return Err(DocumentError::AccessDenied);
    }
    if !is_markdown_path(&location.path()) {
        return Err(DocumentError::NotMarkdown);
    }
    Ok(location)
}

/// Whether the path, or a place a file or folder link on its way points to, passes through a notes
/// location's app folder. Links are followed one hop at a time: Windows resolves a link to a link in
/// one step, so a hop through the app folder never shows in the resolved path. What cannot be followed
/// safely counts as passing through: an unreadable link, a stream name, a hop from one network place to
/// another, or too many or too long hops.
fn passes_through_a_notes_app_folder(path: &Path) -> bool {
    let mut walked = path.to_path_buf();
    let mut followed_length = 0;
    for _ in 0..=MAX_LINK_HOPS {
        followed_length += walked.as_os_str().len();
        if followed_length > MAX_FOLLOWED_PATH_LENGTH {
            return true;
        }
        let Ok(absolute) = std::path::absolute(dunce::simplified(&walked)) else {
            return true;
        };
        if names_a_stream(&absolute)
            || names_a_notes_app_folder(&absolute)
            || lies_in_a_notes_app_folder_on_disk(&absolute)
        {
            return true;
        }
        let Some((link, rest)) = first_link_on_the_way(&absolute) else {
            return false;
        };
        let Ok(link_target) = fs::read_link(&link) else {
            return true;
        };
        if is_hop_between_network_places(&link, &link_target) {
            return true;
        }
        walked = link.parent().unwrap_or(&link).join(link_target);
        walked.extend(rest.components());
    }
    true
}

/// A stream name on a link opens the link itself, which would hide it from the walk.
fn names_a_stream(path: &Path) -> bool {
    path.components()
        .any(|part| matches!(part, Component::Normal(name) if name.to_string_lossy().contains(':')))
}

/// Windows does not follow a link on a share to another network place unless told to, so neither
/// does the walk, which would otherwise contact that place itself.
fn is_hop_between_network_places(link: &Path, target: &Path) -> bool {
    is_network_path(link) && is_network_path(target)
}

fn is_network_path(path: &Path) -> bool {
    matches!(
        path.components().next(),
        Some(Component::Prefix(prefix))
            if matches!(prefix.kind(), Prefix::UNC(..) | Prefix::VerbatimUNC(..) | Prefix::DeviceNS(_))
    )
}

/// Whether any folder of the path that exists is, once resolved on disk, inside a notes location's
/// app folder, so a missing file or a file or folder link there is refused like any other file.
/// Folders are read from the root down and no further than the first one that cannot be resolved.
fn lies_in_a_notes_app_folder_on_disk(path: &Path) -> bool {
    let folders: Vec<&Path> = path.ancestors().skip(1).collect();
    folders
        .into_iter()
        .rev()
        .map_while(|folder| dunce::canonicalize(folder).ok())
        .any(|folder| names_a_notes_app_folder(&folder))
}

/// The first file or folder link on the path, with the part of the path after it.
fn first_link_on_the_way(path: &Path) -> Option<(PathBuf, PathBuf)> {
    let mut walked = PathBuf::new();
    let mut parts = path.components();
    while let Some(part) = parts.next() {
        walked.push(part);
        if !matches!(part, Component::Normal(_)) {
            continue;
        }
        match fs::symlink_metadata(&walked) {
            Ok(metadata) if metadata.file_type().is_symlink() => {
                return Some((walked, parts.as_path().to_path_buf()));
            }
            Err(error) if error.kind() == ErrorKind::NotFound => return None,
            _ => {}
        }
    }
    None
}

fn inspected_link(
    document: &str,
    href: &str,
    access: &DocumentAccessList,
) -> Result<InspectedLink, DocumentError> {
    let location = linked_location(document, href, access)?;
    Ok(InspectedLink {
        is_granted: access.is_allowed(&location),
        path: location.display_path,
    })
}

fn linked_document(
    document: &str,
    href: &str,
    expected_target: Option<&str>,
    access: &DocumentAccessList,
) -> Result<String, DocumentError> {
    let location = linked_location(document, href, access)?;
    let is_other_target = expected_target
        .is_some_and(|expected| canonical_key_of(expected) != location.canonical_key);
    if is_other_target {
        return Err(DocumentError::InvalidRequest);
    }
    access.grant_linked_document(&location);
    Ok(location.display_path)
}

fn linked_path(document: &Path, href: &str) -> Option<PathBuf> {
    let without_suffix = href.split(['?', '#']).next().unwrap_or_default();
    let decoded = percent_decode_str(without_suffix).decode_utf8().ok()?;
    let relative = Path::new(decoded.as_ref());
    // A colon names a drive, which replaces the document's folder when joined, or a stream.
    if decoded.is_empty()
        || decoded.contains([':', '\0'])
        || relative.is_absolute()
        || relative.has_root()
    {
        return None;
    }
    Some(document.parent()?.join(relative))
}

/// Only addresses as the preview writes them, percent-encoded plain ASCII: Windows hands the address
/// to the browser or mail program on a command line, where spaces and quotes start new arguments.
fn is_external_link(url: &str) -> bool {
    url.chars().count() <= MAX_LINK_CHARACTERS
        && url.chars().all(is_safe_address_character)
        && EXTERNAL_SCHEMES.iter().any(|scheme| {
            url.get(..scheme.len())
                .is_some_and(|prefix| prefix.eq_ignore_ascii_case(scheme))
        })
}

fn is_safe_address_character(character: char) -> bool {
    character.is_ascii_graphic() && !matches!(character, '"' | '<' | '>' | '`' | '\\')
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn folder_with_documents() -> (tempfile::TempDir, String, DocumentAccessList) {
        let folder = tempfile::tempdir().unwrap();
        fs::create_dir(folder.path().join("guide")).unwrap();
        fs::write(
            folder.path().join("guide").join("intro.md"),
            "[Next](next%20steps.md)",
        )
        .unwrap();
        fs::write(folder.path().join("guide").join("next steps.md"), "# Next").unwrap();
        fs::write(folder.path().join("overview.md"), "# Overview").unwrap();
        fs::write(folder.path().join("notes.txt"), "plain").unwrap();
        let access = DocumentAccessList::default();
        access.grant_folder(&folder.path().join("guide")).unwrap();
        let intro = folder
            .path()
            .join("guide")
            .join("intro.md")
            .to_string_lossy()
            .into_owned();
        (folder, intro, access)
    }

    #[test]
    fn resolves_an_encoded_link_next_to_the_document() {
        let (_folder, intro, access) = folder_with_documents();

        let linked = linked_document(&intro, "next%20steps.md#install", None, &access).unwrap();

        assert!(linked.ends_with("next steps.md"));
    }

    #[test]
    fn opens_a_linked_document_in_a_parent_folder_and_grants_its_folder() {
        let (_folder, intro, access) = folder_with_documents();

        let linked = linked_document(&intro, "../overview.md", None, &access).unwrap();

        assert!(linked.ends_with("overview.md"));
        assert!(access.is_allowed(&locate_document(Path::new(&linked)).unwrap()));
    }

    #[test]
    fn refuses_links_to_files_that_are_not_markdown() {
        let (_folder, intro, access) = folder_with_documents();

        assert_eq!(
            linked_document(&intro, "../notes.txt", None, &access),
            Err(DocumentError::NotMarkdown)
        );
    }

    #[test]
    fn refuses_links_from_documents_the_user_has_not_opened() {
        let (_folder, intro, _access) = folder_with_documents();

        assert_eq!(
            linked_document(
                &intro,
                "next%20steps.md",
                None,
                &DocumentAccessList::default()
            ),
            Err(DocumentError::AccessDenied)
        );
    }

    #[test]
    fn inspecting_a_link_through_a_folder_link_names_its_real_target_and_grants_nothing() {
        let (folder, intro, access) = folder_with_documents();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("plan.md"), "# Plan").unwrap();
        crate::spec_projects::test_support::link_folder(
            &folder.path().join("guide").join("shared"),
            outside.path(),
        );
        let outside_plan = locate_document(&outside.path().join("plan.md")).unwrap();

        let inspected = inspected_link(&intro, "shared/plan.md", &access).unwrap();

        assert_eq!(
            inspected,
            InspectedLink {
                path: outside_plan.display_path.clone(),
                is_granted: false
            }
        );
        assert!(!access.is_allowed(&outside_plan));
        assert!(
            inspected_link(&intro, "next%20steps.md", &access)
                .unwrap()
                .is_granted
        );
    }

    #[test]
    fn inspecting_an_encoded_climb_reports_the_folder_it_leaves_for() {
        let (folder, intro, access) = folder_with_documents();

        let inspected = inspected_link(&intro, "%2E%2E/overview.md", &access).unwrap();

        assert!(!inspected.is_granted);
        assert_eq!(
            inspected.path,
            locate_document(&folder.path().join("overview.md"))
                .unwrap()
                .display_path
        );
    }

    #[test]
    fn refuses_rooted_shared_and_file_links() {
        let (_folder, intro, access) = folder_with_documents();

        for href in [
            "//server/share/plan.md",
            "\\\\server\\share\\plan.md",
            "/plan.md",
            "C:/plan.md",
        ] {
            assert_eq!(
                inspected_link(&intro, href, &access),
                Err(DocumentError::InvalidRequest),
                "{href}"
            );
        }
        assert!(inspected_link(&intro, "file:///C:/plan.md", &access).is_err());
    }

    #[test]
    fn opens_an_asked_about_link_only_while_it_leads_to_the_same_document() {
        let (folder, intro, access) = folder_with_documents();
        let overview = locate_document(&folder.path().join("overview.md")).unwrap();
        let next = locate_document(&folder.path().join("guide").join("next steps.md")).unwrap();

        assert_eq!(
            linked_document(&intro, "../overview.md", Some(&next.display_path), &access),
            Err(DocumentError::InvalidRequest)
        );
        assert!(!access.is_allowed(&overview));
        let opened = linked_document(
            &intro,
            "../overview.md",
            Some(&overview.display_path),
            &access,
        );
        assert_eq!(opened, Ok(overview.display_path.clone()));
        assert!(access.is_allowed(&overview));
    }

    #[test]
    fn refuses_a_link_into_the_notes_app_folder() {
        let (folder, intro, access) = folder_with_documents();
        let trash = folder.path().join(".mdx-notes").join("trash");
        fs::create_dir_all(&trash).unwrap();
        fs::write(trash.join("old.md"), "# Old").unwrap();

        for href in [
            "../.mdx-notes/trash/old.md",
            "../.MDX-Notes/trash/old.md",
            "../.mdx-notes/trash/missing.md",
        ] {
            assert_eq!(
                inspected_link(&intro, href, &access),
                Err(DocumentError::AccessDenied),
                "{href}"
            );
            assert_eq!(
                linked_document(&intro, href, None, &access),
                Err(DocumentError::AccessDenied),
                "{href}"
            );
        }
    }

    #[test]
    fn refuses_a_link_into_a_notes_app_folder_that_does_not_exist() {
        let (_folder, intro, access) = folder_with_documents();

        assert_eq!(
            inspected_link(&intro, "../.mdx-notes/trash/missing.md", &access),
            Err(DocumentError::AccessDenied)
        );
        assert_eq!(
            linked_document(&intro, "../.mdx-notes/trash/missing.md", None, &access),
            Err(DocumentError::AccessDenied)
        );
    }

    #[test]
    fn refuses_a_link_through_a_folder_link_into_the_notes_app_folder() {
        let (folder, intro, access) = folder_with_documents();
        let trash = folder.path().join(".mdx-notes").join("trash");
        fs::create_dir_all(&trash).unwrap();
        fs::write(trash.join("old.md"), "# Old").unwrap();
        crate::spec_projects::test_support::link_folder(
            &folder.path().join("guide").join("shared"),
            &folder.path().join(".mdx-notes"),
        );

        for href in [
            "shared/trash/old.md",
            "shared/trash/missing.md",
            "shared/missing-folder/missing.md",
        ] {
            assert_eq!(
                inspected_link(&intro, href, &access),
                Err(DocumentError::AccessDenied),
                "{href}"
            );
        }
    }

    #[test]
    fn a_missing_link_target_outside_the_notes_app_folder_is_not_found() {
        let (_folder, intro, access) = folder_with_documents();

        for href in ["../missing.md", "../missing-folder/missing.md"] {
            assert_eq!(
                inspected_link(&intro, href, &access),
                Err(DocumentError::NotFound),
                "{href}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn refuses_a_link_into_the_notes_app_folder_under_another_windows_spelling() {
        let (folder, intro, access) = folder_with_documents();
        let trash = folder.path().join(".mdx-notes").join("trash");
        fs::create_dir_all(&trash).unwrap();
        fs::write(trash.join("old.md"), "# Old").unwrap();

        for href in [
            "../.mdx-notes./trash/old.md",
            "../.mdx-notes./trash/missing.md",
            "../.mdx-notes./missing-folder/missing.md",
        ] {
            assert_eq!(
                inspected_link(&intro, href, &access),
                Err(DocumentError::AccessDenied),
                "{href}"
            );
            assert_eq!(
                linked_document(&intro, href, None, &access),
                Err(DocumentError::AccessDenied),
                "{href}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn refuses_a_link_to_a_file_link_inside_the_notes_app_folder() {
        let (folder, intro, access) = folder_with_documents();
        let trash = folder.path().join(".mdx-notes").join("trash");
        fs::create_dir_all(&trash).unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("kept.md"), "# Kept").unwrap();
        // Windows makes file links only with developer mode or administrator rights.
        if std::os::windows::fs::symlink_file(outside.path().join("kept.md"), trash.join("kept.md"))
            .is_err()
        {
            eprintln!("skipped: this account cannot make file links");
            return;
        }
        std::os::windows::fs::symlink_file(
            trash.join("kept.md"),
            folder.path().join("guide").join("to-trash.md"),
        )
        .unwrap();

        for href in ["../.mdx-notes./trash/kept.md", "to-trash.md"] {
            assert_eq!(
                inspected_link(&intro, href, &access),
                Err(DocumentError::AccessDenied),
                "{href}"
            );
            assert_eq!(
                linked_document(&intro, href, None, &access),
                Err(DocumentError::AccessDenied),
                "{href}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn refuses_a_link_through_a_folder_link_inside_the_notes_app_folder() {
        let (folder, intro, access) = folder_with_documents();
        let trash = folder.path().join(".mdx-notes").join("trash");
        fs::create_dir_all(&trash).unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("kept.md"), "# Kept").unwrap();
        crate::spec_projects::test_support::link_folder(&trash.join("linked"), outside.path());
        crate::spec_projects::test_support::link_folder(
            &folder.path().join("guide").join("shared"),
            &folder.path().join(".mdx-notes"),
        );

        for href in [
            "../.mdx-notes./trash/linked/kept.md",
            "../.mdx-notes./trash/linked/missing.md",
            "shared/trash/linked/kept.md",
        ] {
            assert_eq!(
                inspected_link(&intro, href, &access),
                Err(DocumentError::AccessDenied),
                "{href}"
            );
            assert_eq!(
                linked_document(&intro, href, None, &access),
                Err(DocumentError::AccessDenied),
                "{href}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn refuses_a_link_to_a_folder_link_inside_the_notes_app_folder() {
        let (folder, intro, access) = folder_with_documents();
        let trash = folder.path().join(".mdx-notes").join("trash");
        fs::create_dir_all(&trash).unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("kept.md"), "# Kept").unwrap();
        crate::spec_projects::test_support::link_folder(&trash.join("linked"), outside.path());
        crate::spec_projects::test_support::link_folder(
            &folder.path().join("guide").join("to-trash"),
            &trash.join("linked"),
        );

        for href in ["to-trash/kept.md", "to-trash/missing.md"] {
            assert_eq!(
                inspected_link(&intro, href, &access),
                Err(DocumentError::AccessDenied),
                "{href}"
            );
            assert_eq!(
                linked_document(&intro, href, None, &access),
                Err(DocumentError::AccessDenied),
                "{href}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_link_to_a_place_in_the_notes_app_folder_is_refused_before_and_after_it_exists() {
        let (folder, intro, access) = folder_with_documents();
        let trash = folder.path().join(".mdx-notes").join("trash");
        fs::create_dir_all(&trash).unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("kept.md"), "# Kept").unwrap();
        crate::spec_projects::test_support::link_folder(
            &folder.path().join("guide").join("later"),
            &trash.join("later"),
        );

        let before = inspected_link(&intro, "later/kept.md", &access);
        crate::spec_projects::test_support::link_folder(&trash.join("later"), outside.path());
        let after = inspected_link(&intro, "later/kept.md", &access);

        assert_eq!(before, Err(DocumentError::AccessDenied));
        assert_eq!(after, Err(DocumentError::AccessDenied));
    }

    #[cfg(windows)]
    #[test]
    fn refuses_a_link_through_folder_links_that_go_round_in_a_loop() {
        let (folder, intro, access) = folder_with_documents();
        let first = folder.path().join("guide").join("first");
        let second = folder.path().join("second");
        crate::spec_projects::test_support::link_folder(&first, &second);
        crate::spec_projects::test_support::link_folder(&second, &first);

        assert_eq!(
            inspected_link(&intro, "first/kept.md", &access),
            Err(DocumentError::AccessDenied)
        );
    }

    #[cfg(windows)]
    #[test]
    fn refuses_a_folder_link_that_grows_every_time_it_is_followed() {
        let (folder, intro, access) = folder_with_documents();
        let grows = folder.path().join("guide").join("grows");
        let mut longer = grows.clone();
        longer.extend(std::iter::repeat_n("a", 1_000));
        crate::spec_projects::test_support::link_folder(&grows, &longer);

        assert_eq!(
            inspected_link(&intro, "grows/kept.md", &access),
            Err(DocumentError::AccessDenied)
        );
    }

    #[test]
    fn refuses_a_link_that_names_a_stream_or_holds_a_nul() {
        let (_folder, intro, access) = folder_with_documents();

        for href in [
            "next%20steps.md:x.md",
            "next%20steps.md%3Ax.md",
            "../.mdx-notes::$INDEX_ALLOCATION/trash/old.md",
            "missing-folder:x/missing.md",
            "next%00steps.md",
        ] {
            assert_eq!(
                inspected_link(&intro, href, &access),
                Err(DocumentError::InvalidRequest),
                "{href}"
            );
            assert_eq!(
                linked_document(&intro, href, None, &access),
                Err(DocumentError::InvalidRequest),
                "{href}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_stream_on_a_folder_link_answers_the_same_before_and_after_its_target_exists() {
        let (folder, intro, access) = folder_with_documents();
        let trash = folder.path().join(".mdx-notes").join("trash");
        crate::spec_projects::test_support::link_folder(
            &folder.path().join("guide").join("to-trash"),
            &trash,
        );

        let before = inspected_link(&intro, "to-trash:x.md", &access);
        fs::create_dir_all(&trash).unwrap();
        let after = inspected_link(&intro, "to-trash:x.md", &access);

        assert_eq!(before, Err(DocumentError::InvalidRequest));
        assert_eq!(after, Err(DocumentError::InvalidRequest));
    }

    #[cfg(windows)]
    #[test]
    fn refuses_a_file_link_that_hides_the_next_link_behind_a_stream() {
        let (folder, intro, access) = folder_with_documents();
        let trash = folder.path().join(".mdx-notes").join("trash");
        fs::create_dir_all(&trash).unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("kept.md"), "# Kept").unwrap();
        let guide = folder.path().join("guide");
        let links = [
            (outside.path().join("kept.md"), trash.join("kept.md")),
            (trash.join("kept.md"), guide.join("middle.md")),
            (guide.join("middle.md:x.md"), guide.join("streamed.md")),
        ];
        for (target, link) in links {
            // Windows makes file links only with developer mode or administrator rights.
            if std::os::windows::fs::symlink_file(target, link).is_err() {
                eprintln!("skipped: this account cannot make file links");
                return;
            }
        }

        for href in ["streamed.md", "middle.md"] {
            assert_eq!(
                inspected_link(&intro, href, &access),
                Err(DocumentError::AccessDenied),
                "{href}"
            );
        }
        assert_eq!(
            inspected_link(&intro, "middle.md%3Ax.md", &access),
            Err(DocumentError::InvalidRequest)
        );
    }

    #[cfg(windows)]
    #[test]
    fn follows_no_link_on_a_share_to_another_network_place() {
        let on_share = Path::new(r"\\?\UNC\server\docs\link.md");
        let on_disk = Path::new(r"C:\Docs\link.md");
        let network = Path::new(r"\\other\share\plan.md");

        assert!(is_hop_between_network_places(on_share, network));
        assert!(is_hop_between_network_places(
            on_share,
            Path::new(r"\\?\UNC\other\share\plan.md")
        ));
        assert!(!is_hop_between_network_places(
            on_share,
            Path::new(r"..\plan.md")
        ));
        assert!(!is_hop_between_network_places(on_disk, network));
        assert!(!is_hop_between_network_places(
            Path::new(r"\\?\Volume{0f1e}\link.md"),
            network
        ));
    }

    #[test]
    fn follows_a_link_through_folder_links_that_stay_outside_the_notes_app_folder() {
        let (folder, intro, access) = folder_with_documents();
        let outside = tempfile::tempdir().unwrap();
        fs::create_dir(outside.path().join("shared")).unwrap();
        fs::write(outside.path().join("shared").join("kept.md"), "# Kept").unwrap();
        crate::spec_projects::test_support::link_folder(
            &outside.path().join("hop"),
            &outside.path().join("shared"),
        );
        crate::spec_projects::test_support::link_folder(
            &folder.path().join("guide").join("elsewhere"),
            &outside.path().join("hop"),
        );

        let inspected = inspected_link(&intro, "elsewhere/kept.md", &access).unwrap();

        assert_eq!(
            Path::new(&inspected.path),
            dunce::canonicalize(outside.path().join("shared").join("kept.md")).unwrap()
        );
        assert!(!inspected.is_granted);
    }

    #[test]
    fn accepts_only_web_and_mail_links_as_external() {
        assert!(is_external_link("https://example.com/page"));
        assert!(is_external_link("MAILTO:someone@example.com"));
        assert!(!is_external_link("file:///C:/Windows/system.ini"));
        assert!(!is_external_link("javascript:alert(1)"));
        assert!(!is_external_link("ms-settings:privacy"));
    }

    #[test]
    fn refuses_external_links_with_spaces_quotes_or_control_characters() {
        assert!(!is_external_link(r#"https://a.com/" -new-window "C:/x"#));
        assert!(!is_external_link(r#"mailto:a@b.com?x=" /a "C:\secret.txt"#));
        assert!(!is_external_link("https://a.com/\tx"));
        assert!(!is_external_link("https://a.com/\u{202E}gpj.md"));
        assert!(!is_external_link("https://\u{430}pple.com/login"));
        assert!(!is_external_link("https://a.com/<script>"));
        assert!(is_external_link(
            "https://a.com/%22%20-new-window%20%22C:/x"
        ));
        assert!(is_external_link("https://xn--pple-43d.com/login"));
    }

    #[test]
    fn refuses_a_drive_relative_link() {
        let document = Path::new(r"C:\docs\guide.md");

        assert_eq!(linked_path(document, "C%3Anotes.md"), None);
        assert_eq!(linked_path(document, "D:notes.md"), None);
        assert_eq!(
            linked_path(document, "notes.md"),
            Some(PathBuf::from(r"C:\docs\notes.md"))
        );
    }
}
