use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use tauri::{App, AppHandle, Emitter, Manager, Runtime};

use crate::app_windows::OpenWindows;
use crate::attachments::DroppedImages;
use crate::commands::app_windows::StartupWorkspaceNotice;
use crate::commands::notes_move::NotesMoves;
use crate::commands::notes_transfer::{NotesImports, PendingImportSource};
use crate::commands::protected_lock_requests::LockRequests;
use crate::commands::protected_notes::ProtectedNotes;
use crate::commands::remote_documents::OfflineCopies;
use crate::commands::spec_project_link::LinkQuestions;
use crate::documents::{DocumentAccessList, GrantRecorder};
use crate::live_reload::{
    DOCUMENTS_CHANGED_EVENT, DocumentWatcher, FOLDERS_CHANGED_EVENT, FolderWatcher,
    SPEC_PROJECTS_CHANGED_EVENT, SpecProjectWatcher, WatchedFolder, WatchedSpecTree,
    WindowWatchSets,
};
use crate::notes_index::NotesIndexes;
use crate::open_requests::{
    StartupAddresses, StartupDocuments, StartupWorkspaceFile, are_outside_addresses_offered,
    grant_documents, markdown_paths_from_arguments, web_addresses_from_arguments,
    workspace_file_from_arguments,
};
use crate::organisation_policies::{PolicySnapshot, read_system_policies, with_ui_test_policy};
use crate::protected_clipboard::{ProtectedClipboard, SystemClipboard};
use crate::protected_idle_lock::ProtectedIdleLock;
use crate::remote_documents::{OpenWebTabs, RemoteCache, RemoteRequests, fetcher_for_app};
use crate::secrets::device_secret_store;
use crate::storage::{
    AppStateStore, OfferedWorkspaceFiles, PendingWorkspaceExport, WorkspaceDatabase,
};
use crate::ui_test_identity::{
    DATA_FOLDER_VARIABLE, DOCUMENTS_FOLDER_VARIABLE, TURN_OFF_WEB_DOCUMENTS_VARIABLE,
    isolated_folder, ui_test_variable,
};

const NOTES_INDEX_FOLDER_NAME: &str = "notes-index";
/// What this PC last saw of each protected section, kept apart from the sections themselves.
const PROTECTED_SECTION_RECORDS_FILE: &str = "protected-sections.json";
const NOTES_MOVES_FOLDER_NAME: &str = "notes-moves";
const CACHE_FOLDER_NAME: &str = "Cache";
const REMOTE_CACHE_FOLDER_NAME: &str = "remote";

pub fn initialize(app: &App) -> Result<(), Box<dyn std::error::Error>> {
    check_documents_override(app)?;
    let data_folder = data_folder(app)?;
    let store = AppStateStore::new(&data_folder);
    app.manage(WorkspaceDatabase::new(&data_folder));
    let access = Arc::new(DocumentAccessList::default());
    access.record_grants_with(grants_remembered_in_the_database(app.handle().clone()));

    let arguments: Vec<String> = std::env::args().collect();
    let working_folder = std::env::current_dir().unwrap_or_default();
    let startup_paths = markdown_paths_from_arguments(&arguments, &working_folder);
    let startup_documents = StartupDocuments::new(grant_documents(&startup_paths, &access));
    let startup_workspace_file =
        StartupWorkspaceFile::new(workspace_file_from_arguments(&arguments, &working_folder));

    app.manage(store);
    app.manage(PendingWorkspaceExport::default());
    app.manage(OfferedWorkspaceFiles::default());
    app.manage(access);
    app.manage(startup_documents);
    app.manage(startup_workspace_file);
    app.manage(Arc::new(DroppedImages::default()));
    app.manage(Arc::new(LinkQuestions::default()));
    manage_watchers(app);
    app.manage(Arc::new(NotesIndexes::new(notes_index_folder(app)?)));
    app.manage(notes_moves(
        &data_folder,
        &app.state::<Arc<DocumentAccessList>>(),
    ));
    app.manage(Arc::new(NotesImports::default()));
    app.manage(Arc::new(PendingImportSource::default()));
    app.manage(Arc::new(OpenWindows::default()));
    let policies = with_ui_test_policy(
        read_system_policies(),
        ui_test_variable(&app.config().identifier, TURN_OFF_WEB_DOCUMENTS_VARIABLE),
    );
    manage_remote_requests(app, &policies, &arguments, &data_folder);
    manage_offline_copies(app, &remote_cache_folder(app)?, &policies);
    manage_protected_notes(app, &data_folder);
    app.manage(StartupWorkspaceNotice::default());
    Ok(())
}

