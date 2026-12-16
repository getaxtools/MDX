use std::path::Path;
use std::sync::Arc;

use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

use crate::documents::{
    DocumentAccessList, DocumentError, GrantedPlace, MAX_PLACES_PER_FILE, locate_document,
    validated_file_name, write_text_atomically,
};
use crate::storage::{
    FAVOURITES_FILE_EXTENSION, WorkspaceDatabase, read_favourites_file, saved_document_paths,
    validated_favourites_json, with_json_extension,
};

/// Asks where to save the exported favourites; returns the saved path, or `None` on cancel.
#[tauri::command]
pub async fn export_favourites(
    contents: String,
    suggested_file_name: String,
    app: AppHandle,
    access: State<'_, Arc<DocumentAccessList>>,
) -> Result<Option<String>, DocumentError> {
    let access = Arc::clone(&access);
    tauri::async_runtime::spawn_blocking(move || {
        validated_favourites_json(&contents)?;
        let file_name = validated_file_name(&suggested_file_name)?;
        let Some(chosen) = app
            .dialog()
            .file()
            .add_filter("JSON", &[FAVOURITES_FILE_EXTENSION])
            .set_file_name(file_name)
            .blocking_save_file()
            .and_then(|file| file.into_path().ok())
        else {
            return Ok(None);
        };
        let destination = with_json_extension(chosen);
        access.check_writable_destination(&destination)?;
        write_text_atomically(&destination, &contents)?;
        Ok(Some(destination.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|_| DocumentError::Unreadable)?
}

/// Asks for an exported favourites file and returns its text, allowing the app to open the
/// documents it lists, because choosing the file is the user's consent; `None` on cancel.
#[tauri::command]
pub async fn import_favourites(
    app: AppHandle,
    access: State<'_, Arc<DocumentAccessList>>,
) -> Result<Option<String>, DocumentError> {
    let access = Arc::clone(&access);
    tauri::async_runtime::spawn_blocking(move || {
        let Some(chosen) = app
            .dialog()
            .file()
            .add_filter("JSON", &[FAVOURITES_FILE_EXTENSION])
            .blocking_pick_file()
            .and_then(|file| file.into_path().ok())
        else {
            return Ok(None);
        };
        let contents = read_favourites_file(&chosen)?;
        let places = grant_listed_places(&contents, &access);
        let _ = app
            .state::<WorkspaceDatabase>()
            .remember_listed_places(&places);
        Ok(Some(contents))
    })
    .await
    .map_err(|_| DocumentError::Unreadable)?
}

/// Grants for this session the first places the file lists that a file may list, and returns them to
/// be recorded apart from the places the user opened one by one.
fn grant_listed_places(contents: &str, access: &DocumentAccessList) -> Vec<GrantedPlace> {
    let paths = saved_document_paths(contents);
    let documents = paths
        .documents
        .iter()
        .filter(|document| GrantedPlace::of_document(document).is_listable())
        .filter_map(|document| grant_listed_document(document, access));
    let folders = paths
        .folders
        .iter()
        .filter(|folder| GrantedPlace::folder(folder).is_listable())
        .filter_map(|folder| grant_listed_folder(folder, access));
    documents.chain(folders).take(MAX_PLACES_PER_FILE).collect()
}

/// Checked again once resolved, since a link on the way may lead to a place a file may not list.
fn grant_listed_document(document: &Path, access: &DocumentAccessList) -> Option<GrantedPlace> {
    let location = locate_document(document).ok()?;
    let place = GrantedPlace::of_document(&location.path());
    place.is_listable().then(|| {
        access.grant_document_for_session(&location);
        place
    })
}

fn grant_listed_folder(folder: &Path, access: &DocumentAccessList) -> Option<GrantedPlace> {
    let location = locate_document(folder).ok()?;
    let place = GrantedPlace::folder(&location.path());
    place.is_listable().then(|| {
        access.grant_folder_for_session(&location);
        place
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_the_documents_and_folders_an_imported_file_lists() {
        let folder = tempfile::tempdir().unwrap();
        let document = folder.path().join("notes").join("a.md");
        let specs = folder.path().join("specs");
        std::fs::create_dir_all(document.parent().unwrap()).unwrap();
        std::fs::create_dir(&specs).unwrap();
        std::fs::write(&document, "# A").unwrap();
        let contents = serde_json::json!({
            "format": "mdx-favourites",
            "favourites": [
                { "location": { "displayPath": document }, "kind": "file" },
                { "location": { "displayPath": specs }, "kind": "folder" }
            ]
        })
        .to_string();
        let access = DocumentAccessList::default();

        let places = grant_listed_places(&contents, &access);

        let located = crate::documents::locate_document(&document).unwrap();
        let specs_location = crate::documents::locate_document(&specs).unwrap();
        assert!(access.is_allowed(&located));
        assert!(access.is_folder_allowed(&specs_location));
        assert_eq!(places.len(), 2);
    }

    #[test]
    fn an_imported_file_never_grants_a_drive_root_or_a_share() {
        let contents = serde_json::json!({
            "format": "mdx-favourites",
            "favourites": [
                { "location": { "displayPath": r"C:\" }, "kind": "folder" },
                { "location": { "displayPath": r"\attacker\share" }, "kind": "folder" }
            ]
        })
        .to_string();
        let access = DocumentAccessList::default();

        let places = grant_listed_places(&contents, &access);

        assert!(places.is_empty());
        let drive_root = crate::documents::locate_document(Path::new(r"C:\")).unwrap();
        assert!(!access.is_folder_allowed(&drive_root));
    }
}
