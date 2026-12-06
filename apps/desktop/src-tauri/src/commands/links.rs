use std::fs;
use std::io::{self, ErrorKind};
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
use crate::notes_location::NOTES_APP_FOLDER;
use crate::platform::is_network_drive;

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
    access.check_before_io(Path::new(document))?;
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
/// safely counts as passing through: an unreadable link, a stream name, anything unexpected past a
/// folder that cannot be resolved, a hop from one network place to another, or too many or too long
/// hops. On a share or mapped drive it also refuses what cannot be told apart before it is resolved,
/// which could reach a third host ahead of the hop check: a folder whose attributes are denied, and
/// a reparse point that is no link (a DFS link, or a dedup or sync placeholder). Such a share folder
/// is refused rather than followed; on this computer none of that is refused, since resolving only
/// moves the path and the resolved path is checked afterwards.
fn passes_through_a_notes_app_folder(path: &Path) -> bool {
    passes_through_with(path, resolved_place, is_network_drive)
}

fn passes_through_with(
    path: &Path,
    resolve: impl Fn(&Path) -> io::Result<PathBuf>,
    is_network_drive: impl Fn(u8) -> bool,
) -> bool {
    let Some(walked_paths) = paths_walked_clear_of_the_app_folder(path, &resolve, is_network_drive)
    else {
        return true;
    };
    // Windows can read a link target more literally than the walk does, so it resolves every walked
    // path too, after the walk. Only hops that both read alike are sure to be checked before that.
    walked_paths
        .iter()
        .any(|walked| lies_in_a_notes_app_folder_once_resolved(walked, &resolve))
}

/// Every path the walk visited, or nothing when the walk refused one of them.
fn paths_walked_clear_of_the_app_folder(
    path: &Path,
    resolve: impl Fn(&Path) -> io::Result<PathBuf>,
    is_network_drive: impl Fn(u8) -> bool,
) -> Option<Vec<PathBuf>> {
    let mut walked = path.to_path_buf();
    let mut walked_paths = Vec::new();
    let mut followed_length = 0;
    for _ in 0..=MAX_LINK_HOPS {
        followed_length += walked.as_os_str().len();
        if followed_length > MAX_FOLLOWED_PATH_LENGTH {
            return None;
        }
        let Ok(absolute) = std::path::absolute(dunce::simplified(&walked)) else {
            return None;
        };
        if names_a_stream(&absolute)
            || names_a_notes_app_folder(&absolute)
            || has_an_opaque_step_on_a_network_place(&absolute, &is_network_drive)
            || lies_in_a_notes_app_folder_on_disk(&absolute, &resolve)
            || strays_past_an_unresolved_folder(&absolute, &resolve)
        {
            return None;
        }
        let next_link = first_link_on_the_way(&absolute);
        walked_paths.push(absolute);
        let Some((link, rest)) = next_link else {
            return Some(walked_paths);
        };
        let Ok(link_target) = fs::read_link(&link) else {
            return None;
        };
        if is_read_literally_by_windows(&link_target)
            || leads_where_the_app_folder_beside_it_leads(&link, &link_target)
            || is_hop_between_network_places(&link, &link_target, &is_network_drive)
        {
            return None;
        }
        walked = link.parent().unwrap_or(&link).join(link_target);
        walked.extend(rest.components());
    }
    None
}

/// Windows reads a link target as written, but the walk spells it the Win32 way, which drops a
/// trailing dot or space, so the two could name different places. Only Windows has such names.
fn is_read_literally_by_windows(target: &Path) -> bool {
    cfg!(windows)
        && target.components().any(|part| {
            matches!(part, Component::Normal(name)
                if name.to_string_lossy().ends_with(['.', ' ']))
        })
}

