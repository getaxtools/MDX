use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use serde::Serialize;
use tauri::{
    AppHandle, DragDropEvent, Emitter, Manager, PhysicalPosition, Runtime, Window, WindowEvent,
};

use crate::app_windows::{
    FileRoute, OpenWindows, WorkspaceArgument, is_known_workspace, target_window_label,
    workspace_argument,
};
use crate::attachments::{DroppedImages, is_image_path};
use crate::documents::{
    DocumentAccessList, DocumentError, DocumentLocation, GrantedPlace, canonical_key_of,
    is_markdown_path, locate_document, location_of_resolved_path,
};
use crate::remote_documents::RemoteRequests;
use crate::storage::{
    OfferedWorkspaceFiles, WorkspaceDatabase, WorkspaceFileContents, is_workspace_file_path,
    read_workspace_file,
};

mod address_requests;
mod internet_shortcut;

pub use address_requests::{
    ADDRESS_REQUESTS_EVENT, StartupAddresses, web_addresses_from_arguments,
};
use address_requests::{
    MAX_ADDRESSES_PER_REQUEST, are_addresses_offered, is_path_argument, openable_addresses,
};
use internet_shortcut::{is_internet_shortcut_path, read_internet_shortcut};

pub const OPEN_DOCUMENTS_EVENT: &str = "open-documents";
pub const OPEN_WORKSPACE_FILE_EVENT: &str = "open-workspace-file";
pub const IMAGES_DROPPED_EVENT: &str = "images-dropped";
/// A second launch named a workspace no window shows; the window focused last shows it.
pub const SHOW_WORKSPACE_EVENT: &str = "show-workspace";
pub const WORKSPACE_NOT_FOUND_EVENT: &str = "workspace-not-found";

/// Pictures dropped on the window and where, in CSS pixels, so the editor can place their links.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DroppedImagesEvent {
    pub paths: Vec<String>,
    pub x: f64,
    pub y: f64,
}
pub const MAIN_WINDOW_LABEL: &str = "main";

#[derive(Debug, Default)]
pub struct StartupDocuments(Mutex<Vec<String>>);

impl StartupDocuments {
    pub fn new(display_paths: Vec<String>) -> Self {
        Self(Mutex::new(display_paths))
    }

    pub fn take(&self) -> Vec<String> {
        std::mem::take(&mut *self.0.lock().unwrap_or_else(PoisonError::into_inner))
    }
}

pub fn markdown_paths_from_arguments(arguments: &[String], working_folder: &Path) -> Vec<PathBuf> {
    arguments
        .iter()
        .skip(1)
        .filter(|argument| is_path_argument(argument))
        .map(PathBuf::from)
        .filter(|path| is_markdown_path(path))
        .map(|path| absolute_from(path, working_folder))
        .collect()
}

/// The first workspace file among the arguments; Markdown files in the same launch still open as tabs.
pub fn workspace_file_from_arguments(
    arguments: &[String],
    working_folder: &Path,
) -> Option<PathBuf> {
    arguments
        .iter()
        .skip(1)
        .filter(|argument| is_path_argument(argument))
        .map(PathBuf::from)
        .find(|path| is_workspace_file_path(path))
        .map(|path| absolute_from(path, working_folder))
}

fn absolute_from(path: PathBuf, working_folder: &Path) -> PathBuf {
    if path.is_absolute() {
        path
    } else {
        working_folder.join(path)
    }
}

/// Reads a workspace file the user opened and offers the places it lists, recorded only once a
/// workspace made from it is saved; reading grants and records nothing.
pub fn read_opened_workspace_file(
    path: &Path,
    offered: &OfferedWorkspaceFiles,
) -> Result<WorkspaceFileContents, DocumentError> {
    let contents = read_workspace_file(path)?;
    offered.offer(&contents);
    Ok(contents)
}

/// A workspace file the app was started with, kept until the webview is ready to ask about it.
#[derive(Debug, Default)]
pub struct StartupWorkspaceFile(Mutex<Option<PathBuf>>);

impl StartupWorkspaceFile {
    pub fn new(path: Option<PathBuf>) -> Self {
        Self(Mutex::new(path))
    }

    pub fn take(&self) -> Option<PathBuf> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner).take()
    }
}

