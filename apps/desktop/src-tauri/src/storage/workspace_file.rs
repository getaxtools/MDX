use std::collections::VecDeque;
use std::fs;
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::{Mutex, PoisonError};

use serde::Serialize;
use serde_json::Value;

use super::WorkspaceDatabase;
use crate::documents::{DocumentError, GrantedPlace, MAX_PLACES_PER_FILE, canonical_key_of};

/// A definition is small, so anything larger is not one.
pub const MAX_WORKSPACE_FILE_BYTES: u64 = 1024 * 1024;
pub const WORKSPACE_FILE_EXTENSION: &str = "mdxworkspace";

/// A workspace file as the webview reads it: the core resolves relative paths against `folder`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileContents {
    pub path: String,
    pub folder: String,
    pub text: String,
}

/// The place the user chose in the save dialog, kept until the export is written there.
#[derive(Debug, Default)]
pub struct PendingWorkspaceExport(Mutex<Option<PathBuf>>);

impl PendingWorkspaceExport {
    pub fn remember(&self, path: PathBuf) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = Some(path);
    }

    /// The chosen place, once: a second write needs a new choice.
    pub fn take(&self) -> Option<PathBuf> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner).take()
    }
}

pub fn is_workspace_file_path(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case(WORKSPACE_FILE_EXTENSION))
}

/// Reads a workspace file, refusing anything too large or not text; nothing is granted by reading it.
pub fn read_workspace_file(path: &Path) -> Result<WorkspaceFileContents, DocumentError> {
    if fs::metadata(path)?.len() > MAX_WORKSPACE_FILE_BYTES {
        return Err(DocumentError::TooLarge);
    }
    let text = String::from_utf8(fs::read(path)?).map_err(|_| DocumentError::Unreadable)?;
    let folder = path
        .parent()
        .map(|folder| folder.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(WorkspaceFileContents {
        path: path.to_string_lossy().into_owned(),
        folder,
        text,
    })
}

/// Workspace files offered at once; opening one more forgets the one offered first.
const MAX_OFFERED_WORKSPACE_FILES: usize = 16;

/// The places of the workspace files the user opened in this session, kept until a workspace made from
/// one is saved; a file the user declines leaves nothing recorded.
#[derive(Debug, Default)]
pub struct OfferedWorkspaceFiles(Mutex<VecDeque<(String, Vec<GrantedPlace>)>>);

impl OfferedWorkspaceFiles {
    pub fn offer(&self, contents: &WorkspaceFileContents) {
        let key = canonical_key_of(&contents.path);
        let mut offered = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        offered.retain(|(offered_key, _)| *offered_key != key);
        if offered.len() == MAX_OFFERED_WORKSPACE_FILES {
            offered.pop_front();
        }
        offered.push_back((key, places_listed_in(contents)));
    }

    /// Records, once, the places of the opened file a saved workspace names as its source.
    pub fn remember_places_of(&self, source_file: &str, database: &WorkspaceDatabase) {
        let key = canonical_key_of(source_file);
        let mut offered = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let Some(index) = offered
            .iter()
            .position(|(offered_key, _)| *offered_key == key)
        else {
            return;
        };
        let places = offered.remove(index).map(|(_, places)| places);
        drop(offered);
        if let Some(places) = places {
            let _ = database.remember_listed_places(&places);
        }
    }
}

/// The roots and favourites a workspace file lists, as places to grant, leaving out any a file may
/// not list and any beyond the first `MAX_PLACES_PER_FILE`.
pub fn places_listed_in(contents: &WorkspaceFileContents) -> Vec<GrantedPlace> {
    let Ok(file) = serde_json::from_str::<Value>(&contents.text) else {
        return Vec::new();
    };
    let folder = Path::new(&contents.folder);
    let entries = |name: &str| file.get(name).and_then(Value::as_array).cloned();
    let roots = entries("roots").into_iter().flatten().filter_map(|root| {
        let path = resolved_from(folder, root.as_str()?)?;
        Some(GrantedPlace::folder(&path))
    });
    let favourites = entries("favourites")
        .into_iter()
        .flatten()
        .filter(|favourite| favourite.get("web").is_none())
        .filter_map(|favourite| {
            let path = resolved_from(folder, favourite.get("path")?.as_str()?)?;
            match favourite.get("kind")?.as_str()? {
                "folder" => Some(GrantedPlace::folder(&path)),
                // Alone, not with its folder: the confirmation lists only the file.
                "file" => Some(GrantedPlace::document(&path)),
                _ => None,
            }
        });
    roots
        .chain(favourites)
        .filter(GrantedPlace::is_listable)
        .take(MAX_PLACES_PER_FILE)
        .collect()
}

/// A written path made absolute against the file's folder, with `.` and `..` worked out as text. The
/// confirmation resolves with the same rules, so that both name the same place.
fn resolved_from(folder: &Path, written: &str) -> Option<PathBuf> {
    // A long-form path keeps `/` as part of a name, so the separators are made Windows ones first.
    let written = if cfg!(windows) {
        written.replace('/', "\\")
    } else {
        written.to_owned()
    };
    if !is_written_form_accepted(Path::new(&written)) {
        return None;
    }
    let joined = folder.join(&written);
    let mut resolved = PathBuf::new();
    for component in joined.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                resolved.pop();
            }
            other => resolved.push(other),
        }
    }
    resolved.is_absolute().then_some(resolved)
}

