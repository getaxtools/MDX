use std::path::PathBuf;

use serde_json::Value;

use crate::documents::GrantedPlace;

#[derive(Debug, Default, PartialEq, Eq)]
pub struct SavedDocumentPaths {
    pub documents: Vec<PathBuf>,
    pub folders: Vec<PathBuf>,
}

impl SavedDocumentPaths {
    /// The places granting these paths grants: each folder, and each document's folder or the document.
    pub fn granted_places(&self) -> Vec<GrantedPlace> {
        let documents = self
            .documents
            .iter()
            .map(|document| GrantedPlace::of_document(document));
        let folders = self
            .folders
            .iter()
            .map(|folder| GrantedPlace::folder(folder));
        documents.chain(folders).collect()
    }
}

pub fn saved_document_paths(state_json: &str) -> SavedDocumentPaths {
    let Ok(state) = serde_json::from_str::<Value>(state_json) else {
        return SavedDocumentPaths::default();
    };
    let tabs = state.pointer("/tabs/tabs");
    let recent_files = state.get("recentFiles");
    let favourites = state.get("favourites");

    let mut paths = SavedDocumentPaths::default();
    for entry in [tabs, recent_files, favourites]
        .into_iter()
        .flatten()
        .filter_map(Value::as_array)
        .flatten()
    {
        let Some(display_path) = entry
            .pointer("/location/displayPath")
            .and_then(Value::as_str)
        else {
            continue;
        };
        let is_folder = entry.get("kind").and_then(Value::as_str) == Some("folder");
        let target = if is_folder {
            &mut paths.folders
        } else {
            &mut paths.documents
        };
        target.push(PathBuf::from(display_path));
    }
    paths.folders.extend(explorer_folder_paths(&state));
    paths
}

fn explorer_folder_paths(state: &Value) -> impl Iterator<Item = PathBuf> + '_ {
    state
        .get("explorerFolders")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|folder| folder.get("displayPath").and_then(Value::as_str))
        .map(PathBuf::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collects_documents_and_folders_from_tabs_recent_files_and_favourites() {
        let state = r#"{
            "schemaVersion": 1,
            "tabs": { "tabs": [{ "location": { "displayPath": "C:/docs/a.md" } }] },
            "recentFiles": [{ "location": { "displayPath": "C:/docs/b.md" } }],
            "favourites": [
                { "location": { "displayPath": "C:/specs" }, "kind": "folder" },
                { "location": { "displayPath": "C:/notes/c.md" }, "kind": "file" }
            ]
        }"#;

        let paths = saved_document_paths(state);

        assert_eq!(
            paths.documents,
            vec![
                PathBuf::from("C:/docs/a.md"),
                PathBuf::from("C:/docs/b.md"),
                PathBuf::from("C:/notes/c.md")
            ]
        );
        assert_eq!(paths.folders, vec![PathBuf::from("C:/specs")]);
    }

    #[test]
    fn a_saved_document_stands_for_its_folder_and_a_saved_folder_for_itself() {
        let state = r#"{
            "recentFiles": [{ "location": { "displayPath": "C:/docs/b.md" } }],
            "explorerFolders": [{ "displayPath": "D:/notes" }]
        }"#;

        let places = saved_document_paths(state).granted_places();

        assert_eq!(
            places,
            [
                GrantedPlace::folder(&PathBuf::from("C:/docs")),
                GrantedPlace::folder(&PathBuf::from("D:/notes"))
            ]
        );
    }

    #[test]
    fn collects_the_folders_opened_in_the_explorer() {
        let state = r#"{
            "explorerFolders": [{ "displayPath": "D:/notes" }, { "displayPath": 3 }, "text"]
        }"#;

        let paths = saved_document_paths(state);

        assert_eq!(paths.folders, vec![PathBuf::from("D:/notes")]);
        assert!(paths.documents.is_empty());
    }

    #[test]
    fn ignores_malformed_entries() {
        let state = r#"{ "recentFiles": [{ "location": {} }, "text", { "location": { "displayPath": 7 } }] }"#;

        assert_eq!(saved_document_paths(state), SavedDocumentPaths::default());
    }

    #[test]
    fn returns_nothing_for_invalid_json() {
        assert_eq!(
            saved_document_paths("{ broken"),
            SavedDocumentPaths::default()
        );
    }
}