/// A link on a share that cannot be seen, or a reparse point that is no link the walk can read (a
/// DFS link, say), could lead to a third host as soon as it is resolved, before any hop is checked.
/// On this computer that only moves the path, which the resolved path is checked for afterwards.
fn has_an_opaque_step_on_a_network_place(
    path: &Path,
    is_network_drive: impl Fn(u8) -> bool,
) -> bool {
    if !is_network_path(path, is_network_drive) {
        return false;
    }
    let mut walked = PathBuf::new();
    for part in path.components() {
        walked.push(part);
        if !matches!(part, Component::Normal(_)) {
            continue;
        }
        let read = read_step(&walked);
        if matches!(read, Ok((true, _))) {
            return false;
        }
        if read
            .as_ref()
            .is_err_and(|error| error.kind() == ErrorKind::NotFound)
        {
            return false;
        }
        if is_opaque(read) {
            return true;
        }
    }
    false
}

/// Whether the step is a link, and its file attributes (always 0 away from Windows).
fn read_step(path: &Path) -> io::Result<(bool, u32)> {
    let metadata = fs::symlink_metadata(path)?;
    Ok((metadata.is_symlink(), attributes_of(&metadata)))
}

#[cfg(windows)]
fn attributes_of(metadata: &fs::Metadata) -> u32 {
    std::os::windows::fs::MetadataExt::file_attributes(metadata)
}

#[cfg(not(windows))]
fn attributes_of(_: &fs::Metadata) -> u32 {
    0
}

/// A step the walk cannot tell what it is: its attributes cannot be read, or it is a reparse point
/// that is not a link (links are followed hop by hop instead).
fn is_opaque(read: io::Result<(bool, u32)>) -> bool {
    const REPARSE_POINT: u32 = 0x400;
    match read {
        Err(error) => error.kind() != ErrorKind::NotFound,
        Ok((is_link, attributes)) => !is_link && attributes & REPARSE_POINT != 0,
    }
}

/// A stream name on a link opens the link itself, which would hide it from the walk. Only Windows
/// has streams; elsewhere a colon is an ordinary part of a name.
fn names_a_stream(path: &Path) -> bool {
    cfg!(windows)
        && path.components().any(
            |part| matches!(part, Component::Normal(name) if name.to_string_lossy().contains(':')),
        )
}

/// An app folder that is itself a link, reached by its short name, shows neither by name nor once
/// resolved. Its target gives it away.
fn leads_where_the_app_folder_beside_it_leads(link: &Path, target: &Path) -> bool {
    fs::read_link(link.with_file_name(NOTES_APP_FOLDER))
        .is_ok_and(|app_folder_target| app_folder_target == target)
}

/// Windows does not follow a link on a share to another network place unless told to, so neither
/// does the walk, which would otherwise contact that place itself.
fn is_hop_between_network_places(
    link: &Path,
    target: &Path,
    is_network_drive: impl Fn(u8) -> bool,
) -> bool {
    is_network_path(link, &is_network_drive) && is_network_path(target, &is_network_drive)
}

fn is_network_path(path: &Path, is_network_drive: impl Fn(u8) -> bool) -> bool {
    let Some(Component::Prefix(prefix)) = path.components().next() else {
        return false;
    };
    match prefix.kind() {
        Prefix::UNC(..) | Prefix::VerbatimUNC(..) | Prefix::DeviceNS(_) => true,
        Prefix::Disk(letter) | Prefix::VerbatimDisk(letter) => is_network_drive(letter),
        // Many verbatim spellings reach a share; only a volume's own name is surely on this computer.
        Prefix::Verbatim(name) => !is_volume_name(&name.to_string_lossy()),
    }
}

fn is_volume_name(name: &str) -> bool {
    name.to_ascii_lowercase().starts_with("volume{") && name.ends_with('}')
}

/// Whether any folder of the path that exists is, once resolved on disk, inside a notes location's
/// app folder, so a missing file or a file or folder link there is refused like any other file.
/// Folders are read from the root down and no further than the first link that can be seen, which
/// is left to the walk, or the first folder that cannot be resolved.
fn lies_in_a_notes_app_folder_on_disk(
    path: &Path,
    resolve: impl Fn(&Path) -> io::Result<PathBuf>,
) -> bool {
    let folders = folders_from_the_root(path)
        .into_iter()
        .take_while(|folder| !is_left_to_the_walk(folder, is_link));
    leads_into_a_notes_app_folder(folders, resolve)
}

