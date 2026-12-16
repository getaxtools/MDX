use std::fmt;
use std::path::{Path, PathBuf};

use super::{is_too_broad_to_grant, lexical_key, names_a_notes_app_folder, names_network_location};

/// A workspace or favourites file lists at most this many places; the rest are left out.
pub const MAX_PLACES_PER_FILE: usize = 256;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GrantedPlaceKind {
    Folder,
    /// A document granted alone: its folder would grant too much, or only the file was listed.
    Document,
}

impl GrantedPlaceKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Folder => "folder",
            Self::Document => "document",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        [Self::Folder, Self::Document]
            .into_iter()
            .find(|kind| kind.as_str() == text)
    }
}

/// A folder or document the user granted by an action of their own, such as picking or opening it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GrantedPlace {
    pub path: PathBuf,
    pub kind: GrantedPlaceKind,
}

impl GrantedPlace {
    pub fn folder(path: &Path) -> Self {
        Self {
            path: path.to_path_buf(),
            kind: GrantedPlaceKind::Folder,
        }
    }

    pub fn document(path: &Path) -> Self {
        Self {
            path: path.to_path_buf(),
            kind: GrantedPlaceKind::Document,
        }
    }

    /// What granting a document grants: its folder, or the document alone when that folder is a drive
    /// root, the user's profile folder or a folder holding it.
    pub fn of_document(document: &Path) -> Self {
        match document.parent() {
            Some(folder) if !is_too_broad_to_grant(folder) => Self::folder(folder),
            _ => Self::document(document),
        }
    }

    /// Whether a file the user opened may list this place: a plain local path, never a share, a
    /// device, a drive root, the user's profile folder or a folder holding it, and nothing of a notes
    /// location's app folder.
    pub fn is_listable(&self) -> bool {
        let is_too_broad =
            self.kind == GrantedPlaceKind::Folder && is_too_broad_to_grant(&self.path);
        lexical_key(&self.path).is_some()
            && !names_network_location(&self.path)
            && !names_a_notes_app_folder(&self.path)
            && !is_too_broad
    }
}

/// Keeps each place the user grants, so a later start may grant it again for a restored session.
pub struct GrantRecorder(Box<dyn Fn(&GrantedPlace) + Send + Sync>);

impl GrantRecorder {
    pub fn new(remember: impl Fn(&GrantedPlace) + Send + Sync + 'static) -> Self {
        Self(Box::new(remember))
    }

    pub fn remember(&self, place: &GrantedPlace) {
        (self.0)(place);
    }
}

impl fmt::Debug for GrantRecorder {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("GrantRecorder")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_document_grants_its_folder_unless_that_folder_is_a_drive_root() {
        assert_eq!(
            GrantedPlace::of_document(Path::new(r"C:\Projects\shop\plan.md")),
            GrantedPlace::folder(Path::new(r"C:\Projects\shop"))
        );
        assert_eq!(
            GrantedPlace::of_document(Path::new(r"C:\plan.md")),
            GrantedPlace {
                path: PathBuf::from(r"C:\plan.md"),
                kind: GrantedPlaceKind::Document
            }
        );
    }

    #[test]
    fn a_file_may_list_a_local_folder_but_not_a_share_a_drive_or_the_profile() {
        let profile = std::env::var("USERPROFILE").unwrap();
        let unlisted = [r"\\attacker\share\docs", r"C:\", profile.as_str(), "docs"];

        assert!(GrantedPlace::folder(Path::new(r"D:\team\guides")).is_listable());
        for path in unlisted {
            assert!(
                !GrantedPlace::folder(Path::new(path)).is_listable(),
                "{path}"
            );
        }
    }

    #[test]
    fn another_spelling_of_the_profile_or_a_folder_above_it_is_still_too_broad() {
        let profile = std::env::var("USERPROFILE").unwrap();
        let above = Path::new(&profile).parent().unwrap().display().to_string();
        let spellings = [
            format!(r"\\?\{profile}"),
            format!(r"\\?\{above}"),
            profile.to_uppercase(),
            above.to_lowercase(),
        ];

        for path in spellings {
            assert!(
                !GrantedPlace::folder(Path::new(&path)).is_listable(),
                "{path}"
            );
        }
        let document = format!(r"\\?\{profile}\plan.md");
        assert_eq!(
            GrantedPlace::of_document(Path::new(&document)).kind,
            GrantedPlaceKind::Document
        );
    }

    #[test]
    fn a_file_may_not_list_the_app_folder_of_a_notes_location() {
        let protected = Path::new(r"D:\notes\.MDX-Notes\protected");

        assert!(!GrantedPlace::folder(protected).is_listable());
        assert!(!GrantedPlace::document(&protected.join("a.md")).is_listable());
    }

    #[test]
    fn kinds_read_back_as_written() {
        for kind in [GrantedPlaceKind::Folder, GrantedPlaceKind::Document] {
            assert_eq!(GrantedPlaceKind::parse(kind.as_str()), Some(kind));
        }
        assert_eq!(GrantedPlaceKind::parse("drive"), None);
    }
}