fn manage_watchers(app: &App) {
    app.manage(start_document_watcher(app.handle().clone()));
    app.manage(start_folder_watcher(app.handle().clone()));
    app.manage(start_spec_project_watcher(app.handle().clone()));
    app.manage(WindowWatchSets::<String>::default());
    app.manage(WindowWatchSets::<WatchedFolder>::default());
    app.manage(WindowWatchSets::<WatchedSpecTree>::default());
}

/// A grant that cannot be stored still works for this session; it is only not restored after a restart.
fn grants_remembered_in_the_database(app: AppHandle) -> GrantRecorder {
    GrantRecorder::new(move |place| {
        if let Some(database) = app.try_state::<WorkspaceDatabase>() {
            let _ = database.remember_granted_places(std::slice::from_ref(place));
        }
    })
}

/// Web documents are fetched from the network, or from fixtures in the UI test app only. Addresses
/// the app was started with wait for the window to ask about them; none is fetched before that.
fn manage_remote_requests(
    app: &App,
    policies: &PolicySnapshot,
    arguments: &[String],
    data_folder: &std::path::Path,
) {
    app.manage(Arc::new(RemoteRequests::new(
        fetcher_for_app(&app.config().identifier, data_folder),
        policies,
    )));
    let addresses = if are_outside_addresses_offered(app) {
        web_addresses_from_arguments(arguments)
    } else {
        Vec::new()
    };
    app.manage(StartupAddresses::new(addresses));
}

/// The cache commands and the fetch share one cache, so a fetched copy is the one they read.
fn manage_offline_copies(app: &App, folder: &std::path::Path, policies: &PolicySnapshot) {
    let cache = Arc::new(RemoteCache::new(folder));
    app.manage(Arc::clone(&cache));
    app.manage(OfflineCopies {
        cache,
        open_tabs: OpenWebTabs::default(),
        are_remote_images_blocked: policies.are_remote_images_blocked,
    });
}

fn manage_protected_notes(app: &App, data_folder: &std::path::Path) {
    app.manage(Arc::new(LockRequests::default()));
    app.manage(Arc::new(ProtectedNotes::new(
        device_secret_store(&app.config().identifier),
        data_folder.join(PROTECTED_SECTION_RECORDS_FILE),
    )));
    app.manage(Arc::new(ProtectedIdleLock::new(Instant::now())));
    app.manage(Arc::new(ProtectedClipboard::new(SystemClipboard)));
    #[cfg(windows)]
    app.manage(crate::protected_auto_lock::start(app.handle()));
}

fn notes_moves(data_folder: &std::path::Path, access: &DocumentAccessList) -> Arc<NotesMoves> {
    let moves = NotesMoves::new(data_folder.join(NOTES_MOVES_FOLDER_NAME), Duration::ZERO);
    moves.keep_unfinished_moves_read_only(access);
    Arc::new(moves)
}

/// Each window hears only of the changed documents it watches.
fn start_document_watcher(app: AppHandle) -> DocumentWatcher {
    DocumentWatcher::start(move |display_paths| {
        let shares = app
            .state::<WindowWatchSets<String>>()
            .share_of(&display_paths, String::as_str);
        for (window_label, changed) in shares {
            let _ = app.emit_to(window_label.as_str(), DOCUMENTS_CHANGED_EVENT, changed);
        }
    })
}

/// Each window hears only of the changed folders it shows expanded.
fn start_folder_watcher(app: AppHandle) -> FolderWatcher {
    FolderWatcher::start(move |folder_paths| {
        let shares = app
            .state::<WindowWatchSets<WatchedFolder>>()
            .share_of(&folder_paths, |folder| folder.requested_path.as_str());
        for (window_label, changed) in shares {
            let _ = app.emit_to(window_label.as_str(), FOLDERS_CHANGED_EVENT, changed);
        }
    })
}

