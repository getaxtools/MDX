use std::collections::HashSet;
use std::path::{MAIN_SEPARATOR, Path, PathBuf};
use std::sync::{Mutex, OnceLock, PoisonError};

use super::{
    DocumentError, DocumentLocation, GrantRecorder, GrantedPlace, GrantedPlaceKind,
    canonical_key_of, is_lexically_inside, lexical_key, locate_document, location_of_resolved_path,
    names_network_location,
};
use crate::notes_location::NOTES_APP_FOLDER;

#[derive(Debug, Default)]
pub struct DocumentAccessList {
    granted_folder_keys: Mutex<Vec<String>>,
    /// Documents granted one by one, where granting their folder would grant too much.
    granted_document_keys: Mutex<HashSet<String>>,
    opened_document_keys: Mutex<HashSet<String>>,
    /// The same grants as their text reads, the form a path is compared in before any disk access.
    lexical_folder_keys: Mutex<Vec<String>>,
    lexical_document_keys: Mutex<HashSet<String>>,
    /// Notes folders being moved: readable, but nothing in them may be written until the move ends.
    read_only_folder_keys: Mutex<HashSet<String>>,
    recorder: OnceLock<GrantRecorder>,
}

impl DocumentAccessList {
    /// The places granted before, to tell which saved paths may be granted again; nothing is recorded.
    pub fn of_granted_places(places: &[GrantedPlace]) -> Self {
        let remembered = Self::default();
        for place in places {
            let location = location_of_resolved_path(&place.path);
            match place.kind {
                GrantedPlaceKind::Folder => remembered.grant_folder_for_session(&location),
                GrantedPlaceKind::Document => {
                    remembered.grant_document_alone_for_session(&location)
                }
            }
        }
        remembered
    }

    /// From now on each grant made for the user is also handed to the recorder; the first one set stays.
    pub fn record_grants_with(&self, recorder: GrantRecorder) {
        let _ = self.recorder.set(recorder);
    }

    pub fn grant_folder(&self, folder: &Path) -> Result<(), DocumentError> {
        let location = locate_document(folder)?;
        self.grant_located_folder(&location);
        Ok(())
    }

    /// Grants a folder already located, by exactly its canonical key.
    pub fn grant_located_folder(&self, folder: &DocumentLocation) {
        self.grant_folder_for_session(folder);
        self.remember(&GrantedPlace::folder(&folder.path()));
    }

    pub fn grant_folder_of(&self, document: &Path) -> Result<DocumentLocation, DocumentError> {
        let location = locate_document(document)?;
        self.grant_located_document(&location);
        Ok(location)
    }

    /// Grants a document the user opened as `grant_document_for_session` does, and records it.
    pub fn grant_located_document(&self, document: &DocumentLocation) {
        self.grant_document_for_session(document);
        self.remember(&GrantedPlace::of_document(&document.path()));
    }

    /// Grants the folder of a document already located, by its canonical key; when that folder is a
    /// drive root, the user's profile folder or a folder holding it, only the document is granted.
    /// Nothing is recorded, so a restart does not grant it again.
    pub fn grant_document_for_session(&self, document: &DocumentLocation) {
        match document.path().parent() {
            Some(folder) if !is_too_broad_to_grant(folder) => {
                self.grant_folder_key(canonical_key_of(&folder.to_string_lossy()), folder);
            }
            _ => self.grant_document_alone_for_session(document),
        }
    }

    /// Grants a folder without recording it, as when restoring one granted in an earlier session.
    pub fn grant_folder_for_session(&self, folder: &DocumentLocation) {
        self.grant_folder_key(folder.canonical_key.clone(), &folder.path());
    }

    /// Grants a document alone without recording it, as when restoring one granted in an earlier session.
    pub fn grant_document_alone_for_session(&self, document: &DocumentLocation) {
        if let Some(key) = lexical_key(&document.path()) {
            self.lexical_document_keys
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .insert(key);
        }
        self.granted_document_keys
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(document.canonical_key.clone());
    }

    fn remember(&self, place: &GrantedPlace) {
        if let Some(recorder) = self.recorder.get() {
            recorder.remember(place);
        }
    }