/// Refuses a path rooted without a drive, a drive-relative or device path, and a stream name.
fn is_written_form_accepted(written: &Path) -> bool {
    written.components().all(|component| match component {
        Component::Prefix(prefix) => match prefix.kind() {
            Prefix::Disk(_) => written.is_absolute(),
            // Rust treats the long form as rooted even without the separator after the drive.
            Prefix::VerbatimDisk(_) => written.as_os_str().len() > prefix.as_os_str().len(),
            Prefix::UNC(server, share) | Prefix::VerbatimUNC(server, share) => {
                !server.is_empty() && !share.is_empty()
            }
            _ => false,
        },
        Component::RootDir => written.is_absolute(),
        Component::Normal(name) => !name.to_string_lossy().contains(':'),
        Component::CurDir | Component::ParentDir => true,
    })
}

/// Checks the webview sent a JSON document small enough to be a workspace file.
pub fn validated_workspace_json(contents: &str) -> Result<&str, DocumentError> {
    let is_small =
        u64::try_from(contents.len()).is_ok_and(|length| length <= MAX_WORKSPACE_FILE_BYTES);
    if is_small && serde_json::from_str::<serde_json::Value>(contents).is_ok() {
        Ok(contents)
    } else {
        Err(DocumentError::InvalidRequest)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn resolves_written_paths_as_the_confirmation_lists_them() {
        let table: Value = serde_json::from_str(include_str!(
            "../../../../../tests/fixtures/workspace-paths.json"
        ))
        .unwrap();
        let folder = Path::new(table["folder"].as_str().unwrap());

        for case in table["cases"].as_array().unwrap() {
            let written = case["written"].as_str().unwrap();
            let expected = case["resolved"].as_str().map(PathBuf::from);

            assert_eq!(resolved_from(folder, written), expected, "{written}");
        }
    }

    #[test]
    fn reads_a_workspace_file_with_its_folder() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("handbook.mdxworkspace");
        fs::write(&path, r#"{"format":"mdx-workspace"}"#).unwrap();

        let contents = read_workspace_file(&path).unwrap();

        assert_eq!(contents.text, r#"{"format":"mdx-workspace"}"#);
        assert_eq!(PathBuf::from(&contents.folder), folder.path());
    }

    #[test]
    fn refuses_a_file_larger_than_1_mb_or_not_text() {
        let folder = tempfile::tempdir().unwrap();
        let large = folder.path().join("large.mdxworkspace");
        let size = usize::try_from(MAX_WORKSPACE_FILE_BYTES).unwrap() + 1;
        fs::write(&large, vec![b' '; size]).unwrap();
        let binary = folder.path().join("binary.mdxworkspace");
        fs::write(&binary, [0xFF, 0xFE, 0x00]).unwrap();

        assert_eq!(read_workspace_file(&large), Err(DocumentError::TooLarge));
        assert_eq!(read_workspace_file(&binary), Err(DocumentError::Unreadable));
    }

    #[test]
    fn accepts_only_small_json_from_the_webview() {
        let oversized = format!(
            "\"{}\"",
            "a".repeat(usize::try_from(MAX_WORKSPACE_FILE_BYTES).unwrap())
        );

        assert!(validated_workspace_json("{}").is_ok());
        assert_eq!(
            validated_workspace_json("not json"),
            Err(DocumentError::InvalidRequest)
        );
        assert_eq!(
            validated_workspace_json(&oversized),
            Err(DocumentError::InvalidRequest)
        );
    }

    #[test]
    fn lists_the_roots_and_favourites_of_a_workspace_file_resolved_against_its_folder() {
        let contents = WorkspaceFileContents {
            path: r"D:\team\handbook.mdxworkspace".to_owned(),
            folder: r"D:\team".to_owned(),
            text: serde_json::json!({
                "format": "mdx-workspace",
                "roots": ["guides", "../shared/./specs", r"E:\archive", 7],
                "favourites": [
                    { "kind": "file", "path": "guides/start.md" },
                    { "kind": "folder", "path": "notes" },
                    { "kind": "link", "path": "elsewhere" }
                ]
            })
            .to_string(),
        };

        let places = places_listed_in(&contents);

        let folder = |path: &str| GrantedPlace::folder(Path::new(path));
        assert_eq!(
            places,
            [
                folder(r"D:\team\guides"),
                folder(r"D:\shared\specs"),
                folder(r"E:\archive"),
                GrantedPlace::document(Path::new(r"D:\team\guides\start.md")),
                folder(r"D:\team\notes"),
            ]
        );
    }

    #[test]
    fn a_favourite_with_a_web_field_grants_no_place_even_with_a_path() {
        let contents = WorkspaceFileContents {
            path: r"D:\team\handbook.mdxworkspace".to_owned(),
            folder: r"D:\team".to_owned(),
            text: serde_json::json!({
                "format": "mdx-workspace",
                "favourites": [
                    { "kind": "file", "web": "https://example.com/a.md", "path": "guides/start.md" },
                    { "kind": "folder", "web": "https://example.com/b", "path": "notes" },
                    { "kind": "folder", "web": null, "path": "private" }
                ]
            })
            .to_string(),
        };

        assert!(places_listed_in(&contents).is_empty());
    }

    #[test]
    fn a_file_that_is_not_json_lists_no_places() {
        let contents = WorkspaceFileContents {
            path: r"D:\team\broken.mdxworkspace".to_owned(),
            folder: r"D:\team".to_owned(),
            text: "{ roots".to_owned(),
        };

        assert!(places_listed_in(&contents).is_empty());
    }

    #[test]
    fn only_the_last_16_opened_workspace_files_stay_offered() {
        let data = tempfile::tempdir().unwrap();
        let database = WorkspaceDatabase::new(data.path());
        let offered = OfferedWorkspaceFiles::default();
        let file = |index: usize| WorkspaceFileContents {
            path: format!(r"D:\team\file-{index}.mdxworkspace"),
            folder: r"D:\team".to_owned(),
            text: format!(r#"{{"roots":["root-{index}"]}}"#),
        };

        for index in 0..=MAX_OFFERED_WORKSPACE_FILES {
            offered.offer(&file(index));
        }
        offered.remember_places_of(&file(0).path, &database);
        offered.remember_places_of(&file(1).path, &database);

        assert_eq!(
            database.granted_places().unwrap(),
            [GrantedPlace::folder(Path::new(r"D:\team\root-1"))]
        );
    }

    #[test]
    fn a_chosen_place_is_used_once() {
        let pending = PendingWorkspaceExport::default();
        pending.remember(PathBuf::from(r"D:\team\handbook.mdxworkspace"));

        assert!(pending.take().is_some());
        assert_eq!(pending.take(), None);
    }

    #[test]
    fn recognizes_workspace_files_by_extension() {
        assert!(is_workspace_file_path(Path::new(
            r"D:\team\Handbook.MDXWORKSPACE"
        )));
        assert!(!is_workspace_file_path(Path::new(r"D:\team\guide.md")));
    }
}