/// Each window hears only of the changed project roots its Spec viewer workspace shows.
fn start_spec_project_watcher(app: AppHandle) -> SpecProjectWatcher {
    SpecProjectWatcher::start(move |root_paths| {
        let shares = app
            .state::<WindowWatchSets<WatchedSpecTree>>()
            .share_of(&root_paths, WatchedSpecTree::root);
        for (window_label, changed) in shares {
            let _ = app.emit_to(window_label.as_str(), SPEC_PROJECTS_CHANGED_EVENT, changed);
        }
    })
}

/// Notes indexes are rebuilt from the notes, so they stay on this computer instead of roaming.
fn notes_index_folder(app: &App) -> Result<PathBuf, Box<dyn std::error::Error>> {
    match isolated_data_folder(app)? {
        Some(isolated) => Ok(isolated.join(NOTES_INDEX_FOLDER_NAME)),
        None => Ok(real_notes_index_folder(app)?),
    }
}

fn real_notes_index_folder<R: Runtime>(manager: &impl Manager<R>) -> Result<PathBuf, tauri::Error> {
    Ok(manager
        .path()
        .local_data_dir()?
        .join("getaxtools")
        .join("MDX")
        .join(NOTES_INDEX_FOLDER_NAME))
}

/// Offline copies of web documents are a cache, so they stay on this computer instead of roaming.
fn remote_cache_folder(app: &App) -> Result<PathBuf, Box<dyn std::error::Error>> {
    match isolated_data_folder(app)? {
        Some(isolated) => Ok(isolated
            .join(CACHE_FOLDER_NAME)
            .join(REMOTE_CACHE_FOLDER_NAME)),
        None => Ok(real_remote_cache_folder(app)?),
    }
}

fn real_remote_cache_folder<R: Runtime>(
    manager: &impl Manager<R>,
) -> Result<PathBuf, tauri::Error> {
    Ok(manager
        .path()
        .local_data_dir()?
        .join("getaxtools")
        .join("MDX")
        .join(CACHE_FOLDER_NAME)
        .join(REMOTE_CACHE_FOLDER_NAME))
}

fn real_data_folder<R: Runtime>(manager: &impl Manager<R>) -> Result<PathBuf, tauri::Error> {
    Ok(manager.path().data_dir()?.join("getaxtools").join("MDX"))
}

/// The folders no test may use: the user's data, the notes indexes, the offline copies and
/// Documents.
pub(crate) fn real_app_folders<R: Runtime>(manager: &impl Manager<R>) -> Vec<PathBuf> {
    [
        real_data_folder(manager).ok(),
        real_notes_index_folder(manager).ok(),
        real_remote_cache_folder(manager).ok(),
        manager.path().document_dir().ok(),
    ]
    .into_iter()
    .flatten()
    .collect()
}

/// The UI test app keeps to the folder its test chose and stops if that is missing or unsafe.
fn isolated_data_folder(app: &App) -> Result<Option<PathBuf>, Box<dyn std::error::Error>> {
    let identifier = &app.config().identifier;
    let real_folders = real_app_folders(app);
    let real_paths: Vec<&std::path::Path> = real_folders.iter().map(PathBuf::as_path).collect();
    Ok(isolated_folder(
        identifier,
        ui_test_variable(identifier, DATA_FOLDER_VARIABLE),
        &real_paths,
    )?)
}

/// The Documents override is read later, so a bad one is refused here, at the start.
fn check_documents_override(app: &App) -> Result<(), Box<dyn std::error::Error>> {
    let identifier = &app.config().identifier;
    let real_folders = real_app_folders(app);
    let real_paths: Vec<&std::path::Path> = real_folders.iter().map(PathBuf::as_path).collect();
    isolated_folder(
        identifier,
        ui_test_variable(identifier, DOCUMENTS_FOLDER_VARIABLE),
        &real_paths,
    )?;
    Ok(())
}

fn data_folder(app: &App) -> Result<PathBuf, Box<dyn std::error::Error>> {
    match isolated_data_folder(app)? {
        Some(isolated) => Ok(isolated),
        None => Ok(real_data_folder(app)?),
    }
}