/// Grants again the documents and folders saved in state shaped like the earlier state file, but only
/// inside places the user granted before: what a webview saved never widens what may be read.
pub fn restore_saved_paths(
    saved_json: &str,
    granted_before: &[GrantedPlace],
    access: &DocumentAccessList,
) {
    let granted_before = DocumentAccessList::of_granted_places(granted_before);
    let paths = crate::storage::saved_document_paths(saved_json);
    for document in &paths.documents {
        restore_document(document, &granted_before, access);
    }
    for folder in &paths.folders {
        let location = located_if_granted_before(folder, &granted_before);
        if let Some(folder) = location.filter(|folder| granted_before.is_folder_allowed(folder)) {
            access.grant_folder_for_session(&folder);
        }
    }
}

/// Restores what opening the document granted: its folder, or the document alone.
fn restore_document(path: &Path, granted_before: &DocumentAccessList, access: &DocumentAccessList) {
    let Some(document) = located_if_granted_before(path, granted_before) else {
        return;
    };
    let folder = document.path().parent().map(location_of_resolved_path);
    match folder {
        Some(folder) if granted_before.is_folder_allowed(&folder) => {
            access.grant_folder_for_session(&folder)
        }
        _ if granted_before.is_allowed(&document) => {
            access.grant_document_alone_for_session(&document)
        }
        _ => {}
    }
}

/// A share or device no earlier grant covers is refused before the disk or the network is asked.
fn located_if_granted_before(
    path: &Path,
    granted_before: &DocumentAccessList,
) -> Option<DocumentLocation> {
    granted_before.check_before_io(path).ok()?;
    locate_document(path).ok()
}

pub fn grant_documents(paths: &[PathBuf], access: &DocumentAccessList) -> Vec<String> {
    paths
        .iter()
        .filter_map(|path| access.grant_folder_of(path).ok())
        .map(|location| location.display_path)
        .collect()
}

/// A second launch hands its files to the running app: each goes to the window that has it open, else to
/// the window whose workspace has the deepest root containing it, else to the window focused last. No
/// window switches its workspace for a file; only an explicit workspace argument does that, and then
/// the files open in that workspace once it is shown.
pub fn forward_second_instance(app: &AppHandle, arguments: &[String], working_folder: &str) {
    let paths = markdown_paths_from_arguments(arguments, Path::new(working_folder));
    let display_paths = grant_documents(&paths, &app.state::<Arc<DocumentAccessList>>());
    let mut focused = match workspace_argument(arguments) {
        Some(argument) => Some(forward_workspace_argument(app, argument, display_paths)),
        None => forward_documents(app, display_paths),
    };
    if let Some(contents) = workspace_file_from_arguments(arguments, Path::new(working_folder))
        .and_then(|path| {
            read_opened_workspace_file(&path, &app.state::<OfferedWorkspaceFiles>()).ok()
        })
    {
        let label = focused.clone().unwrap_or_else(|| target_window_label(app));
        let _ = app.emit_to(label.as_str(), OPEN_WORKSPACE_FILE_EVENT, contents);
        focused = Some(label);
    }
    let focused = forward_addresses(app, arguments, focused);
    let label = focused.unwrap_or_else(|| target_window_label(app));
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Asks the window that took the launch's files, else the window focused last, about the launch's
/// addresses; nothing is fetched until the user agrees.
fn forward_addresses(
    app: &AppHandle,
    arguments: &[String],
    focused: Option<String>,
) -> Option<String> {
    let addresses = web_addresses_from_arguments(arguments);
    if addresses.is_empty() || !are_outside_addresses_offered(app) {
        return focused;
    }
    let label = focused.unwrap_or_else(|| target_window_label(app));
    let _ = app.emit_to(label.as_str(), ADDRESS_REQUESTS_EVENT, addresses);
    Some(label)
}

pub fn are_outside_addresses_offered<R: Runtime>(manager: &impl Manager<R>) -> bool {
    let requests = manager.try_state::<Arc<RemoteRequests>>();
    are_addresses_offered(requests.as_deref().map(Arc::as_ref))
}

/// Sends each document to its window and returns the window of the last one.
pub fn forward_documents(app: &AppHandle, display_paths: Vec<String>) -> Option<String> {
    let windows = app.state::<Arc<OpenWindows>>();
    let mut last = None;
    for display_path in display_paths {
        let label = match windows.route(&canonical_key_of(&display_path)) {
            FileRoute::OpenTab(label)
            | FileRoute::ContainingRoot(label)
            | FileRoute::LastFocused(label) => label,
            FileRoute::NoWindow => MAIN_WINDOW_LABEL.to_owned(),
        };
        let _ = app.emit_to(label.as_str(), OPEN_DOCUMENTS_EVENT, vec![display_path]);
        last = Some(label);
    }
    last
}

/// A workspace for a window to show, and the files to open in it once it shows it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceToShow {
    workspace_id: String,
    document_paths: Vec<String>,
}