fn lies_in_a_notes_app_folder_once_resolved(
    path: &Path,
    resolve: impl Fn(&Path) -> io::Result<PathBuf>,
) -> bool {
    leads_into_a_notes_app_folder(folders_from_the_root(path), resolve)
}

fn folders_from_the_root(path: &Path) -> Vec<&Path> {
    let mut folders: Vec<&Path> = path.ancestors().skip(1).collect();
    folders.reverse();
    folders
}

fn leads_into_a_notes_app_folder<'a>(
    folders: impl IntoIterator<Item = &'a Path>,
    resolve: impl Fn(&Path) -> io::Result<PathBuf>,
) -> bool {
    folders
        .into_iter()
        .map_while(|folder| resolve(folder).ok())
        .any(|folder| names_a_notes_app_folder(&folder))
}

/// A folder that cannot be resolved can still be passed through: it may be a link that cannot be
/// seen, or hold the app folder under a short name. So whatever can be read past it must be there,
/// be no link, and lie just where the path says.
fn strays_past_an_unresolved_folder(
    path: &Path,
    resolve: impl Fn(&Path) -> io::Result<PathBuf>,
) -> bool {
    let mut steps: Vec<&Path> = path.ancestors().collect();
    steps.reverse();
    let mut steps = steps.into_iter();
    let mut last_resolved = None;
    for step in steps.by_ref() {
        // A link that can be seen is left to the walk, which follows it hop by hop.
        if is_left_to_the_walk(step, is_link) {
            return false;
        }
        match resolve(step) {
            // Nothing else has read these names when the root cannot be resolved.
            Ok(place) if names_a_notes_app_folder(&place) => return true,
            Ok(place) => last_resolved = Some((step, place)),
            Err(error) if error.kind() == ErrorKind::NotFound => return false,
            // A root is never a link, so the first folder below it may start the comparison.
            Err(_) if step.parent().is_none() => {}
            Err(_) => break,
        }
    }
    steps.any(|step| is_astray(step, last_resolved.as_ref(), &resolve))
}

/// Left verbatim: a shortened form is only given to short paths, so two places could not be compared.
fn resolved_place(path: &Path) -> io::Result<PathBuf> {
    fs::canonicalize(path)
}

fn is_astray(
    step: &Path,
    last_resolved: Option<&(&Path, PathBuf)>,
    resolve: impl Fn(&Path) -> io::Result<PathBuf>,
) -> bool {
    if is_link(step) {
        return true;
    }
    match resolve(step) {
        Ok(place) => !last_resolved.is_some_and(|(written, resolved)| {
            step.strip_prefix(written)
                .is_ok_and(|rest| is_same_place(&resolved.join(rest), &place))
        }),
        // A step that cannot be read either proves nothing, so the next one is asked.
        Err(error) => error.kind() == ErrorKind::NotFound,
    }
}

/// The walk never follows a root, so a root is checked here even when it looks like a link.
fn is_left_to_the_walk(step: &Path, is_link: impl Fn(&Path) -> bool) -> bool {
    step.parent().is_some() && is_link(step)
}

fn is_link(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_symlink())
}

