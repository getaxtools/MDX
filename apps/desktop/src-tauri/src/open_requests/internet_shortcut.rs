use std::fs::File;
use std::io::Read;
use std::path::Path;

use thiserror::Error;

use crate::remote_documents::parse_address;

/// A real shortcut is a few hundred bytes; anything this large is not one.
pub const MAX_INTERNET_SHORTCUT_BYTES: u64 = 64 * 1024;

const SHORTCUT_EXTENSION: &str = "url";
const SHORTCUT_SECTION: &str = "InternetShortcut";
const ADDRESS_KEY: &str = "URL";
const UTF16_LITTLE_ENDIAN_MARK: [u8; 2] = [0xFF, 0xFE];
const UTF8_MARK: &str = "\u{feff}";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum ShortcutRefusal {
    #[error("the shortcut could not be read")]
    Unreadable,
    #[error("the shortcut is too large")]
    TooLarge,
    #[error("the shortcut has no address")]
    NoAddress,
    #[error("the shortcut's address cannot be opened")]
    NotOpenable,
}

pub fn is_internet_shortcut_path(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case(SHORTCUT_EXTENSION))
}

/// The `https` address of a dropped Internet Shortcut file.
pub fn read_internet_shortcut(path: &Path) -> Result<String, ShortcutRefusal> {
    let metadata = std::fs::metadata(path).map_err(|_| ShortcutRefusal::Unreadable)?;
    if !metadata.is_file() {
        return Err(ShortcutRefusal::Unreadable);
    }
    if metadata.len() > MAX_INTERNET_SHORTCUT_BYTES {
        return Err(ShortcutRefusal::TooLarge);
    }
    let file = File::open(path).map_err(|_| ShortcutRefusal::Unreadable)?;
    let mut bytes = Vec::new();
    // The file may grow between the size check and the read.
    file.take(MAX_INTERNET_SHORTCUT_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| ShortcutRefusal::Unreadable)?;
    if bytes.len() as u64 > MAX_INTERNET_SHORTCUT_BYTES {
        return Err(ShortcutRefusal::TooLarge);
    }
    address_in_shortcut(&shortcut_text(&bytes))
}

fn shortcut_text(bytes: &[u8]) -> String {
    match bytes.strip_prefix(&UTF16_LITTLE_ENDIAN_MARK) {
        Some(utf16) => {
            let (pairs, _) = utf16.as_chunks::<2>();
            let units: Vec<u16> = pairs.iter().copied().map(u16::from_le_bytes).collect();
            String::from_utf16_lossy(&units)
        }
        None => String::from_utf8_lossy(bytes).into_owned(),
    }
}

