use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::commands::documents::{run_blocking, validated_path};
use crate::documents::{
    DocumentAccessList, DocumentError, DocumentLocation, canonical_key_of, lexical_key,
    locate_document,
};
use crate::notes_location::{
    DEFAULT_NOTES_FOLDER_NAME, NotesFolderInspection, canonical_folder, inspect_folder,
    is_refused_place, mark_location, one_drive_folders, read_marker,
};
use crate::storage::WorkspaceId;
use crate::ui_test_identity::{
    DOCUMENTS_FOLDER_VARIABLE, is_ui_test_identity, isolated_folder, ui_test_variable,
};

fn documents_folder(app: &AppHandle) -> Option<PathBuf> {
    let identifier = &app.config().identifier;
    if is_ui_test_identity(identifier) {
        let real_documents = app.path().document_dir().ok();
        let real_folders: Vec<&Path> = real_documents.iter().map(PathBuf::as_path).collect();
        let requested = ui_test_variable(identifier, DOCUMENTS_FOLDER_VARIABLE);
        return isolated_folder(identifier, requested, &real_folders)
            .ok()
            .flatten();
    }
    app.path().document_dir().ok()
}

/// Documents follows a redirected or OneDrive-backed folder; the sync roots only decide a notice.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownFolders {
    documents: Option<String>,
    synced_folders: Vec<String>,
}