fn is_same_place(first: &Path, second: &Path) -> bool {
    canonical_key_of(&first.to_string_lossy()) == canonical_key_of(&second.to_string_lossy())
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
    access.grant_document_for_session(&location);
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
    use std::cell::RefCell;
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
    fn a_link_climbing_to_an_ungranted_folder_is_granted_for_the_session_only() {
        let (folder, intro, access) = folder_with_documents();
        let recorded = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let sink = std::sync::Arc::clone(&recorded);
        access.record_grants_with(crate::documents::GrantRecorder::new(move |place| {
            sink.lock().unwrap().push(place.clone());
        }));

        let linked = linked_document(&intro, "../overview.md", None, &access).unwrap();

        assert!(access.is_allowed(&locate_document(Path::new(&linked)).unwrap()));
        assert!(recorded.lock().unwrap().is_empty());
        drop(folder);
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
        let is_hop = |link, target| is_hop_between_network_places(link, target, |_| false);
        let on_share = Path::new(r"\\?\UNC\server\docs\link.md");
        let on_disk = Path::new(r"C:\Docs\link.md");
        let network = Path::new(r"\\other\share\plan.md");

        assert!(is_hop(on_share, network));
        assert!(is_hop(on_share, Path::new(r"\\?\UNC\other\share\plan.md")));
        assert!(!is_hop(on_share, Path::new(r"..\plan.md")));
        assert!(!is_hop(on_disk, network));
        assert!(!is_hop(Path::new(r"\\?\Volume{0f1e}\link.md"), network));
    }

    #[cfg(windows)]
    #[test]
    fn a_mapped_drive_counts_as_a_network_place() {
        let is_hop = |link: &str, target: &str| {
            is_hop_between_network_places(Path::new(link), Path::new(target), |letter| {
                letter.eq_ignore_ascii_case(&b'Z')
            })
        };

        assert!(is_hop(r"\\server\docs\link.md", r"Z:\plan.md"));
        assert!(is_hop(r"\\server\docs\link.md", r"\\?\z:\plan.md"));
        assert!(is_hop(r"Z:\docs\link.md", r"\\other\share\plan.md"));
        assert!(!is_hop(r"\\server\docs\link.md", r"C:\plan.md"));
        assert!(!is_hop(r"Z:\docs\link.md", r"..\plan.md"));
        assert!(!is_hop(r"C:\docs\link.md", r"Z:\plan.md"));
    }

    #[cfg(windows)]
    #[test]
    fn other_verbatim_spellings_of_a_share_count_as_network_places() {
        let is_hop = |target: &str| {
            let on_share = Path::new(r"\\server\docs\link.md");
            is_hop_between_network_places(on_share, Path::new(target), |_| false)
        };

        for target in [
            r"\\?\unc\other\share\plan.md",
            r"\\?\Mup\other\share\plan.md",
            r"\\?\Global\UNC\other\share\plan.md",
            r"\\?\GLOBALROOT\Device\Mup\other\share\plan.md",
        ] {
            assert!(is_hop(target), "{target}");
        }
        for target in [r"\\?\volume{0f1e}\plan.md", r"\\?\C:\plan.md"] {
            assert!(!is_hop(target), "{target}");
        }
    }

    #[test]
    fn a_folder_link_that_can_be_seen_is_never_resolved_ahead_of_the_walk() {
        let folder = tempfile::tempdir().unwrap();
        fs::create_dir(folder.path().join("target")).unwrap();
        fs::write(folder.path().join("target").join("kept.md"), "# Kept").unwrap();
        let shortcut = folder.path().join("shortcut");
        crate::spec_projects::test_support::link_folder(&shortcut, &folder.path().join("target"));

        for path in [shortcut.clone(), shortcut.join("kept.md")] {
            let asked = RefCell::new(Vec::new());
            let lies_inside = lies_in_a_notes_app_folder_on_disk(&path, recording(&asked));
            let strays = strays_past_an_unresolved_folder(&path, recording(&asked));

            assert!(!lies_inside);
            assert!(!strays);
            assert!(!asked.into_inner().iter().any(|step| is_link(step)));
        }
    }

    /// Resolves like the disk does and notes every path it was asked about.
    fn recording(asked: &RefCell<Vec<PathBuf>>) -> impl Fn(&Path) -> io::Result<PathBuf> {
        |step| {
            asked.borrow_mut().push(step.to_path_buf());
            resolved_place(step)
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_refused_hop_between_network_places_is_never_resolved_through() {
        let folder = tempfile::tempdir().unwrap();
        fs::create_dir_all(folder.path().join("target").join("deep")).unwrap();
        let shortcut = folder.path().join("shortcut");
        crate::spec_projects::test_support::link_folder(&shortcut, &folder.path().join("target"));
        let asked = RefCell::new(Vec::new());

        let is_refused = passes_through_with(
            &shortcut.join("deep").join("kept.md"),
            recording(&asked),
            |_| true,
        );

        assert!(is_refused);
        let asked = asked.into_inner();
        assert!(!asked.is_empty());
        assert!(
            !asked.iter().any(|step| step.starts_with(&shortcut)),
            "{asked:?}"
        );
    }

    #[cfg(windows)]
    #[test]
    fn refuses_a_missing_file_where_windows_reads_a_link_target_more_literally_than_the_walk() {
        let (folder, intro, access) = folder_with_documents();
        let trash = folder.path().join(".mdx-notes").join("trash");
        fs::create_dir_all(&trash).unwrap();
        let guide = folder.path().join("guide");
        crate::spec_projects::test_support::link_folder(&guide.join("hop"), &trash);
        // Only a verbatim path can name something with a trailing dot.
        let verbatim = fs::canonicalize(&guide).unwrap();
        fs::rename(verbatim.join("hop"), verbatim.join("hop.")).unwrap();
        // Windows makes relative links only with developer mode or administrator rights.
        if std::os::windows::fs::symlink_dir("hop.", guide.join("shortcut")).is_err() {
            eprintln!("skipped: this account cannot make folder links");
            return;
        }

        assert_eq!(
            inspected_link(&intro, "shortcut/missing.md", &access),
            Err(DocumentError::AccessDenied)
        );
    }

    #[cfg(windows)]
    #[test]
    fn refuses_a_link_whose_later_hop_windows_reads_into_the_notes_app_folder() {
        let (folder, intro, access) = folder_with_documents();
        let trash = folder.path().join(".mdx-notes").join("trash");
        fs::create_dir_all(&trash).unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("kept.md"), "# Kept").unwrap();
        crate::spec_projects::test_support::link_folder(&trash.join("out"), outside.path());
        let guide = folder.path().join("guide");
        crate::spec_projects::test_support::link_folder(&guide.join("hop"), &trash);
        // Only a verbatim path can name something with a trailing dot.
        let verbatim = fs::canonicalize(&guide).unwrap();
        fs::rename(verbatim.join("hop"), verbatim.join("hop.")).unwrap();
        // Windows makes relative links only with developer mode or administrator rights.
        if std::os::windows::fs::symlink_dir("hop.", guide.join("m")).is_err() {
            eprintln!("skipped: this account cannot make folder links");
            return;
        }
        crate::spec_projects::test_support::link_folder(
            &guide.join("a"),
            &guide.join("m").join("out"),
        );

        assert_eq!(
            inspected_link(&intro, "a/kept.md", &access),
            Err(DocumentError::AccessDenied)
        );
    }

    #[test]
    fn a_step_is_opaque_when_unreadable_or_a_reparse_point_that_is_no_link() {
        let denied = || Err(io::Error::from(ErrorKind::PermissionDenied));

        assert!(is_opaque(denied()));
        assert!(!is_opaque(Err(io::Error::from(ErrorKind::NotFound))));
        assert!(is_opaque(Ok((false, 0x400 | 0x20))));
        assert!(!is_opaque(Ok((true, 0x400))));
        assert!(!is_opaque(Ok((false, 0x20))));
    }

    #[cfg(windows)]
    #[test]
    fn a_link_that_cannot_be_seen_on_a_share_is_never_resolved_through() {
        let (folder, _, _) = folder_with_documents();
        let outside = tempfile::tempdir().unwrap();
        let parent = folder.path().join("guide").join("parent");
        fs::create_dir(&parent).unwrap();
        let hidden = parent.join("hidden");
        crate::spec_projects::test_support::link_folder(&hidden, outside.path());
        let _denials = deny_in_turn((&hidden, "RA"), (&parent, "RD"));
        if fs::symlink_metadata(&hidden).is_ok() {
            eprintln!("skipped: this account sees links it was denied");
            return;
        }
        let asked = RefCell::new(Vec::new());

        let is_refused = passes_through_with(&hidden.join("kept.md"), recording(&asked), |_| true);

        assert!(is_refused);
        let asked = asked.into_inner();
        assert!(
            !asked.iter().any(|step| step.starts_with(&hidden)),
            "{asked:?}"
        );
    }

    #[test]
    fn a_root_is_never_left_to_the_walk_even_when_it_looks_like_a_link() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path().ancestors().last().unwrap();

        assert!(!is_left_to_the_walk(root, |_| true));
        assert!(is_left_to_the_walk(folder.path(), |_| true));
    }

    /// Resolves like the disk does, except that the root of the drive refuses to be resolved.
    fn resolved_below_a_closed_root(path: &Path) -> io::Result<PathBuf> {
        if path.parent().is_none() {
            return Err(io::Error::from(ErrorKind::PermissionDenied));
        }
        resolved_place(path)
    }

    #[test]
    fn a_root_that_cannot_be_resolved_does_not_refuse_what_lies_below_it() {
        let folder = tempfile::tempdir().unwrap();
        fs::write(folder.path().join("kept.md"), "# Kept").unwrap();
        let resolved = fs::canonicalize(folder.path()).unwrap();
        let written = dunce::simplified(&resolved).join("kept.md");

        assert!(!strays_past_an_unresolved_folder(
            &written,
            resolved_below_a_closed_root
        ));
    }

    #[cfg(windows)]
    #[test]
    fn a_short_name_of_the_notes_app_folder_is_seen_below_a_root_that_cannot_be_resolved() {
        let folder = tempfile::tempdir().unwrap();
        fs::create_dir(folder.path().join(".mdx-notes")).unwrap();
        if !has_the_short_name_of_the_app_folder(folder.path()) {
            return;
        }

        assert!(strays_past_an_unresolved_folder(
            &folder.path().join("MDX-NO~1").join("missing.md"),
            resolved_below_a_closed_root
        ));
    }

    /// A right taken from everyone on one file, folder or link, given back when dropped.
    #[cfg(windows)]
    struct Denial {
        path: PathBuf,
    }

    #[cfg(windows)]
    impl Denial {
        fn new(path: &Path, right: &str) -> Self {
            let denial = Self {
                path: path.to_path_buf(),
            };
            assert!(denial.change(&["/deny", &format!("*S-1-1-0:({right})")]));
            denial
        }

        fn change(&self, arguments: &[&str]) -> bool {
            std::process::Command::new("icacls")
                .arg(&self.path)
                .arg("/L")
                .args(arguments)
                .output()
                .is_ok_and(|output| output.status.success())
        }
    }

    #[cfg(windows)]
    impl Drop for Denial {
        fn drop(&mut self) {
            if !self.change(&["/remove:d", "*S-1-1-0"]) {
                eprintln!("a denied right was not given back: {}", self.path.display());
            }
        }
    }

    /// Given back in the opposite order: the inner right cannot be restored while the outer is denied.
    #[cfg(windows)]
    fn deny_in_turn(inner: (&Path, &str), outer: (&Path, &str)) -> [Denial; 2] {
        let inner = Denial::new(inner.0, inner.1);
        [Denial::new(outer.0, outer.1), inner]
    }

    /// Leaves `mid` unreadable while what is inside it can still be reached by name.
    #[cfg(windows)]
    fn deny_reading_the_middle_folder(outer: &Path) -> Option<[Denial; 2]> {
        let middle = outer.join("mid");
        let denials = deny_in_turn((&middle, "RA"), (outer, "RD"));
        if fs::canonicalize(&middle).is_ok() {
            eprintln!("skipped: this account reads folders it was denied");
            return None;
        }
        Some(denials)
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
    fn follows_a_link_below_a_folder_that_may_only_be_passed_through() {
        let (folder, intro, access) = folder_with_documents();
        let outer = folder.path().join("guide").join("outer");
        let deep = outer.join("mid").join("deep");
        fs::create_dir_all(&deep).unwrap();
        fs::write(deep.join("kept.md"), "# Kept").unwrap();
        let Some(_denials) = deny_reading_the_middle_folder(&outer) else {
            return;
        };

        let inspected = inspected_link(&intro, "outer/mid/deep/kept.md", &access).unwrap();

        assert!(inspected.path.ends_with("kept.md"));
    }

    #[cfg(windows)]
    #[test]
    fn follows_a_long_link_below_a_folder_that_may_only_be_passed_through() {
        let (folder, intro, access) = folder_with_documents();
        let outer = folder.path().join("guide").join("outer");
        let names = ["a".repeat(100), "b".repeat(100), "c".repeat(100)];
        let mut deep = outer.join("mid");
        deep.extend(&names);
        fs::create_dir_all(&deep).unwrap();
        fs::write(deep.join("kept.md"), "# Kept").unwrap();
        let Some(_denials) = deny_reading_the_middle_folder(&outer) else {
            return;
        };

        let href = format!("outer/mid/{}/kept.md", names.join("/"));
        let inspected = inspected_link(&intro, &href, &access).unwrap();

        assert!(inspected.path.ends_with("kept.md"));
    }

    #[cfg(windows)]
    #[test]
    fn refuses_a_short_name_of_the_notes_app_folder_below_an_unreadable_folder() {
        let (folder, intro, access) = folder_with_documents();
        let outer = folder.path().join("guide").join("outer");
        let deep = outer.join("mid").join("deep");
        let trash = deep.join(".mdx-notes").join("trash");
        fs::create_dir_all(&trash).unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("kept.md"), "# Kept").unwrap();
        crate::spec_projects::test_support::link_folder(&trash.join("linked"), outside.path());
        if !has_the_short_name_of_the_app_folder(&deep) {
            return;
        }
        let Some(_denials) = deny_reading_the_middle_folder(&outer) else {
            return;
        };

        for href in [
            "outer/mid/deep/MDX-NO~1/trash/linked/kept.md",
            "outer/mid/deep/MDX-NO~1/trash/linked/missing.md",
        ] {
            assert_eq!(
                inspected_link(&intro, href, &access),
                Err(DocumentError::AccessDenied),
                "{href}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn refuses_a_link_through_a_folder_link_that_cannot_be_seen() {
        let (folder, intro, access) = folder_with_documents();
        let trash = folder.path().join(".mdx-notes").join("trash");
        fs::create_dir_all(&trash).unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("kept.md"), "# Kept").unwrap();
        crate::spec_projects::test_support::link_folder(&trash.join("linked"), outside.path());
        let parent = folder.path().join("guide").join("parent");
        fs::create_dir(&parent).unwrap();
        let hidden = parent.join("hidden");
        crate::spec_projects::test_support::link_folder(&hidden, &trash.join("linked"));
        let _denials = deny_in_turn((&hidden, "RA"), (&parent, "RD"));
        if fs::symlink_metadata(&hidden).is_ok() {
            eprintln!("skipped: this account sees links it was denied");
            return;
        }

        for href in ["parent/hidden/kept.md", "parent/hidden/missing.md"] {
            assert_eq!(
                inspected_link(&intro, href, &access),
                Err(DocumentError::AccessDenied),
                "{href}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn refuses_a_link_through_a_folder_link_that_cannot_be_read() {
        let (folder, intro, access) = folder_with_documents();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("kept.md"), "# Kept").unwrap();
        let locked = folder.path().join("guide").join("locked");
        crate::spec_projects::test_support::link_folder(&locked, outside.path());
        let _denial = Denial::new(&locked, "S");
        if fs::read_link(&locked).is_ok() {
            eprintln!("skipped: this account reads links it was denied");
            return;
        }

        assert_eq!(
            inspected_link(&intro, "locked/kept.md", &access),
            Err(DocumentError::AccessDenied)
        );
    }

    #[cfg(windows)]
    #[test]
    fn refuses_a_short_name_of_a_notes_app_folder_that_is_itself_a_link() {
        let (folder, intro, access) = folder_with_documents();
        let store = tempfile::tempdir().unwrap();
        fs::create_dir(store.path().join("trash")).unwrap();
        fs::write(store.path().join("trash").join("old.md"), "# Old").unwrap();
        crate::spec_projects::test_support::link_folder(
            &folder.path().join(".mdx-notes"),
            store.path(),
        );
        if !has_the_short_name_of_the_app_folder(folder.path()) {
            return;
        }
        crate::spec_projects::test_support::link_folder(
            &folder.path().join("guide").join("shortcut"),
            &folder.path().join("MDX-NO~1"),
        );

        for href in [
            "../MDX-NO~1/trash/old.md",
            "../MDX-NO~1/trash/missing.md",
            "shortcut/trash/old.md",
        ] {
            assert_eq!(
                inspected_link(&intro, href, &access),
                Err(DocumentError::AccessDenied),
                "{href}"
            );
        }
    }

    #[cfg(not(windows))]
    #[test]
    fn follows_a_folder_link_to_a_folder_with_a_colon_in_its_name() {
        let (folder, intro, access) = folder_with_documents();
        let dated = folder.path().join("10:30");
        fs::create_dir(&dated).unwrap();
        fs::write(dated.join("kept.md"), "# Kept").unwrap();
        crate::spec_projects::test_support::link_folder(
            &folder.path().join("guide").join("dated"),
            &dated,
        );

        assert!(inspected_link(&intro, "dated/kept.md", &access).is_ok());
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

    #[cfg(windows)]
    #[test]
    fn a_step_reports_the_real_attributes_of_a_folder_a_file_and_a_folder_link() {
        const DIRECTORY: u32 = 0x10;
        const REPARSE_POINT: u32 = 0x400;
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("a.md");
        fs::write(&file, "# A").unwrap();
        let shortcut = folder.path().join("shortcut");
        crate::spec_projects::test_support::link_folder(&shortcut, folder.path());

        let (is_link, attributes) = read_step(folder.path()).unwrap();
        assert!(!is_link && attributes & DIRECTORY != 0 && attributes & REPARSE_POINT == 0);
        let (is_link, attributes) = read_step(&file).unwrap();
        assert!(!is_link && attributes & (DIRECTORY | REPARSE_POINT) == 0 && attributes != 0);
        let (is_link, attributes) = read_step(&shortcut).unwrap();
        assert!(is_link && attributes & REPARSE_POINT != 0);
    }

    #[cfg(windows)]
    #[test]
    fn a_link_target_with_a_trailing_dot_or_space_is_read_literally_by_windows() {
        for target in [r"hop.", r"..\hop. \deep", r"a \b", r"\?\C:\x\hop."] {
            assert!(is_read_literally_by_windows(Path::new(target)), "{target}");
        }
        for target in [r"hop", r"..\hop", r".", r"a.b\c d"] {
            assert!(!is_read_literally_by_windows(Path::new(target)), "{target}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_link_to_a_folder_whose_name_ends_in_a_dot_is_refused_not_followed() {
        let folder = tempfile::tempdir().unwrap();
        let guide = folder.path().join("guide");
        fs::create_dir(&guide).unwrap();
        // Only a verbatim path can name something with a trailing dot.
        let verbatim = fs::canonicalize(&guide).unwrap();
        fs::create_dir(verbatim.join("hop.")).unwrap();
        fs::write(verbatim.join("hop.").join("kept.md"), "# Kept").unwrap();
        // Windows makes relative links only with developer mode or administrator rights.
        if std::os::windows::fs::symlink_dir("hop.", guide.join("shortcut")).is_err() {
            eprintln!("skipped: this account cannot make folder links");
            return;
        }

        let is_refused = passes_through_with(
            &guide.join("shortcut").join("kept.md"),
            resolved_place,
            |_| false,
        );

        assert!(is_refused);
    }
}