/// Shows a named workspace with the files: in a window that shows it already, else in the window
/// focused last. A malformed or unknown id makes that window say the workspace was not found, and the
/// files are routed as usual.
fn forward_workspace_argument(
    app: &AppHandle,
    argument: WorkspaceArgument,
    display_paths: Vec<String>,
) -> String {
    let windows = app.state::<Arc<OpenWindows>>();
    let target = target_window_label(app);
    let known = match argument {
        WorkspaceArgument::Named(id)
            if is_known_workspace(&app.state::<WorkspaceDatabase>(), &id) =>
        {
            id
        }
        WorkspaceArgument::Named(_) | WorkspaceArgument::Malformed => {
            let _ = app.emit_to(target.as_str(), WORKSPACE_NOT_FOUND_EVENT, ());
            forward_documents(app, display_paths);
            return target;
        }
    };
    if let Some(label) = windows.other_window_showing(known.as_str(), "") {
        if !display_paths.is_empty() {
            let _ = app.emit_to(label.as_str(), OPEN_DOCUMENTS_EVENT, display_paths);
        }
        return label;
    }
    let shown = WorkspaceToShow {
        workspace_id: known.as_str().to_owned(),
        document_paths: display_paths,
    };
    let _ = app.emit_to(target.as_str(), SHOW_WORKSPACE_EVENT, shown);
    target
}

/// Markdown files dropped on the window open as tabs; pictures go to the editor as attachments;
/// Internet Shortcuts ask whether to open their address.
pub fn handle_window_event(window: &Window, event: &WindowEvent) {
    let WindowEvent::DragDrop(DragDropEvent::Drop { paths, position }) = event else {
        return;
    };
    let DroppedPaths {
        markdown: markdown_paths,
        images: image_paths,
        shortcuts,
    } = split_dropped_paths(paths);
    let display_paths =
        grant_documents(&markdown_paths, &window.state::<Arc<DocumentAccessList>>());
    if !display_paths.is_empty() {
        let _ = window.emit_to(window.label(), OPEN_DOCUMENTS_EVENT, display_paths);
    }
    if !shortcuts.is_empty() {
        request_shortcut_addresses(window, shortcuts);
    }
    if !image_paths.is_empty() {
        window
            .state::<Arc<DroppedImages>>()
            .remember(image_paths.iter().cloned());
        let scale = window.scale_factor().unwrap_or(1.0);
        let _ = window.emit_to(
            window.label(),
            IMAGES_DROPPED_EVENT,
            dropped_images_event(&image_paths, *position, scale),
        );
    }
}

/// A shortcut may sit on a slow share, so it is read off the window's thread.
fn request_shortcut_addresses(window: &Window, shortcuts: Vec<PathBuf>) {
    if !are_outside_addresses_offered(window) {
        return;
    }
    let window = window.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let addresses = addresses_in_shortcuts(&shortcuts);
        if !addresses.is_empty() {
            let _ = window.emit_to(window.label(), ADDRESS_REQUESTS_EVENT, addresses);
        }
    });
}

fn addresses_in_shortcuts(shortcuts: &[PathBuf]) -> Vec<String> {
    openable_addresses(
        shortcuts
            .iter()
            .take(MAX_ADDRESSES_PER_REQUEST)
            .filter_map(|shortcut| read_internet_shortcut(shortcut).ok()),
    )
}