    pub fn is_allowed(&self, location: &DocumentLocation) -> bool {
        if is_inside_notes_app_folder(location) {
            return false;
        }
        let is_granted_alone = self
            .granted_document_keys
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .contains(&location.canonical_key);
        is_granted_alone
            || self
                .granted_folder_keys
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .iter()
                .any(|folder_key| is_inside_folder(&location.canonical_key, folder_key))
    }

    pub fn is_folder_allowed(&self, folder: &DocumentLocation) -> bool {
        if is_inside_notes_app_folder(folder) {
            return false;
        }
        self.granted_folder_keys
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .iter()
            .any(|folder_key| {
                folder.canonical_key == *folder_key
                    || is_inside_folder(&folder.canonical_key, folder_key)
            })
    }

    /// Whether the path, read by its text alone, is a granted folder or lies inside one; nothing on
    /// the disk or the network is touched to tell.
    pub fn is_lexically_allowed(&self, path: &Path) -> bool {
        let Some(key) = lexical_key(path) else {
            return false;
        };
        let is_granted_alone = self
            .lexical_document_keys
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .contains(&key);
        is_granted_alone
            || self
                .lexical_folder_keys
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .iter()
                .any(|folder_key| key == *folder_key || is_inside_folder(&key, folder_key))
    }

    /// Refuses before any disk or network access a path that cannot be a granted one: it is not a
    /// plain absolute path, or it names a network share or a device that no grant covers.
    pub fn check_before_io(&self, path: &Path) -> Result<(), DocumentError> {
        let is_plain_local = lexical_key(path).is_some() && !names_network_location(path);
        if is_plain_local || self.is_lexically_allowed(path) {
            Ok(())
        } else {
            Err(DocumentError::AccessDenied)
        }
    }

    /// The folder no longer belongs to the window, as after its notes moved elsewhere.
    pub fn revoke_folder(&self, folder: &Path) {
        let key = canonical_key_of(&folder.to_string_lossy());
        self.granted_folder_keys
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .retain(|granted| *granted != key);
        if let Some(key) = lexical_key(folder) {
            self.lexical_folder_keys
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .retain(|granted| *granted != key);
        }
    }

    pub fn make_folder_read_only(&self, folder: &Path) {
        self.read_only_folder_keys
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(canonical_key_of(&folder.to_string_lossy()));
    }

    pub fn make_folder_writable(&self, folder: &Path) {
        self.read_only_folder_keys
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&canonical_key_of(&folder.to_string_lossy()));
    }

    /// The location is a read-only folder or lies inside one.
    pub fn is_read_only(&self, location: &DocumentLocation) -> bool {
        self.read_only_folder_keys
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .iter()
            .any(|folder_key| {
                location.canonical_key == *folder_key
                    || is_inside_folder(&location.canonical_key, folder_key)
            })
    }

    /// A file the user chose to write may not land in a notes folder being moved.
    pub fn check_writable_destination(&self, destination: &Path) -> Result<(), DocumentError> {
        let is_in_read_only_folder = destination
            .parent()
            .and_then(|folder| locate_document(folder).ok())
            .is_some_and(|folder| self.is_read_only(&folder));
        if is_in_read_only_folder {
            Err(DocumentError::AccessDenied)
        } else {
            Ok(())
        }
    }

    /// Records a document the app has read, which is what makes it eligible to be saved over.
    pub fn remember_opened(&self, location: &DocumentLocation) {
        self.opened_document_keys
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(location.canonical_key.clone());
    }

    pub fn was_opened(&self, location: &DocumentLocation) -> bool {
        self.opened_document_keys
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .contains(&location.canonical_key)
    }

    fn grant_folder_key(&self, folder_key: String, folder: &Path) {
        if let Some(key) = lexical_key(folder) {
            let mut lexical_keys = self
                .lexical_folder_keys
                .lock()
                .unwrap_or_else(PoisonError::into_inner);
            if !lexical_keys.contains(&key) {
                lexical_keys.push(key);
            }
        }
        let mut folder_keys = self
            .granted_folder_keys
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if !folder_keys.contains(&folder_key) {
            folder_keys.push(folder_key);
        }
    }
}

/// A drive root, the user's profile folder or a folder holding it would grant far more than a project.
pub fn is_too_broad_to_grant(folder: &Path) -> bool {
    folder.parent().is_none()
        || profile_folder().is_some_and(|profile| {
            profile.starts_with(folder) || is_lexically_inside(&profile, folder)
        })
}

