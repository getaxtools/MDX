use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::documents::encoding_for_label;

use super::document_fetch::is_sendable_validator;
use super::response_limits::MAX_DOCUMENT_BYTES;
use super::web_key::{is_canonical_web_key, is_web_address};

/// Raised whenever the index's fields change; an index of another version is set aside and the
/// cache starts empty.
pub const CACHE_INDEX_VERSION: u32 = 1;
const INDEX_FILE_NAME: &str = "index.json";
/// The last index this version could not use, kept for a look by hand until the cache is cleared.
const SET_ASIDE_INDEX_FILE_NAME: &str = "index.corrupt.json";
const MAX_INDEX_BYTES: u64 = 16 * 1024 * 1024;
const COPY_FILE_EXTENSION: &str = ".copy";
const PENDING_SUFFIX: &str = ".pending";
const PENDING_INDEX_FILE_NAME: &str = "index.json.pending";
const SHA256_HEX_LENGTH: usize = 64;

/// What the cache knows of one stored copy; the copy itself is in the file named for its key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CacheEntry {
    pub key: String,
    pub final_address: String,
    /// The encoding the copy was decoded with, so it reads back as the same text.
    pub encoding: String,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
    pub fetched_at_ms: u64,
    pub size_bytes: u64,
    pub images_allowed: bool,
    /// Higher is more recent; the least recently used copy has the lowest.
    pub last_use: u64,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct IndexFile {
    version: u32,
    entries: Vec<CacheEntry>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CacheIndex {
    entries: BTreeMap<String, CacheEntry>,
}

impl CacheIndex {
    pub fn get(&self, key: &str) -> Option<&CacheEntry> {
        self.entries.get(key)
    }

    /// Adds or replaces the entry of its key as the most recently used.
    pub fn insert(&mut self, mut entry: CacheEntry) {
        entry.last_use = self.next_use();
        self.entries.insert(entry.key.clone(), entry);
    }

    pub fn remove(&mut self, key: &str) -> Option<CacheEntry> {
        self.entries.remove(key)
    }

    pub fn mark_used(&mut self, key: &str) {
        let next_use = self.next_use();
        if let Some(entry) = self.entries.get_mut(key) {
            entry.last_use = next_use;
        }
    }

    #[cfg_attr(
        not(test),
        expect(
            dead_code,
            reason = "image consent is asked for once web images are shown"
        )
    )]
    pub fn allow_images(&mut self, key: &str) -> bool {
        let Some(entry) = self.entries.get_mut(key) else {
            return false;
        };
        entry.images_allowed = true;
        true
    }

    pub fn entries(&self) -> impl Iterator<Item = &CacheEntry> {
        self.entries.values()
    }

    pub fn total_bytes(&self) -> u64 {
        self.entries().map(|entry| entry.size_bytes).sum()
    }

    pub fn copy_count(&self) -> usize {
        self.entries.len()
    }

    fn next_use(&self) -> u64 {
        self.entries()
            .map(|entry| entry.last_use)
            .max()
            .map_or(0, |last| last.saturating_add(1))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IndexOpening {
    Created,
    Opened,
    /// The index could not be used, so it was set aside and the cache starts empty.
    SetAside,
}

/// Reads the index, setting aside one that is corrupt or of another version; copy files the index
/// does not list are removed, so they never count against the disk without counting in the size.
pub fn load_index(folder: &Path) -> io::Result<(CacheIndex, IndexOpening)> {
    let (index, opening) = match read_index_bytes(folder)? {
        None => (CacheIndex::default(), IndexOpening::Created),
        Some(bytes) => match parse_index(&bytes) {
            Some(index) => (index, IndexOpening::Opened),
            None => {
                fs::rename(
                    folder.join(INDEX_FILE_NAME),
                    folder.join(SET_ASIDE_INDEX_FILE_NAME),
                )?;
                (CacheIndex::default(), IndexOpening::SetAside)
            }
        },
    };
    // A copy that cannot be removed now, say while it is being scanned, is tried again next time.
    let _ = remove_unlisted_copies(folder, &index);
    Ok((index, opening))
}

/// Refuses an index larger than `load_index` reads, which would empty the cache at the next start.
pub fn save_index(folder: &Path, index: &CacheIndex) -> io::Result<()> {
    let file = IndexFile {
        version: CACHE_INDEX_VERSION,
        entries: index.entries().cloned().collect(),
    };
    let bytes = serde_json::to_vec(&file).map_err(io::Error::other)?;
    if u64::try_from(bytes.len()).unwrap_or(u64::MAX) > MAX_INDEX_BYTES {
        return Err(io::Error::other("the cache index is over its size limit"));
    }
    replace_file_atomically(&folder.join(INDEX_FILE_NAME), &bytes)
}

/// Named for a hash of the key, never for anything the server sent, so no address can name a path.
pub fn copy_file_name(key: &str) -> String {
    format!("{:x}{COPY_FILE_EXTENSION}", Sha256::digest(key.as_bytes()))
}

pub fn write_copy(folder: &Path, key: &str, bytes: &[u8]) -> io::Result<()> {
    replace_file_atomically(&folder.join(copy_file_name(key)), bytes)
}

/// The copy's bytes, or `None` when the file is gone or its length is not the one recorded.
pub fn read_copy(folder: &Path, entry: &CacheEntry) -> io::Result<Option<Vec<u8>>> {
    let file = match File::open(folder.join(copy_file_name(&entry.key))) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    let mut bytes = Vec::new();
    file.take(MAX_DOCUMENT_BYTES + 1).read_to_end(&mut bytes)?;
    let length = u64::try_from(bytes.len()).unwrap_or(u64::MAX);
    Ok((length == entry.size_bytes).then_some(bytes))
}

pub fn remove_copy(folder: &Path, key: &str) -> io::Result<()> {
    remove_if_present(&folder.join(copy_file_name(key)))
}

/// Removes every file the cache made, and nothing else in the folder; every removal is tried.
/// Returns how many copies were removed.
pub fn remove_cache_files(folder: &Path) -> io::Result<usize> {
    let mut outcome = remove_unlisted_copies(folder, &CacheIndex::default());
    for name in [INDEX_FILE_NAME, SET_ASIDE_INDEX_FILE_NAME] {
        let removed = remove_if_present(&folder.join(name));
        outcome = outcome.and_then(|count| removed.map(|()| count));
    }
    outcome
}

fn read_index_bytes(folder: &Path) -> io::Result<Option<Vec<u8>>> {
    let file = match File::open(folder.join(INDEX_FILE_NAME)) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    let mut bytes = Vec::new();
    file.take(MAX_INDEX_BYTES + 1).read_to_end(&mut bytes)?;
    Ok(Some(bytes))
}

fn parse_index(bytes: &[u8]) -> Option<CacheIndex> {
    if u64::try_from(bytes.len()).ok()? > MAX_INDEX_BYTES {
        return None;
    }
    let file: IndexFile = serde_json::from_slice(bytes).ok()?;
    if file.version != CACHE_INDEX_VERSION || !file.entries.iter().all(is_valid_entry) {
        return None;
    }
    let count = file.entries.len();
    let entries: BTreeMap<String, CacheEntry> = file
        .entries
        .into_iter()
        .map(|entry| (entry.key.clone(), entry))
        .collect();
    (entries.len() == count).then_some(CacheIndex { entries })
}

pub fn is_valid_entry(entry: &CacheEntry) -> bool {
    is_canonical_web_key(&entry.key)
        && is_web_address(&entry.final_address)
        && encoding_for_label(&entry.encoding).is_some()
        && entry.size_bytes <= MAX_DOCUMENT_BYTES
        && entry.etag.as_deref().is_none_or(is_sendable_validator)
        && entry
            .last_modified
            .as_deref()
            .is_none_or(is_sendable_validator)
}

/// Also removes unfinished writes. Every removal is tried; the first failure is reported, else
/// how many copies were removed.
fn remove_unlisted_copies(folder: &Path, index: &CacheIndex) -> io::Result<usize> {
    let listing = match fs::read_dir(folder) {
        Ok(listing) => listing,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(0),
        Err(error) => return Err(error),
    };
    let listed: HashSet<String> = index
        .entries()
        .map(|entry| copy_file_name(&entry.key))
        .collect();
    let (mut removed_copies, mut first_failure) = (0, Ok(()));
    for item in listing.flatten() {
        let name = item.file_name();
        let Some(name) = name.to_str() else { continue };
        let is_unlisted_copy = is_copy_file_name(name) && !listed.contains(name);
        let is_unfinished_write =
            is_pending_copy_file_name(name) || name == PENDING_INDEX_FILE_NAME;
        if !is_unlisted_copy && !is_unfinished_write {
            continue;
        }
        match remove_if_present(&item.path()) {
            Ok(()) if is_unlisted_copy => removed_copies += 1,
            Ok(()) => {}
            Err(error) => first_failure = first_failure.and(Err(error)),
        }
    }
    first_failure.map(|()| removed_copies)
}

fn is_copy_file_name(name: &str) -> bool {
    name.strip_suffix(COPY_FILE_EXTENSION).is_some_and(|hash| {
        hash.len() == SHA256_HEX_LENGTH
            && hash
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    })
}

fn is_pending_copy_file_name(name: &str) -> bool {
    name.strip_suffix(PENDING_SUFFIX)
        .is_some_and(is_copy_file_name)
}

fn replace_file_atomically(destination: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(folder) = destination.parent() {
        fs::create_dir_all(folder)?;
    }
    let pending = pending_path_of(destination);
    let written = (|| {
        let mut file = File::create(&pending)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        fs::rename(&pending, destination)
    })();
    if written.is_err() {
        let _ = fs::remove_file(&pending);
    }
    written
}

fn pending_path_of(destination: &Path) -> PathBuf {
    let mut name = destination.as_os_str().to_owned();
    name.push(PENDING_SUFFIX);
    PathBuf::from(name)
}

fn remove_if_present(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// SHA-256 of the index each version writes for `sample_index`. A changed field under the same
    /// version would read an older index wrongly.
    const INDEX_HASHES_BY_VERSION: &[(u32, &str)] = &[(
        1,
        "b3b9c8d078ee519c6487f9d719df520532da56460e13f7f3445112a12565b15d",
    )];

    const VERSION_1_INDEX: &str = r#"{"version":1,"entries":[{"key":"https://example.org/docs/guide.md","finalAddress":"https://example.org/docs/guide.md","encoding":"windows-1252","etag":"\"guide-v1\"","lastModified":"Tue, 01 Dec 2026 10:00:00 GMT","fetchedAtMs":1796119200000,"sizeBytes":7,"imagesAllowed":true,"lastUse":4}]}"#;

    fn entry(key: &str, size_bytes: u64) -> CacheEntry {
        CacheEntry {
            key: key.to_owned(),
            final_address: key.to_owned(),
            encoding: "UTF-8".to_owned(),
            etag: Some("\"v1\"".to_owned()),
            last_modified: None,
            fetched_at_ms: 1_796_119_200_000,
            size_bytes,
            images_allowed: false,
            last_use: 0,
        }
    }

    fn sample_index() -> CacheIndex {
        let mut index = CacheIndex::default();
        index.insert(CacheEntry {
            encoding: "windows-1252".to_owned(),
            etag: Some("\"guide-v1\"".to_owned()),
            last_modified: Some("Tue, 01 Dec 2026 10:00:00 GMT".to_owned()),
            images_allowed: true,
            ..entry("https://example.org/docs/guide.md", 7)
        });
        index
    }

    fn file_names_in(folder: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(folder)
            .unwrap()
            .map(|item| item.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    fn write_index_text(folder: &Path, text: &str) {
        fs::write(folder.join(INDEX_FILE_NAME), text).unwrap();
    }

    #[test]
    fn names_a_copy_for_a_hash_of_its_key_whatever_the_address_holds() {
        for key in [
            "https://example.org/docs/guide.md",
            "https://example.org/..%2F..%2Fwindows/win.ini",
            "https://example.org/con.md?name=nul:stream",
        ] {
            let name = copy_file_name(key);

            assert!(is_copy_file_name(&name), "{name}");
            assert_eq!(name.len(), SHA256_HEX_LENGTH + COPY_FILE_EXTENSION.len());
        }
        assert_ne!(
            copy_file_name("https://example.org/a.md"),
            copy_file_name("https://example.org/A.md")
        );
    }

    #[test]
    fn saves_and_loads_the_index_with_every_field() {
        let folder = tempfile::tempdir().unwrap();
        let index = sample_index();

        save_index(folder.path(), &index).unwrap();
        let (loaded, opening) = load_index(folder.path()).unwrap();

        assert_eq!(opening, IndexOpening::Opened);
        assert_eq!(loaded, index);
        assert_eq!(file_names_in(folder.path()), [INDEX_FILE_NAME]);
    }

    #[test]
    fn never_saves_an_index_larger_than_it_reads_back() {
        let folder = tempfile::tempdir().unwrap();
        save_index(folder.path(), &sample_index()).unwrap();
        let mut oversized = CacheIndex::default();
        for number in 0..10 {
            let quotes = "\"".repeat(1_000_000);
            oversized.insert(CacheEntry {
                etag: None,
                ..entry(&format!("https://example.org/{number}/{quotes}"), 1)
            });
        }

        let saved = save_index(folder.path(), &oversized);

        assert!(saved.is_err());
        assert_eq!(load_index(folder.path()).unwrap().0, sample_index());
    }

    #[test]
    fn a_missing_index_starts_an_empty_cache() {
        let folder = tempfile::tempdir().unwrap();

        let (index, opening) = load_index(&folder.path().join("not-yet-made")).unwrap();

        assert_eq!(opening, IndexOpening::Created);
        assert_eq!(index.copy_count(), 0);
    }

    #[test]
    fn reads_an_index_written_by_version_1() {
        let folder = tempfile::tempdir().unwrap();
        write_index_text(folder.path(), VERSION_1_INDEX);

        let (index, opening) = load_index(folder.path()).unwrap();

        assert_eq!(opening, IndexOpening::Opened);
        let mut expected = sample_index();
        expected
            .entries
            .values_mut()
            .for_each(|entry| entry.last_use = 4);
        assert_eq!(index, expected);
    }

    #[test]
    fn the_index_format_of_a_version_never_changes() {
        let folder = tempfile::tempdir().unwrap();
        save_index(folder.path(), &sample_index()).unwrap();
        let written = fs::read(folder.path().join(INDEX_FILE_NAME)).unwrap();
        let index_hash = format!("{:x}", Sha256::digest(&written));

        let recorded = INDEX_HASHES_BY_VERSION
            .iter()
            .find(|(version, _)| *version == CACHE_INDEX_VERSION)
            .map(|(_, hash)| *hash);

        assert_eq!(
            recorded,
            Some(index_hash.as_str()),
            "raise the index version and record its hash instead of changing a format in use"
        );
        let mut version_1 = sample_index();
        version_1
            .entries
            .values_mut()
            .for_each(|entry| entry.last_use = 4);
        assert_eq!(parse_index(VERSION_1_INDEX.as_bytes()), Some(version_1));
    }

    #[test]
    fn corrupt_index_moved_aside_and_rebuilt() {
        let folder = tempfile::tempdir().unwrap();
        let listed = "https://example.org/a.md";
        write_copy(folder.path(), listed, b"# A\n").unwrap();
        write_index_text(folder.path(), "{\"version\":1,\"entries\":[{\"key\":");

        let (index, opening) = load_index(folder.path()).unwrap();

        assert_eq!(opening, IndexOpening::SetAside);
        assert_eq!(index.copy_count(), 0);
        assert_eq!(
            fs::read_to_string(folder.path().join(SET_ASIDE_INDEX_FILE_NAME)).unwrap(),
            "{\"version\":1,\"entries\":[{\"key\":"
        );
        assert_eq!(file_names_in(folder.path()), [SET_ASIDE_INDEX_FILE_NAME]);
        save_index(folder.path(), &index).unwrap();
        assert_eq!(load_index(folder.path()).unwrap().1, IndexOpening::Opened);
    }

    #[test]
    fn sets_aside_an_index_of_another_version_or_with_an_invalid_entry() {
        let invalid_entries = [
            r#"{"version":2,"entries":[]}"#.to_owned(),
            r#"{"version":0,"entries":[]}"#.to_owned(),
            r#"{"version":1,"entries":[],"extra":true}"#.to_owned(),
            r#"[]"#.to_owned(),
            VERSION_1_INDEX.replace(
                "\"key\":\"https://example.org/docs/guide.md\"",
                "\"key\":\"C:\\\\Users\\\\tester\\\\secret.md\"",
            ),
            VERSION_1_INDEX.replace(
                "\"finalAddress\":\"https://example.org/docs/guide.md\"",
                "\"finalAddress\":\"http://example.org/docs/guide.md\"",
            ),
            VERSION_1_INDEX.replace("windows-1252", "no-such-encoding"),
            VERSION_1_INDEX.replace("\"sizeBytes\":7", "\"sizeBytes\":20971521"),
            VERSION_1_INDEX.replace("\\\"guide-v1\\\"", "a\\r\\nX: y"),
            VERSION_1_INDEX.replace("Tue, 01", "Tue,\\u0000 01"),
            VERSION_1_INDEX.replace("\"lastUse\":4", "\"lastUse\":4,\"path\":\"C:/x\""),
        ];
        for text in invalid_entries {
            let folder = tempfile::tempdir().unwrap();
            write_index_text(folder.path(), &text);

            let (index, opening) = load_index(folder.path()).unwrap();

            assert_eq!(
                (opening, index.copy_count()),
                (IndexOpening::SetAside, 0),
                "{text}"
            );
        }
    }

    #[test]
    fn sets_aside_an_index_with_the_same_key_twice() {
        let folder = tempfile::tempdir().unwrap();
        let entry_text = VERSION_1_INDEX
            .trim_start_matches(r#"{"version":1,"entries":["#)
            .trim_end_matches("]}");
        write_index_text(
            folder.path(),
            &format!(r#"{{"version":1,"entries":[{entry_text},{entry_text}]}}"#),
        );

        let (_, opening) = load_index(folder.path()).unwrap();

        assert_eq!(opening, IndexOpening::SetAside);
    }

    #[test]
    fn sets_aside_an_index_over_the_size_limit_without_reading_all_of_it() {
        let folder = tempfile::tempdir().unwrap();
        let padding = " ".repeat(usize::try_from(MAX_INDEX_BYTES).unwrap());
        write_index_text(
            folder.path(),
            &format!(r#"{{"version":1,"entries":[]{padding}}}"#),
        );

        let (_, opening) = load_index(folder.path()).unwrap();

        assert_eq!(opening, IndexOpening::SetAside);
    }

    #[test]
    fn removes_copies_and_unfinished_writes_the_index_does_not_list_and_nothing_else() {
        let folder = tempfile::tempdir().unwrap();
        let mut index = CacheIndex::default();
        index.insert(entry("https://example.org/kept.md", 4));
        write_copy(folder.path(), "https://example.org/kept.md", b"kept").unwrap();
        write_copy(folder.path(), "https://example.org/orphan.md", b"lost").unwrap();
        let unfinished = format!(
            "{}{PENDING_SUFFIX}",
            copy_file_name("https://example.org/x.md")
        );
        fs::write(folder.path().join(&unfinished), b"half").unwrap();
        fs::write(folder.path().join("notes.md"), b"not the cache's").unwrap();
        fs::write(folder.path().join("ABC.copy"), b"not a hash name").unwrap();
        save_index(folder.path(), &index).unwrap();

        let (loaded, _) = load_index(folder.path()).unwrap();

        assert_eq!(loaded, index);
        let mut expected = vec![
            "ABC.copy".to_owned(),
            INDEX_FILE_NAME.to_owned(),
            copy_file_name("https://example.org/kept.md"),
            "notes.md".to_owned(),
        ];
        expected.sort();
        assert_eq!(file_names_in(folder.path()), expected);
    }

    #[cfg(windows)]
    #[test]
    fn an_unlisted_copy_that_cannot_be_removed_yet_does_not_stop_the_index_from_loading() {
        use std::os::windows::fs::OpenOptionsExt;

        let folder = tempfile::tempdir().unwrap();
        let orphan = "https://example.org/orphan.md";
        write_copy(folder.path(), orphan, b"lost").unwrap();
        save_index(folder.path(), &sample_index()).unwrap();
        let held_open = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(folder.path().join(copy_file_name(orphan)))
            .unwrap();

        let loaded = load_index(folder.path()).unwrap();
        drop(held_open);

        assert_eq!(loaded, (sample_index(), IndexOpening::Opened));
        load_index(folder.path()).unwrap();
        assert_eq!(file_names_in(folder.path()), [INDEX_FILE_NAME]);
    }

    #[test]
    fn reads_a_copy_back_only_when_its_length_is_the_one_recorded() {
        let folder = tempfile::tempdir().unwrap();
        let key = "https://example.org/a.md";
        write_copy(folder.path(), key, b"# A\n").unwrap();

        assert_eq!(
            read_copy(folder.path(), &entry(key, 4)).unwrap(),
            Some(b"# A\n".to_vec())
        );
        assert_eq!(read_copy(folder.path(), &entry(key, 3)).unwrap(), None);
        assert_eq!(read_copy(folder.path(), &entry(key, 5)).unwrap(), None);
        assert_eq!(
            read_copy(folder.path(), &entry("https://example.org/b.md", 4)).unwrap(),
            None
        );
    }

    #[test]
    fn a_written_copy_leaves_no_unfinished_file_behind() {
        let folder = tempfile::tempdir().unwrap();
        let key = "https://example.org/a.md";

        write_copy(folder.path(), key, b"first").unwrap();
        write_copy(folder.path(), key, b"second").unwrap();

        assert_eq!(file_names_in(folder.path()), [copy_file_name(key)]);
        assert_eq!(
            fs::read(folder.path().join(copy_file_name(key))).unwrap(),
            b"second"
        );
    }

    #[test]
    fn removing_the_cache_files_keeps_every_other_file() {
        let folder = tempfile::tempdir().unwrap();
        let mut index = CacheIndex::default();
        index.insert(entry("https://example.org/a.md", 1));
        write_copy(folder.path(), "https://example.org/a.md", b"a").unwrap();
        save_index(folder.path(), &index).unwrap();
        fs::write(folder.path().join(SET_ASIDE_INDEX_FILE_NAME), b"{").unwrap();
        fs::write(folder.path().join("notes.md"), b"not the cache's").unwrap();

        let removed = remove_cache_files(folder.path()).unwrap();

        assert_eq!(removed, 1);
        assert_eq!(file_names_in(folder.path()), ["notes.md"]);
    }

    #[test]
    fn the_most_recent_use_has_the_highest_number() {
        let mut index = CacheIndex::default();
        index.insert(entry("https://example.org/a.md", 1));
        index.insert(entry("https://example.org/b.md", 1));

        index.mark_used("https://example.org/a.md");

        let last_use = |key: &str| index.get(key).unwrap().last_use;
        assert!(last_use("https://example.org/a.md") > last_use("https://example.org/b.md"));
        assert_eq!(index.total_bytes(), 2);
    }
}