#[derive(Debug, Default, PartialEq)]
struct DroppedPaths {
    markdown: Vec<PathBuf>,
    images: Vec<PathBuf>,
    shortcuts: Vec<PathBuf>,
}

fn split_dropped_paths(paths: &[PathBuf]) -> DroppedPaths {
    let matching =
        |is_kind: fn(&Path) -> bool| paths.iter().filter(|path| is_kind(path)).cloned().collect();
    DroppedPaths {
        markdown: matching(is_markdown_path),
        images: matching(is_image_path),
        shortcuts: matching(is_internet_shortcut_path),
    }
}

fn dropped_images_event(
    paths: &[PathBuf],
    position: PhysicalPosition<f64>,
    scale: f64,
) -> DroppedImagesEvent {
    let logical = position.to_logical::<f64>(scale);
    DroppedImagesEvent {
        paths: paths
            .iter()
            .map(|path| path.to_string_lossy().into_owned())
            .collect(),
        x: logical.x,
        y: logical.y,
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    #[test]
    fn workspace_file_arguments_are_kept_with_markdown_arguments() {
        let arguments = [
            "mdx.exe".to_owned(),
            "guide.md".to_owned(),
            r"D:\team\handbook.mdxworkspace".to_owned(),
        ];

        let markdown = markdown_paths_from_arguments(&arguments, Path::new(r"C:\work"));
        let workspace_file = workspace_file_from_arguments(&arguments, Path::new(r"C:\work"));

        assert_eq!(markdown, [PathBuf::from(r"C:\work\guide.md")]);
        assert_eq!(
            workspace_file,
            Some(PathBuf::from(r"D:\team\handbook.mdxworkspace"))
        );
    }

    #[test]
    fn a_second_launch_forwards_a_relative_workspace_file_from_its_folder() {
        let arguments = ["mdx.exe".to_owned(), "handbook.MDXWORKSPACE".to_owned()];

        assert_eq!(
            workspace_file_from_arguments(&arguments, Path::new(r"D:\team")),
            Some(PathBuf::from(r"D:\team\handbook.MDXWORKSPACE"))
        );
        assert_eq!(
            workspace_file_from_arguments(&arguments[..1], Path::new(r"D:\team")),
            None
        );
    }

    #[test]
    fn image_paths_go_to_the_attachment_event_and_markdown_paths_still_open() {
        let paths = ["guide.md", "chart.PNG", "notes.txt", "photo.jpeg"].map(PathBuf::from);

        let dropped = split_dropped_paths(&paths);

        assert_eq!(dropped.markdown, vec![PathBuf::from("guide.md")]);
        assert_eq!(
            dropped.images,
            vec![PathBuf::from("chart.PNG"), PathBuf::from("photo.jpeg")]
        );
        assert!(dropped.shortcuts.is_empty());
    }

    #[test]
    fn internet_shortcut_dropped_is_read_for_its_address_and_never_opened_as_a_file() {
        let paths = ["guide.md", "Team Wiki.URL", "page.url.md"].map(PathBuf::from);

        let dropped = split_dropped_paths(&paths);

        assert_eq!(dropped.shortcuts, vec![PathBuf::from("Team Wiki.URL")]);
        assert_eq!(
            dropped.markdown,
            vec![PathBuf::from("guide.md"), PathBuf::from("page.url.md")]
        );
    }

    #[test]
    fn dropped_shortcuts_give_each_openable_address_once() {
        let folder = tempfile::tempdir().unwrap();
        let shortcut = |name: &str, address: &str| {
            let path = folder.path().join(name);
            fs::write(&path, format!("[InternetShortcut]\r\nURL={address}\r\n")).unwrap();
            path
        };
        let shortcuts = [
            shortcut("a.url", "https://example.org/a.md"),
            shortcut("b.url", "http://example.org/b.md"),
            shortcut("c.url", "https://example.org/a.md"),
            folder.path().join("missing.url"),
            shortcut("d.url", "https://example.org/d.md"),
        ];

        let addresses = addresses_in_shortcuts(&shortcuts);

        assert_eq!(
            addresses,
            ["https://example.org/a.md", "https://example.org/d.md"]
        );
    }

    #[test]
    fn dropped_shortcuts_are_read_only_up_to_the_limit() {
        let folder = tempfile::tempdir().unwrap();
        let shortcuts: Vec<PathBuf> = (0..MAX_ADDRESSES_PER_REQUEST + 4)
            .map(|number| {
                let path = folder.path().join(format!("{number}.url"));
                let contents =
                    format!("[InternetShortcut]\r\nURL=https://example.org/{number}.md\r\n");
                fs::write(&path, contents).unwrap();
                path
            })
            .collect();

        assert_eq!(
            addresses_in_shortcuts(&shortcuts).len(),
            MAX_ADDRESSES_PER_REQUEST
        );
    }

    #[test]
    fn command_line_address_never_becomes_a_document_or_workspace_path() {
        let arguments = [
            "mdx.exe",
            "https://example.org/guide.md",
            "http://example.org/notes.md",
            "file:///C:/work/other.md",
            "https://example.org/team.mdxworkspace",
            r"C:\work\local.md",
        ]
        .map(String::from);

        let markdown = markdown_paths_from_arguments(&arguments, Path::new(r"C:\work"));
        let workspace_file = workspace_file_from_arguments(&arguments, Path::new(r"C:\work"));

        assert_eq!(markdown, [PathBuf::from(r"C:\work\local.md")]);
        assert_eq!(workspace_file, None);
        assert_eq!(
            web_addresses_from_arguments(&arguments),
            [
                "https://example.org/guide.md",
                "https://example.org/team.mdxworkspace"
            ]
        );
    }

    #[test]
    fn reports_the_drop_position_in_css_pixels() {
        let event = dropped_images_event(
            &[PathBuf::from("chart.png")],
            PhysicalPosition::new(300.0, 150.0),
            1.5,
        );

        assert_eq!(event.x, 200.0);
        assert_eq!(event.y, 100.0);
        assert_eq!(event.paths, vec!["chart.png".to_owned()]);
    }

    #[test]
    fn keeps_only_markdown_arguments_after_the_program_name() {
        let arguments = ["mdx.exe", "a.md", "--flag", "notes.txt", "B.MARKDOWN"].map(String::from);

        let paths = markdown_paths_from_arguments(&arguments, Path::new("/work"));

        assert_eq!(
            paths,
            vec![
                Path::new("/work").join("a.md"),
                Path::new("/work").join("B.MARKDOWN")
            ]
        );
    }

    #[test]
    fn keeps_absolute_arguments_as_they_are() {
        let folder = tempfile::tempdir().unwrap();
        let absolute = folder.path().join("guide.md");
        let arguments = vec![
            "mdx.exe".to_owned(),
            absolute.to_string_lossy().into_owned(),
        ];

        let paths = markdown_paths_from_arguments(&arguments, Path::new("/elsewhere"));

        assert_eq!(paths, vec![absolute]);
    }

    #[test]
    fn grants_existing_documents_and_skips_missing_ones() {
        let folder = tempfile::tempdir().unwrap();
        fs::write(folder.path().join("guide.md"), "#").unwrap();
        let access = DocumentAccessList::default();

        let granted = grant_documents(
            &[
                folder.path().join("guide.md"),
                folder.path().join("gone.md"),
            ],
            &access,
        );

        assert_eq!(granted.len(), 1);
        assert!(granted[0].ends_with("guide.md"));
    }

    #[test]
    fn hands_out_startup_documents_only_once() {
        let startup = StartupDocuments::new(vec!["a.md".to_owned()]);

        assert_eq!(startup.take(), vec!["a.md".to_owned()]);
        assert!(startup.take().is_empty());
    }

    fn explorer_state(folders: &[&Path]) -> String {
        let folders: Vec<_> = folders
            .iter()
            .map(|folder| serde_json::json!({ "displayPath": folder }))
            .collect();
        serde_json::json!({ "explorerFolders": folders }).to_string()
    }

    #[test]
    fn the_roots_of_an_opened_workspace_file_may_be_granted_when_its_workspace_is_shown() {
        let [data, team] = [(); 2].map(|()| tempfile::tempdir().unwrap());
        fs::create_dir(team.path().join("guides")).unwrap();
        let file = team.path().join("handbook.mdxworkspace");
        fs::write(&file, r#"{"format":"mdx-workspace","roots":["guides"]}"#).unwrap();
        let database = WorkspaceDatabase::new(data.path());
        let (offered, access) = (
            OfferedWorkspaceFiles::default(),
            DocumentAccessList::default(),
        );

        read_opened_workspace_file(&file, &offered).unwrap();
        offered.remember_places_of(&file.to_string_lossy(), &database);
        let granted_before_showing = access.is_lexically_allowed(&team.path().join("guides"));
        let saved = explorer_state(&[&team.path().join("guides"), team.path()]);
        restore_saved_paths(&saved, &database.granted_places().unwrap(), &access);

        assert!(!granted_before_showing);
        let guides = locate_document(&team.path().join("guides")).unwrap();
        assert!(access.is_folder_allowed(&guides));
        assert!(!access.is_folder_allowed(&locate_document(team.path()).unwrap()));
    }

    #[test]
    fn a_favourite_file_of_a_workspace_file_is_restored_without_its_folder() {
        let [data, team] = [(); 2].map(|()| tempfile::tempdir().unwrap());
        let [start, beside] = ["start.md", "beside.md"].map(|name| team.path().join(name));
        fs::write(&start, "# Start").unwrap();
        fs::write(&beside, "# Beside").unwrap();
        let file = team.path().join("handbook.mdxworkspace");
        let listed = serde_json::json!({ "favourites": [{ "kind": "file", "path": "start.md" }] });
        fs::write(&file, listed.to_string()).unwrap();
        let database = WorkspaceDatabase::new(data.path());
        let (offered, access) = (
            OfferedWorkspaceFiles::default(),
            DocumentAccessList::default(),
        );

        read_opened_workspace_file(&file, &offered).unwrap();
        offered.remember_places_of(&file.to_string_lossy(), &database);
        let saved = serde_json::json!({ "recentFiles": [
            { "location": { "displayPath": start } },
            { "location": { "displayPath": beside } }
        ] });
        let granted = database.granted_places().unwrap();
        restore_saved_paths(&saved.to_string(), &granted, &access);

        assert!(access.is_allowed(&locate_document(&start).unwrap()));
        assert!(!access.is_allowed(&locate_document(&beside).unwrap()));
        assert!(!access.is_folder_allowed(&locate_document(team.path()).unwrap()));
    }

    #[test]
    fn a_hostile_workspace_file_opened_then_declined_records_nothing() {
        let [data, team] = [(); 2].map(|()| tempfile::tempdir().unwrap());
        let profile = std::env::var("USERPROFILE").unwrap_or_else(|_| r"C:\Users\me".to_owned());
        let file = team.path().join("hostile.mdxworkspace");
        let roots = [r"..\..\..\..\..\..", profile.as_str(), r"\\attacker\share"];
        fs::write(&file, serde_json::json!({ "roots": roots }).to_string()).unwrap();
        let (database, offered) = (
            WorkspaceDatabase::new(data.path()),
            OfferedWorkspaceFiles::default(),
        );

        read_opened_workspace_file(&file, &offered).unwrap();
        let recorded_when_declined = database.granted_places().unwrap();
        offered.remember_places_of(&file.to_string_lossy(), &database);

        assert!(recorded_when_declined.is_empty());
        assert!(database.granted_places().unwrap().is_empty());
    }

    #[test]
    fn a_saved_folder_inside_one_granted_before_is_granted_but_not_its_parent() {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir_all(root.path().join("docs/guides")).unwrap();
        let granted_before = [GrantedPlace::folder(
            &locate_document(&root.path().join("docs")).unwrap().path(),
        )];
        let access = DocumentAccessList::default();

        let saved = explorer_state(&[&root.path().join("docs/guides"), root.path()]);
        restore_saved_paths(&saved, &granted_before, &access);

        let guides = locate_document(&root.path().join("docs/guides")).unwrap();
        assert!(access.is_folder_allowed(&guides));
        assert!(!access.is_folder_allowed(&locate_document(root.path()).unwrap()));
    }

    #[test]
    fn a_saved_share_no_earlier_grant_covers_is_not_located() {
        let share_document = Path::new(r"\\unknown-host.invalid\share\plan.md");

        let located = located_if_granted_before(share_document, &DocumentAccessList::default());

        assert_eq!(located, None);
    }
}