fn profile_folder() -> Option<PathBuf> {
    let variable = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    dunce::canonicalize(std::env::var_os(variable)?).ok()
}

/// The app folder of a notes location holds its trash and protected section, never documents to show.
fn is_inside_notes_app_folder(location: &DocumentLocation) -> bool {
    names_a_notes_app_folder(&location.path())
}

/// Whether any part of the path, as written, is a notes location's app folder.
pub fn names_a_notes_app_folder(path: &Path) -> bool {
    path.components().any(|part| {
        part.as_os_str()
            .to_string_lossy()
            .eq_ignore_ascii_case(NOTES_APP_FOLDER)
    })
}

fn is_inside_folder(document_key: &str, folder_key: &str) -> bool {
    let folder_with_separator = if folder_key.ends_with(MAIN_SEPARATOR) {
        folder_key.to_owned()
    } else {
        format!("{folder_key}{MAIN_SEPARATOR}")
    };
    document_key.starts_with(&folder_with_separator)
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::Arc;

    use super::*;

    fn recording_access() -> (DocumentAccessList, Arc<Mutex<Vec<GrantedPlace>>>) {
        let recorded = Arc::new(Mutex::new(Vec::new()));
        let access = DocumentAccessList::default();
        let sink = Arc::clone(&recorded);
        access.record_grants_with(GrantRecorder::new(move |place| {
            sink.lock().unwrap().push(place.clone());
        }));
        (access, recorded)
    }

    #[test]
    fn grants_for_the_user_are_recorded_and_restored_grants_are_not() {
        let root = tree();
        let (access, recorded) = recording_access();

        access.grant_folder(&root.path().join("other")).unwrap();
        let document = access
            .grant_folder_of(&root.path().join("docs/a.md"))
            .unwrap();
        access.grant_folder_for_session(&location(&root, "docs-old"));
        access.grant_document_alone_for_session(&location(&root, "docs-old/c.md"));

        let docs = document.path().parent().unwrap().to_path_buf();
        assert_eq!(
            *recorded.lock().unwrap(),
            [
                GrantedPlace::folder(&location(&root, "other").path()),
                GrantedPlace::folder(&docs)
            ]
        );
        assert!(access.is_allowed(&location(&root, "docs-old/c.md")));
    }

    #[test]
    fn a_document_in_a_folder_too_broad_to_grant_is_granted_and_recorded_alone() {
        let (access, recorded) = recording_access();
        let at = |path: &Path| location_of_resolved_path(path);
        let profile = profile_folder().unwrap();
        let in_drive_root = at(Path::new(r"C:\plan.md"));
        let in_profile = at(&profile.join("plan.md"));

        access.grant_located_document(&in_drive_root);
        access.grant_located_document(&in_profile);

        let roaming = at(&profile.join("AppData").join("Roaming"));
        assert!(access.is_allowed(&in_drive_root) && access.is_allowed(&in_profile));
        assert!(!access.is_folder_allowed(&roaming));
        assert!(!access.is_allowed(&at(Path::new(r"C:\other.md"))));
        let recorded = recorded.lock().unwrap();
        assert!(
            recorded
                .iter()
                .all(|place| place.kind == GrantedPlaceKind::Document)
        );
    }

    #[test]
    fn granted_places_tell_folders_and_documents_alone_apart() {
        let places = [
            GrantedPlace::folder(Path::new(r"C:\Projects\shop")),
            GrantedPlace {
                path: PathBuf::from(r"C:\plan.md"),
                kind: GrantedPlaceKind::Document,
            },
        ];

        let remembered = DocumentAccessList::of_granted_places(&places);

        let at = |path: &str| location_of_resolved_path(Path::new(path));
        assert!(remembered.is_folder_allowed(&at(r"C:\Projects\shop\specs")));
        assert!(remembered.is_allowed(&at(r"C:\plan.md")));
        assert!(!remembered.is_allowed(&at(r"C:\other.md")));
        assert!(!remembered.is_folder_allowed(&at(r"C:\Projects")));
    }

    #[test]
    fn a_linked_document_grants_its_folder_unless_that_folder_is_too_broad() {
        let access = DocumentAccessList::default();
        let in_drive_root = location_of_resolved_path(Path::new(r"C:\plan.md"));
        let profile = profile_folder().unwrap();
        let in_profile = location_of_resolved_path(&profile.join("plan.md"));
        let in_project = location_of_resolved_path(Path::new(r"C:\Projects\shop\plan.md"));

        for document in [&in_drive_root, &in_profile, &in_project] {
            access.grant_document_for_session(document);
        }

        let sibling = |path: &Path| location_of_resolved_path(&path.with_file_name("other.md"));
        assert!(access.is_allowed(&in_drive_root) && access.is_allowed(&in_profile));
        assert!(!access.is_allowed(&sibling(&in_drive_root.path())));
        assert!(!access.is_allowed(&sibling(&in_profile.path())));
        assert!(access.is_allowed(&sibling(&in_project.path())));
    }

    fn tree() -> tempfile::TempDir {
        let root = tempfile::tempdir().unwrap();
        for folder in ["docs/guides", "docs-old", "other"] {
            fs::create_dir_all(root.path().join(folder)).unwrap();
        }
        for file in [
            "docs/a.md",
            "docs/guides/b.md",
            "docs-old/c.md",
            "other/d.md",
        ] {
            fs::write(root.path().join(file), "#").unwrap();
        }
        root
    }

    fn location(root: &tempfile::TempDir, file: &str) -> DocumentLocation {
        locate_document(&root.path().join(file)).unwrap()
    }

    fn notes_location_with_app_folder() -> tempfile::TempDir {
        let root = tempfile::tempdir().unwrap();
        for file in [
            "Plan.md",
            ".mdx-notes/trash/entry-1/Deleted plan.md",
            ".mdx-notes/protected/notes/Bank details.md",
        ] {
            let path = root.path().join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, "#").unwrap();
        }
        root
    }

    #[test]
    fn nothing_in_a_notes_app_folder_is_allowed_from_a_granted_location() {
        let root = notes_location_with_app_folder();
        let access = DocumentAccessList::default();

        access.grant_folder(root.path()).unwrap();

        for folder in [
            ".mdx-notes",
            ".mdx-notes/trash/entry-1",
            ".mdx-notes/protected/notes",
        ] {
            assert!(
                !access.is_folder_allowed(&location(&root, folder)),
                "{folder}"
            );
        }
        for file in [
            ".mdx-notes/trash/entry-1/Deleted plan.md",
            ".mdx-notes/protected/notes/Bank details.md",
        ] {
            assert!(!access.is_allowed(&location(&root, file)), "{file}");
        }
        assert!(access.is_folder_allowed(&locate_document(root.path()).unwrap()));
        assert!(access.is_allowed(&location(&root, "Plan.md")));
    }

    #[test]
    fn a_notes_app_folder_granted_directly_is_still_refused() {
        let root = notes_location_with_app_folder();
        let access = DocumentAccessList::default();
        let trash_entry = root.path().join(".mdx-notes/trash/entry-1");
        let deleted_plan = location(&root, ".mdx-notes/trash/entry-1/Deleted plan.md");

        access.grant_folder(&trash_entry).unwrap();
        access.grant_document_for_session(&deleted_plan);

        assert!(!access.is_folder_allowed(&locate_document(&trash_entry).unwrap()));
        assert!(!access.is_allowed(&deleted_plan));
    }

    #[cfg(windows)]
    #[test]
    fn a_notes_app_folder_is_refused_under_any_spelling_windows_opens() {
        let root = notes_location_with_app_folder();
        let access = DocumentAccessList::default();

        access.grant_folder(root.path()).unwrap();

        for folder in [
            ".MDX-NOTES/trash/entry-1",
            ".mdx-notes./trash/entry-1",
            "missing/../.mdx-notes/protected",
        ] {
            assert!(
                !access.is_folder_allowed(&location(&root, folder)),
                "{folder}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_junction_into_a_notes_app_folder_is_refused() {
        let root = notes_location_with_app_folder();
        let made_junction = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(root.path().join("Linked trash"))
            .arg(root.path().join(".mdx-notes").join("trash"))
            .stdout(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(made_junction.success());
        let access = DocumentAccessList::default();

        access.grant_folder(root.path()).unwrap();

        assert!(!access.is_folder_allowed(&location(&root, "Linked trash/entry-1")));
        assert!(!access.is_allowed(&location(&root, "Linked trash/entry-1/Deleted plan.md")));
    }

    #[cfg(windows)]
    #[test]
    fn a_granted_network_folder_covers_its_own_notes_and_no_other_host() {
        let access = DocumentAccessList::default();
        // The spelling the system returns when a share, or a mapped drive on one, is resolved.
        access.grant_located_folder(&location_of_resolved_path(Path::new(
            r"\\?\UNC\host\share\Notes",
        )));

        for inside in [
            r"\\host\share\Notes",
            r"\\HOST\Share\notes\Inbox.md",
            r"\\?\UNC\host\share\Notes\b.md",
            "//host/share/Notes/b.md",
        ] {
            assert!(access.is_lexically_allowed(Path::new(inside)), "{inside}");
            assert_eq!(access.check_before_io(Path::new(inside)), Ok(()));
        }
        for outside in [
            r"\\evil\share\Notes\a.md",
            r"\\host\other\Notes\a.md",
            r"\\host\share\Notes\..\Other\a.md",
            r"\\host\share\Notes2\a.md",
            r"\\host\share2\Notes\a.md",
            r"\\host\sharefoo\Notes\a.md",
            r"\\?\UNC\evil\share\Notes",
            r"\\?\UNC\host\share\Notes\..\Other\a.md",
            r"C:\Notes\a.md",
        ] {
            assert!(
                !access.is_lexically_allowed(Path::new(outside)),
                "{outside}"
            );
        }
        for network in [r"\\evil\share\a.md", r"\\.\pipe\a", r"\\?\UNC\evil\share"] {
            assert_eq!(
                access.check_before_io(Path::new(network)),
                Err(DocumentError::AccessDenied),
                "{network}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_granted_share_with_a_non_ascii_name_covers_its_notes() {
        let access = DocumentAccessList::default();
        access.grant_located_folder(&location_of_resolved_path(Path::new(
            "\\\\?\\UNC\\host\\Donn\u{e9}es\\Notes",
        )));

        assert!(access.is_lexically_allowed(Path::new("\\\\host\\donn\u{e9}es\\Notes\\a.md")));
        assert!(!access.is_lexically_allowed(Path::new(r"\\h\con\Notes\a.md")));
        assert!(!access.is_lexically_allowed(Path::new(r"\\h\sh?\Notes\a.md")));
    }

    #[cfg(windows)]
    #[test]
    fn a_folder_granted_as_the_system_resolves_it_covers_its_notes_in_any_spelling() {
        let base = tempfile::tempdir().unwrap();
        let long_folder = base.path().join("n".repeat(130)).join("m".repeat(130));
        fs::create_dir_all(&long_folder).unwrap();
        let short_folder = base.path().join("short");
        fs::create_dir_all(&short_folder).unwrap();
        let access = DocumentAccessList::default();
        access.grant_folder(&long_folder).unwrap();
        access.grant_folder(&short_folder).unwrap();

        for folder in [&long_folder, &short_folder] {
            let resolved = dunce::canonicalize(folder).unwrap();
            let text = resolved.to_string_lossy().into_owned();
            let plain = text.strip_prefix(r"\\?\").unwrap_or(&text).to_owned();
            for spelling in [text.clone(), plain.clone(), format!(r"\\?\{plain}")] {
                let note = format!(r"{spelling}\Inbox.md");
                assert!(
                    access.is_lexically_allowed(Path::new(&spelling)),
                    "{spelling}"
                );
                assert!(access.is_lexically_allowed(Path::new(&note)), "{note}");
            }
            assert!(!access.is_lexically_allowed(&base.path().join("other.md")));
        }
    }

    #[test]
    fn a_local_path_outside_every_grant_is_left_to_the_later_check() {
        let access = DocumentAccessList::default();

        assert!(!access.is_lexically_allowed(Path::new("relative.md")));
        assert_eq!(
            access.check_before_io(Path::new("relative.md")),
            Err(DocumentError::AccessDenied)
        );
        let folder = tempfile::tempdir().unwrap();
        assert_eq!(access.check_before_io(folder.path()), Ok(()));
    }

    #[test]
    fn a_notes_app_folder_stored_in_other_letter_case_is_refused() {
        let root = tempfile::tempdir().unwrap();
        let trash_entry = root.path().join(".MDX-Notes/trash/entry-1");
        fs::create_dir_all(&trash_entry).unwrap();
        fs::write(trash_entry.join("Deleted plan.md"), "#").unwrap();
        let access = DocumentAccessList::default();

        access.grant_folder(root.path()).unwrap();

        assert!(!access.is_folder_allowed(&locate_document(&trash_entry).unwrap()));
        assert!(!access.is_allowed(&location(&root, ".MDX-Notes/trash/entry-1/Deleted plan.md")));
    }

    #[test]
    fn a_name_that_only_contains_the_app_folder_name_is_allowed() {
        let root = tempfile::tempdir().unwrap();
        for file in [
            ".mdx-notes-old/Plan.md",
            "my.mdx-notes/Plan.md",
            ".mdx-notes.md",
        ] {
            let path = root.path().join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, "#").unwrap();
        }
        let access = DocumentAccessList::default();

        access.grant_folder(root.path()).unwrap();

        for folder in [".mdx-notes-old", "my.mdx-notes"] {
            assert!(
                access.is_folder_allowed(&location(&root, folder)),
                "{folder}"
            );
        }
        for file in [
            ".mdx-notes-old/Plan.md",
            "my.mdx-notes/Plan.md",
            ".mdx-notes.md",
        ] {
            assert!(access.is_allowed(&location(&root, file)), "{file}");
        }
    }

    #[test]
    fn allows_documents_in_and_below_the_folder_of_a_granted_document() {
        let root = tree();
        let access = DocumentAccessList::default();

        access
            .grant_folder_of(&root.path().join("docs/a.md"))
            .unwrap();

        assert!(access.is_allowed(&location(&root, "docs/a.md")));
        assert!(access.is_allowed(&location(&root, "docs/guides/b.md")));
        assert!(!access.is_allowed(&location(&root, "other/d.md")));
    }

    #[test]
    fn does_not_treat_a_folder_name_prefix_as_inside() {
        let root = tree();
        let access = DocumentAccessList::default();

        access.grant_folder(&root.path().join("docs")).unwrap();

        assert!(!access.is_allowed(&location(&root, "docs-old/c.md")));
    }

    #[test]
    fn allows_nothing_by_default() {
        let root = tree();

        assert!(!DocumentAccessList::default().is_allowed(&location(&root, "docs/a.md")));
    }

    #[test]
    fn a_read_only_folder_stays_readable_until_it_is_writable_again() {
        let root = tree();
        let access = DocumentAccessList::default();
        access.grant_folder(&root.path().join("docs")).unwrap();

        access.make_folder_read_only(&root.path().join("docs"));

        let note = location(&root, "docs/guides/b.md");
        assert!(access.is_allowed(&note) && access.is_read_only(&note));
        assert!(!access.is_read_only(&location(&root, "docs-old/c.md")));
        access.make_folder_writable(&root.path().join("docs"));
        assert!(!access.is_read_only(&note));
    }

    #[test]
    fn a_chosen_file_in_a_read_only_folder_is_refused() {
        let root = tree();
        let access = DocumentAccessList::default();
        access.make_folder_read_only(&root.path().join("docs"));

        assert_eq!(
            access.check_writable_destination(
                &root.path().join("docs").join("guides").join("new.md")
            ),
            Err(DocumentError::AccessDenied)
        );
        assert_eq!(
            access.check_writable_destination(&root.path().join("other").join("new.md")),
            Ok(())
        );
        assert_eq!(
            access.check_writable_destination(&root.path().join("missing").join("new.md")),
            Ok(())
        );
    }

    #[test]
    fn a_revoked_folder_is_no_longer_allowed() {
        let root = tree();
        let access = DocumentAccessList::default();
        access.grant_folder(&root.path().join("docs")).unwrap();

        access.revoke_folder(&locate_document(&root.path().join("docs")).unwrap().path());

        assert!(!access.is_allowed(&location(&root, "docs/a.md")));
    }

    #[test]
    fn fails_to_grant_a_missing_folder() {
        let root = tree();

        let result = DocumentAccessList::default().grant_folder(&root.path().join("missing"));

        assert_eq!(result, Err(DocumentError::NotFound));
    }
}