/// The first `URL=` line of the `[InternetShortcut]` section, as an `https` address the app can open.
fn address_in_shortcut(text: &str) -> Result<String, ShortcutRefusal> {
    let text = text.strip_prefix(UTF8_MARK).unwrap_or(text);
    let mut is_in_shortcut_section = false;
    for line in text.lines().map(str::trim) {
        if let Some(section) = line
            .strip_prefix('[')
            .and_then(|rest| rest.strip_suffix(']'))
        {
            is_in_shortcut_section = section.trim().eq_ignore_ascii_case(SHORTCUT_SECTION);
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        if is_in_shortcut_section && key.trim().eq_ignore_ascii_case(ADDRESS_KEY) {
            let address = value.trim();
            parse_address(address).map_err(|_| ShortcutRefusal::NotOpenable)?;
            return Ok(address.to_owned());
        }
    }
    Err(ShortcutRefusal::NoAddress)
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;

    use super::*;

    fn shortcut_file(folder: &tempfile::TempDir, bytes: &[u8]) -> PathBuf {
        let path = folder.path().join("guide.url");
        fs::write(&path, bytes).unwrap();
        path
    }

    fn read_shortcut(contents: &str) -> Result<String, ShortcutRefusal> {
        let folder = tempfile::tempdir().unwrap();
        read_internet_shortcut(&shortcut_file(&folder, contents.as_bytes()))
    }

    #[test]
    fn internet_shortcut_dropped_gives_its_address() {
        let contents = "[{000214A0-0000-0000-C000-000000000046}]\r\nProp3=19,11\r\n\
                        [InternetShortcut]\r\nIDList=\r\nURL=https://example.org/guide.md\r\n";

        assert_eq!(
            read_shortcut(contents).unwrap(),
            "https://example.org/guide.md"
        );
    }

    #[test]
    fn reads_section_and_key_in_any_case_with_spaces_and_a_byte_order_mark() {
        let contents = "\u{feff}[internetshortcut]\n  url = https://example.org/a.md  \n";

        assert_eq!(read_shortcut(contents).unwrap(), "https://example.org/a.md");
    }

    #[test]
    fn reads_a_shortcut_saved_as_utf16() {
        let text = "[InternetShortcut]\r\nURL=https://example.org/wide.md\r\n";
        let mut bytes = UTF16_LITTLE_ENDIAN_MARK.to_vec();
        bytes.extend(text.encode_utf16().flat_map(u16::to_le_bytes));
        let folder = tempfile::tempdir().unwrap();

        let address = read_internet_shortcut(&shortcut_file(&folder, &bytes));

        assert_eq!(address.unwrap(), "https://example.org/wide.md");
    }

    #[test]
    fn a_shortcut_without_an_address_is_refused() {
        for contents in [
            "",
            "[InternetShortcut]\r\nIconIndex=0\r\n",
            "[Other]\r\nURL=https://example.org/guide.md\r\n",
            "URL=https://example.org/guide.md\r\n[InternetShortcut]\r\n",
            "[InternetShortcut]\r\nMyURL=https://example.org/guide.md\r\n",
        ] {
            assert_eq!(
                read_shortcut(contents),
                Err(ShortcutRefusal::NoAddress),
                "{contents}"
            );
        }
    }

    #[test]
    fn a_shortcut_to_anything_but_https_is_refused() {
        for address in [
            "http://example.org/guide.md",
            "file:///C:/Windows/win.ini",
            r"\\attacker\share\guide.md",
            "javascript:alert(1)",
            "https://user:secret@example.org/guide.md",
            "https://example.org/\u{202e}dm.exe",
            "",
        ] {
            let contents = format!("[InternetShortcut]\r\nURL={address}\r\n");

            assert_eq!(
                read_shortcut(&contents),
                Err(ShortcutRefusal::NotOpenable),
                "{address}"
            );
        }
    }

    #[test]
    fn only_the_first_address_counts() {
        let contents =
            "[InternetShortcut]\nURL=http://example.org/a.md\nURL=https://example.org/b.md\n";

        assert_eq!(read_shortcut(contents), Err(ShortcutRefusal::NotOpenable));
    }

    #[test]
    fn an_oversized_shortcut_is_refused_and_one_at_the_limit_is_read() {
        let address = "[InternetShortcut]\r\nURL=https://example.org/guide.md\r\n";
        let at_limit = format!(
            "{address}{}",
            ";".repeat(usize::try_from(MAX_INTERNET_SHORTCUT_BYTES).unwrap() - address.len())
        );
        let over_limit = format!("{at_limit};");

        assert_eq!(
            read_shortcut(&at_limit).unwrap(),
            "https://example.org/guide.md"
        );
        assert_eq!(read_shortcut(&over_limit), Err(ShortcutRefusal::TooLarge));
    }

    #[test]
    fn a_missing_shortcut_or_a_folder_is_unreadable() {
        let folder = tempfile::tempdir().unwrap();
        fs::create_dir(folder.path().join("folder.url")).unwrap();

        let missing = read_internet_shortcut(&folder.path().join("gone.url"));
        let directory = read_internet_shortcut(&folder.path().join("folder.url"));

        assert_eq!(missing, Err(ShortcutRefusal::Unreadable));
        assert_eq!(directory, Err(ShortcutRefusal::Unreadable));
    }

    #[test]
    fn recognises_shortcuts_by_extension_in_any_case() {
        assert!(is_internet_shortcut_path(Path::new(r"C:\links\guide.URL")));
        assert!(!is_internet_shortcut_path(Path::new(r"C:\links\guide.md")));
        assert!(!is_internet_shortcut_path(Path::new(r"C:\links\url")));
    }
}