#[tauri::command]
pub fn known_folders(app: AppHandle) -> KnownFolders {
    KnownFolders {
        documents: documents_folder(&app).map(|folder| folder.to_string_lossy().into_owned()),
        synced_folders: one_drive_folders(|name| std::env::var_os(name)),
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedNotesLocation {
    location: DocumentLocation,
    location_id: String,
    /// The folder already was a Notes location, so its own id is kept.
    is_existing: bool,
}

/// Makes a folder a Notes location and lets the window read it. A new folder is made only at the
/// default place in Documents; any other folder must be one the user picked.
#[tauri::command]
pub fn prepare_notes_location(
    path: String,
    location_id: String,
    app: AppHandle,
    access: State<'_, Arc<DocumentAccessList>>,
) -> Result<PreparedNotesLocation, DocumentError> {
    let path = claimable_path(&path, &app, &access)?;
    let location_id =
        WorkspaceId::try_from(location_id).map_err(|_| DocumentError::InvalidRequest)?;
    if is_refused_place(&path, user_folder(&app).as_deref()) {
        return Err(DocumentError::AccessDenied);
    }
    fs::create_dir_all(&path)?;
    let marker = mark_location(&path, location_id.as_str(), now_ms())?;
    grant_claimed_folder(&path, &app, &access)?;
    Ok(PreparedNotesLocation {
        location: locate_document(&path)?,
        is_existing: marker.location_id != location_id.as_str(),
        location_id: marker.location_id,
    })
}

/// What a folder the window may claim holds, so it can ask before using one with files in it. Off
/// the window's thread, since a network or cloud folder can be slow to list.
#[tauri::command]
pub async fn inspect_notes_folder(
    path: String,
    app: AppHandle,
    access: State<'_, Arc<DocumentAccessList>>,
) -> Result<NotesFolderInspection, DocumentError> {
    let access = Arc::clone(&access);
    run_blocking(move || {
        let path = claimable_path(&path, &app, &access)?;
        inspect_folder(&path, user_folder(&app).as_deref())
    })
    .await?
}

pub(crate) fn claimable_path(
    path: &str,
    app: &AppHandle,
    access: &DocumentAccessList,
) -> Result<PathBuf, DocumentError> {
    let path = validated_path(path)?;
    let is_picked = |folder: &Path| is_granted_folder(folder, access);
    if may_claim(&path, documents_folder(app).as_deref(), is_picked) {
        Ok(canonical_folder(&path))
    } else {
        Err(DocumentError::AccessDenied)
    }
}

/// The folder is granted; a path that cannot be a granted one is refused before the disk is asked.
fn is_granted_folder(folder: &Path, access: &DocumentAccessList) -> bool {
    access.check_before_io(folder).is_ok()
        && locate_document(folder).is_ok_and(|location| access.is_folder_allowed(&location))
}

/// Lets the window read a folder it claimed for notes. Only a folder at the default place in Documents
/// is recorded: any other claimable folder is granted already, and recorded only if the user picked it,
/// so a folder a link granted for the session never outlives the session.
pub(crate) fn grant_claimed_folder(
    folder: &Path,
    app: &AppHandle,
    access: &DocumentAccessList,
) -> Result<(), DocumentError> {
    grant_claimed_folder_in(folder, documents_folder(app).as_deref(), access)
}

fn grant_claimed_folder_in(
    folder: &Path,
    documents: Option<&Path>,
    access: &DocumentAccessList,
) -> Result<(), DocumentError> {
    if is_default_place(folder, documents) {
        return access.grant_folder(folder);
    }
    access.grant_folder_for_session(&locate_document(folder)?);
    Ok(())
}

pub(crate) fn user_folder(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .home_dir()
        .ok()
        .map(|folder| canonical_folder(&folder))
}

/// A folder the user picked, or the default place for Notes folders, which may not exist yet.
pub fn may_claim(path: &Path, documents: Option<&Path>, is_picked: impl Fn(&Path) -> bool) -> bool {
    if !path.is_absolute() {
        return false;
    }
    is_default_place(path, documents) || (is_picked(path) && path.is_dir())
}

/// Whether a Notes workspace's folder is there and is still the same location.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LocationCheck {
    Available,
    NotAvailable,
}

/// Looks for the folder and its marker; a missing folder is reported, never created.
#[tauri::command]
pub fn check_notes_location(
    path: String,
    location_id: String,
) -> Result<LocationCheck, DocumentError> {
    let path = validated_path(&path)?;
    if lexical_key(&path).is_none() {
        return Ok(LocationCheck::NotAvailable);
    }
    Ok(location_check(&path, &location_id))
}

pub fn location_check(path: &Path, location_id: &str) -> LocationCheck {
    let is_same_location = path.is_dir()
        && read_marker(path)
            .is_ok_and(|marker| marker.is_some_and(|marker| marker.location_id == location_id));
    if is_same_location {
        LocationCheck::Available
    } else {
        LocationCheck::NotAvailable
    }
}

/// A folder the user picked to find a moved Notes folder; refused unless its marker has the same id.
#[tauri::command]
pub fn locate_notes_location(
    path: String,
    location_id: String,
    access: State<'_, Arc<DocumentAccessList>>,
) -> Result<Option<DocumentLocation>, DocumentError> {
    let path = validated_path(&path)?;
    access.check_before_io(&path)?;
    let location = locate_document(&path)?;
    if !access.is_folder_allowed(&location) {
        return Err(DocumentError::AccessDenied);
    }
    Ok((location_check(&path, &location_id) == LocationCheck::Available).then_some(location))
}

fn is_default_place(path: &Path, documents: Option<&Path>) -> bool {
    let (Some(parent), Some(documents), Some(name)) = (path.parent(), documents, path.file_name())
    else {
        return false;
    };
    canonical_key_of(&parent.to_string_lossy()) == canonical_key_of(&documents.to_string_lossy())
        && name
            .to_string_lossy()
            .starts_with(DEFAULT_NOTES_FOLDER_NAME)
}

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|elapsed| u64::try_from(elapsed.as_millis()).ok())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    const DOCUMENTS: &str = r"C:\Users\Ana\Documents";

    fn recording_access() -> (
        DocumentAccessList,
        Arc<std::sync::Mutex<Vec<crate::documents::GrantedPlace>>>,
    ) {
        let recorded = Arc::new(std::sync::Mutex::new(Vec::new()));
        let sink = Arc::clone(&recorded);
        let access = DocumentAccessList::default();
        access.record_grants_with(crate::documents::GrantRecorder::new(move |place| {
            sink.lock().unwrap().push(place.clone());
        }));
        (access, recorded)
    }

    #[test]
    fn a_folder_a_link_granted_for_the_session_is_claimed_without_being_recorded() {
        let [documents, finance] = [(); 2].map(|()| tempfile::tempdir().unwrap());
        fs::write(finance.path().join("budget.md"), "#").unwrap();
        let (access, recorded) = recording_access();
        let linked = locate_document(&finance.path().join("budget.md")).unwrap();
        access.grant_document_for_session(&linked);
        let folder = canonical_folder(finance.path());

        grant_claimed_folder_in(&folder, Some(documents.path()), &access).unwrap();

        assert!(access.is_folder_allowed(&locate_document(&folder).unwrap()));
        assert!(recorded.lock().unwrap().is_empty());
    }

    #[test]
    fn a_new_folder_at_the_default_place_is_recorded() {
        let documents = tempfile::tempdir().unwrap();
        let documents_path = canonical_folder(documents.path());
        let notes = documents_path.join(DEFAULT_NOTES_FOLDER_NAME);
        fs::create_dir(&notes).unwrap();
        let (access, recorded) = recording_access();

        grant_claimed_folder_in(&notes, Some(&documents_path), &access).unwrap();

        assert_eq!(
            *recorded.lock().unwrap(),
            [crate::documents::GrantedPlace::folder(&notes)]
        );
    }

    #[test]
    fn a_missing_path_reports_not_available_without_creating_it() {
        let folder = tempfile::tempdir().unwrap();
        let missing = folder.path().join("MDX Notes");

        assert_eq!(
            location_check(&missing, "location-1"),
            LocationCheck::NotAvailable
        );
        assert!(!missing.exists());
    }

    #[test]
    fn the_same_location_is_available_and_another_id_is_not() {
        let folder = tempfile::tempdir().unwrap();
        mark_location(folder.path(), "location-1", 1).unwrap();

        assert_eq!(
            location_check(folder.path(), "location-1"),
            LocationCheck::Available
        );
        assert_eq!(
            location_check(folder.path(), "location-2"),
            LocationCheck::NotAvailable
        );
    }

    #[test]
    fn a_folder_without_its_marker_is_not_available() {
        let folder = tempfile::tempdir().unwrap();

        assert_eq!(
            location_check(folder.path(), "location-1"),
            LocationCheck::NotAvailable
        );
    }

    #[test]
    fn may_make_the_default_folder_in_documents() {
        let documents = Some(Path::new(DOCUMENTS));

        assert!(may_claim(
            Path::new(r"C:\Users\Ana\Documents\MDX Notes"),
            documents,
            |_| false
        ));
        assert!(may_claim(
            Path::new(r"c:\users\ana\documents\MDX Notes - Work"),
            documents,
            |_| false
        ));
    }

    #[test]
    fn refuses_other_places_the_user_did_not_pick() {
        let documents = Some(Path::new(DOCUMENTS));

        assert!(!may_claim(
            Path::new(r"C:\Windows\MDX Notes"),
            documents,
            |_| false
        ));
        assert!(!may_claim(
            Path::new(r"C:\Users\Ana\Documents\Other"),
            documents,
            |_| false
        ));
        assert!(!may_claim(Path::new(r"MDX Notes"), documents, |_| true));
    }

    #[cfg(windows)]
    #[test]
    fn a_share_nobody_granted_is_not_claimed_and_not_checked() {
        let share = Path::new(r"\\mdx-unreachable.invalid\share\Notes");

        assert!(!is_granted_folder(share, &DocumentAccessList::default()));
        assert!(!may_claim(share, None, |folder| is_granted_folder(
            folder,
            &DocumentAccessList::default()
        )));
        for path in [r"\\.\pipe\mdx", r"C:Notes", "Notes"] {
            assert_eq!(
                check_notes_location(path.to_owned(), "location-1".to_owned()),
                Ok(LocationCheck::NotAvailable),
                "{path}"
            );
        }
    }

    #[test]
    fn accepts_an_existing_folder_the_user_picked() {
        let folder = tempfile::tempdir().unwrap();

        assert!(may_claim(folder.path(), None, |_| true));
        assert!(!may_claim(folder.path(), None, |_| false));
        assert!(!may_claim(&folder.path().join("missing"), None, |_| true));
    }
}
