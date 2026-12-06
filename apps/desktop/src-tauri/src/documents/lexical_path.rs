use std::path::{Component, Path, Prefix};

use super::{canonical_key_of, is_reserved_device_name};

/// A path as written, resolved by its text alone and without touching the disk, in the form the
/// access list keeps its folders; `None` when Windows could read the text as something else than a
/// plain absolute path: a relative or drive-relative path, a device, a stream, a name Windows trims.
pub fn lexical_key(path: &Path) -> Option<String> {
    let mut key = String::new();
    let mut has_prefix = false;
    let mut is_rooted = false;
    let mut is_verbatim = false;
    let mut parts: Vec<&str> = Vec::new();
    for component in path.components() {
        match component {
            Component::Prefix(prefix) => {
                key = prefix_key(prefix.kind())?;
                has_prefix = true;
                is_verbatim = prefix.kind().is_verbatim();
            }
            Component::RootDir => is_rooted = true,
            Component::CurDir if is_verbatim => return None,
            Component::CurDir => {}
            Component::ParentDir if is_verbatim => return None,
            Component::ParentDir => {
                parts.pop()?;
            }
            Component::Normal(name) => {
                let name = name.to_str()?;
                if !is_plain_name(name) || (is_verbatim && name.contains('/')) {
                    return None;
                }
                parts.push(name);
            }
        }
    }
    if !is_rooted || (cfg!(windows) && !has_prefix) {
        return None;
    }
    for part in &parts {
        key.push(std::path::MAIN_SEPARATOR);
        key.push_str(part);
    }
    if parts.is_empty() {
        key.push(std::path::MAIN_SEPARATOR);
    }
    Some(canonical_key_of(&key))
}

/// Whether the path, read by its text alone, is the folder or lies inside it.
pub fn is_lexically_inside(path: &Path, folder: &Path) -> bool {
    let (Some(path_key), Some(folder_key)) = (lexical_key(path), lexical_key(folder)) else {
        return false;
    };
    let folder_with_separator = if folder_key.ends_with(std::path::MAIN_SEPARATOR) {
        folder_key.clone()
    } else {
        format!("{folder_key}{}", std::path::MAIN_SEPARATOR)
    };
    path_key == folder_key || path_key.starts_with(&folder_with_separator)
}

/// Whether the path starts on a network share, a device or another namespace Windows resolves
/// elsewhere than on a local drive.
pub fn names_network_location(path: &Path) -> bool {
    matches!(
        path.components().next(),
        Some(Component::Prefix(prefix)) if !matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
    )
}

fn prefix_key(prefix: Prefix<'_>) -> Option<String> {
    match prefix {
        Prefix::Disk(letter) | Prefix::VerbatimDisk(letter) => {
            Some(format!("{}:", char::from(letter)))
        }
        Prefix::UNC(server, share) | Prefix::VerbatimUNC(server, share) => {
            let (server, share) = (server.to_str()?, share.to_str()?);
            (server.is_ascii() && is_plain_name(server) && is_plain_name(share))
                .then(|| format!(r"\\{server}\{share}"))
        }
        Prefix::Verbatim(_) | Prefix::DeviceNS(_) => None,
    }
}

fn is_plain_name(name: &str) -> bool {
    if !cfg!(windows) {
        return true;
    }
    let is_forbidden = |character: char| {
        character.is_control() || matches!(character, '<' | '>' | ':' | '"' | '|' | '?' | '*')
    };
    !(name.contains(is_forbidden) || name.ends_with(['.', ' ']) || is_reserved_device_name(name))
}

#[cfg(all(test, windows))]
mod tests {
    use std::path::PathBuf;

    use super::*;

    fn key(path: &str) -> Option<String> {
        lexical_key(Path::new(path))
    }

    #[test]
    fn case_separators_dot_segments_and_the_extended_prefix_do_not_change_the_key() {
        let expected = Some(r"c:\notes\b".to_owned());

        for spelling in [
            r"C:\Notes\b",
            r"c:/NOTES/./a/../b",
            r"\\?\C:\Notes\b",
            r"C:\\Notes\\b",
        ] {
            assert_eq!(key(spelling), expected, "{spelling}");
        }
        assert_eq!(key(r"\\?\UNC\Host\Share\n"), key(r"\\host\share\n"));
        assert_eq!(key(r"\\Host\Share\n"), Some(r"\\host\share\n".to_owned()));
        assert_eq!(key(r"C:\"), Some(r"c:\".to_owned()));
    }

    #[test]
    fn a_path_that_climbs_above_its_root_has_no_key() {
        assert_eq!(key(r"C:\Notes\..\..\x"), None);
        assert_eq!(key(r"\\host\share\..\x"), None);
    }

    #[test]
    fn paths_windows_could_read_as_something_else_have_no_key() {
        for spelling in [
            r"C:notes",
            r"notes\a",
            r"\notes\a",
            r"\\server",
            r"C:\a\b:stream",
            r"C:\a\b::$DATA",
            r"C:\a\CON",
            r"C:\a\nul.txt",
            r"\\.\C:\a",
            r"\\.\pipe\a",
            r"\\?\pipe\a",
            r"C:\a\b.",
            r"C:\a\b ",
            r"C:\a\b?",
            r"\\?\C:\a\..\b",
            r"\\?\C:\a\.\b",
            r"\\?\C:\a/b",
            r"\\?/C:/x",
            "//?/C:/x",
            r"\\.\share\x",
            r"\\h\sh?\x",
            "\\\\h\u{e9}t\\share\\x",
            r"\\h\con\x",
        ] {
            assert_eq!(key(spelling), None, "{spelling}");
        }
    }

    #[test]
    fn only_a_local_drive_is_not_a_network_location() {
        assert!(!names_network_location(Path::new(r"C:\a")));
        assert!(!names_network_location(Path::new(r"\\?\C:\a")));
        assert!(names_network_location(Path::new(r"\\host\share\a")));
        assert!(names_network_location(Path::new(r"//host/share/a")));
        assert!(names_network_location(Path::new(r"\\?\UNC\host\share\a")));
        assert!(names_network_location(Path::new(r"\\.\pipe\a")));
    }

    #[test]
    fn a_key_is_stable_and_alike_for_plain_and_extended_spellings_of_what_the_system_returns() {
        let base = tempfile::tempdir().unwrap();
        let long_folder = base.path().join("n".repeat(120)).join("m".repeat(120));
        std::fs::create_dir_all(&long_folder).unwrap();
        let canonical = [
            dunce::canonicalize(base.path()).unwrap(),
            dunce::canonicalize(&long_folder).unwrap(),
            PathBuf::from(r"\\?\UNC\server\share\Notes"),
        ];

        for path in canonical {
            let text = path.to_string_lossy().into_owned();
            let key = lexical_key(&path).unwrap();
            assert_eq!(lexical_key(Path::new(&key)), Some(key.clone()), "{text}");
            let other_spelling = match text.strip_prefix(r"\\?\UNC\") {
                Some(rest) => format!(r"\\{rest}"),
                None if text.starts_with(r"\\?\") => text[4..].to_owned(),
                None => format!(r"\\?\{text}"),
            };
            assert_eq!(lexical_key(Path::new(&other_spelling)), Some(key), "{text}");
        }
    }
}
