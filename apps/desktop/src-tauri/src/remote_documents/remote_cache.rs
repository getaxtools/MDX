use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use serde::Serialize;
use thiserror::Error;

use crate::documents::{DecodedText, decode_document_bytes_as, encoding_for_label};

use super::cache_index::{
    CacheEntry, CacheIndex, is_valid_entry, load_index, read_copy, remove_cache_files, remove_copy,
    save_index, write_copy,
};
use super::document_fetch::FetchedDocument;
use super::remote_fetcher::Validators;
use super::response_limits::MAX_DOCUMENT_BYTES;
use super::web_key::{is_canonical_web_key, is_web_address};

/// Why an offline copy could not be used; the window shows the message `errors.remoteCache.<code>`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error, Serialize)]
#[serde(tag = "code", rename_all = "camelCase")]
pub enum RemoteCacheError {
    #[error("the request was invalid")]
    InvalidRequest,
    #[error("the document is not stored on this PC")]
    NotStored,
    #[error("the offline copies could not be read or written")]
    StorageUnavailable,
}

impl From<io::Error> for RemoteCacheError {
    fn from(_: io::Error) -> Self {
        Self::StorageUnavailable
    }
}

/// A fetched document to keep under the key the window gave it.
pub struct CopyToStore<'a> {
    pub key: &'a str,
    pub document: &'a FetchedDocument,
    pub fetched_at_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StoreOutcome {
    Stored,
    /// The copy is larger than the cache may hold, so none is kept for its key.
    NotStored,
}

/// An offline copy as it reads back: the same text the fetch showed, and what was known of it.
#[derive(Debug, PartialEq, Eq)]
pub struct StoredCopy {
    pub final_address: String,
    pub decoded: DecodedText,
    pub validators: Validators,
    pub fetched_at_ms: u64,
    pub images_allowed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheSize {
    pub bytes: u64,
    pub copies: usize,
}

/// Offline copies of web documents in the folder it is given. Only web keys are stored, so a local
/// or protected note never is.
pub struct RemoteCache {
    folder: PathBuf,
    /// Read on first use, so starting the app reads nothing from the cache.
    index: Mutex<Option<CacheIndex>>,
}

impl RemoteCache {
    pub fn new(folder: &Path) -> Self {
        Self {
            folder: folder.to_path_buf(),
            index: Mutex::new(None),
        }
    }

    /// Keeps a fetched copy. The index is saved before the file of an old copy is removed, so a file
    /// left behind is unlisted and removed the next time the cache is read.
    pub fn store(&self, copy: &CopyToStore<'_>) -> Result<StoreOutcome, RemoteCacheError> {
        let document = copy.document;
        if !is_canonical_web_key(copy.key) || !is_web_address(&document.final_address) {
            return Err(RemoteCacheError::InvalidRequest);
        }
        let size_bytes = u64::try_from(document.bytes.len()).unwrap_or(u64::MAX);
        if size_bytes > MAX_DOCUMENT_BYTES {
            return self.with_index(|folder, index| {
                forget_copy(folder, index, copy.key)?;
                Ok(StoreOutcome::NotStored)
            });
        }
        let mut entry = entry_for(copy, size_bytes);
        if !is_valid_entry(&entry) {
            return Err(RemoteCacheError::InvalidRequest);
        }
        self.with_index(|folder, index| {
            write_copy(folder, copy.key, &document.bytes)?;
            entry.images_allowed = index.get(copy.key).is_some_and(|old| old.images_allowed);
            index.insert(entry);
            save_index(folder, index)?;
            Ok(StoreOutcome::Stored)
        })
    }

    /// The stored copy of a web document; a copy that is gone or damaged is forgotten and reported
    /// as not stored.
    pub fn open(&self, key: &str) -> Result<StoredCopy, RemoteCacheError> {
        if !is_canonical_web_key(key) {
            return Err(RemoteCacheError::InvalidRequest);
        }
        self.with_index(|folder, index| {
            let entry = index.get(key).cloned().ok_or(RemoteCacheError::NotStored)?;
            let encoding = encoding_for_label(&entry.encoding);
            let (Some(bytes), Some(encoding)) = (read_copy(folder, &entry)?, encoding) else {
                forget_copy(folder, index, key)?;
                return Err(RemoteCacheError::NotStored);
            };
            index.mark_used(key);
            // Not recording the use only makes this copy older for eviction; the copy still opens.
            let _ = save_index(folder, index);
            Ok(StoredCopy {
                decoded: decode_document_bytes_as(&bytes, encoding),
                final_address: entry.final_address,
                validators: Validators {
                    etag: entry.etag,
                    last_modified: entry.last_modified,
                },
                fetched_at_ms: entry.fetched_at_ms,
                images_allowed: entry.images_allowed,
            })
        })
    }

    /// Records that the user allowed web images in this document, kept with its copy.
    pub fn allow_images(&self, key: &str) -> Result<(), RemoteCacheError> {
        if !is_canonical_web_key(key) {
            return Err(RemoteCacheError::InvalidRequest);
        }
        self.with_index(|folder, index| {
            if !index.allow_images(key) {
                return Err(RemoteCacheError::NotStored);
            }
            Ok(save_index(folder, index)?)
        })
    }

    pub fn size(&self) -> Result<CacheSize, RemoteCacheError> {
        self.with_index(|_, index| {
            Ok(CacheSize {
                bytes: index.total_bytes(),
                copies: index.copy_count(),
            })
        })
    }

    /// Removes every copy, the index and a set-aside index; returns how many copies were removed.
    pub fn clear(&self) -> Result<usize, RemoteCacheError> {
        let mut index = self.index.lock().unwrap_or_else(PoisonError::into_inner);
        let removed = remove_cache_files(&self.folder);
        // The index file is removed even when a copy is not, so a copy left behind is unlisted and
        // removed the next time the cache is read.
        *index = removed.is_ok().then(CacheIndex::default);
        let _ = std::fs::remove_dir(&self.folder);
        Ok(removed?)
    }

    fn with_index<T>(
        &self,
        work: impl FnOnce(&Path, &mut CacheIndex) -> Result<T, RemoteCacheError>,
    ) -> Result<T, RemoteCacheError> {
        let mut loaded = self.index.lock().unwrap_or_else(PoisonError::into_inner);
        if loaded.is_none() {
            *loaded = Some(load_index(&self.folder)?.0);
        }
        let result = match loaded.as_mut() {
            Some(index) => work(&self.folder, index),
            None => Err(RemoteCacheError::StorageUnavailable),
        };
        if matches!(result, Err(RemoteCacheError::StorageUnavailable)) {
            // What is in memory may differ from the saved index now, so it is read again.
            *loaded = None;
        }
        result
    }
}

fn entry_for(copy: &CopyToStore<'_>, size_bytes: u64) -> CacheEntry {
    let document = copy.document;
    CacheEntry {
        key: copy.key.to_owned(),
        final_address: document.final_address.clone(),
        encoding: document.decoded.encoding.to_owned(),
        etag: document.validators.etag.clone(),
        last_modified: document.validators.last_modified.clone(),
        fetched_at_ms: copy.fetched_at_ms,
        size_bytes,
        images_allowed: false,
        last_use: 0,
    }
}

/// A file that cannot be removed now is unlisted already, so the next read of the cache removes it.
fn remove_copy_files(folder: &Path, keys: &[String]) {
    for key in keys {
        let _ = remove_copy(folder, key);
    }
}

fn forget_copy(folder: &Path, index: &mut CacheIndex, key: &str) -> Result<(), RemoteCacheError> {
    if index.remove(key).is_some() {
        save_index(folder, index)?;
        remove_copy_files(folder, &[key.to_owned()]);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::super::cache_index::{copy_file_name, load_index};
    use super::*;
    use crate::documents::decode_document_bytes;

    const GUIDE: &str = "https://example.org/docs/guide.md";
    const FETCHED_AT_MS: u64 = 1_796_119_200_000;

    fn fetched(final_address: &str, bytes: &[u8]) -> FetchedDocument {
        FetchedDocument {
            final_address: final_address.to_owned(),
            bytes: bytes.to_vec(),
            decoded: decode_document_bytes(bytes),
            validators: Validators {
                etag: Some("\"guide-v1\"".to_owned()),
                last_modified: Some("Tue, 01 Dec 2026 10:00:00 GMT".to_owned()),
            },
        }
    }

    fn store(cache: &RemoteCache, key: &str, document: &FetchedDocument) -> StoreOutcome {
        cache
            .store(&CopyToStore {
                key,
                document,
                fetched_at_ms: FETCHED_AT_MS,
            })
            .unwrap()
    }

    fn file_names_in(folder: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(folder)
            .unwrap()
            .map(|item| item.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn write_and_read_back_gives_the_text_validators_and_fetch_time() {
        let folder = tempfile::tempdir().unwrap();
        let document = fetched("https://mirror.example.org/guide.md", b"# Guide\n");

        let outcome = store(&RemoteCache::new(folder.path()), GUIDE, &document);
        let copy = RemoteCache::new(folder.path()).open(GUIDE).unwrap();

        assert_eq!(outcome, StoreOutcome::Stored);
        assert_eq!(
            copy,
            StoredCopy {
                final_address: "https://mirror.example.org/guide.md".to_owned(),
                decoded: document.decoded,
                validators: document.validators,
                fetched_at_ms: FETCHED_AT_MS,
                images_allowed: false,
            }
        );
    }

    #[test]
    fn write_and_read_back_keeps_the_bytes_and_their_encoding() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let byte_order_mark = b"\xEF\xBB\xBF# Byte order mark\r\n";
        let legacy = b"# Caf\xE9 \x93menu\x94\n";
        let mut named_charset = fetched(GUIDE, legacy);
        named_charset.decoded = decode_document_bytes_as(legacy, encoding_rs::WINDOWS_1252);
        let cases = [
            (
                "https://example.org/bom.md",
                fetched(GUIDE, byte_order_mark),
            ),
            ("https://example.org/guessed.md", fetched(GUIDE, legacy)),
            ("https://example.org/named.md", named_charset),
        ];

        for (key, document) in &cases {
            store(&cache, key, document);

            let copy = RemoteCache::new(folder.path()).open(key).unwrap();

            assert_eq!(copy.decoded, document.decoded, "{key}");
            assert_eq!(
                fs::read(folder.path().join(copy_file_name(key))).unwrap(),
                document.bytes
            );
        }
    }

    #[test]
    fn portable_location_keeps_every_file_in_the_folder_it_is_given() {
        let portable = tempfile::tempdir().unwrap();
        let cache_folder = portable.path().join("Cache").join("remote");
        let cache = RemoteCache::new(&cache_folder);

        store(&cache, GUIDE, &fetched(GUIDE, b"# Guide\n"));

        assert_eq!(file_names_in(portable.path()), ["Cache"]);
        assert_eq!(file_names_in(&portable.path().join("Cache")), ["remote"]);
        assert_eq!(
            file_names_in(&cache_folder),
            [copy_file_name(GUIDE), "index.json".to_owned()]
        );
        assert!(RemoteCache::new(&cache_folder).open(GUIDE).is_ok());
    }

    #[test]
    fn a_new_copy_replaces_the_old_one_and_keeps_the_image_choice() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        store(&cache, GUIDE, &fetched(GUIDE, b"# Old\n"));
        cache.allow_images(GUIDE).unwrap();

        store(&cache, GUIDE, &fetched(GUIDE, b"# New text\n"));

        let copy = RemoteCache::new(folder.path()).open(GUIDE).unwrap();
        assert_eq!(copy.decoded.text, "# New text\n");
        assert!(copy.images_allowed);
        assert_eq!(
            cache.size().unwrap(),
            CacheSize {
                bytes: 11,
                copies: 1
            }
        );
    }

    #[test]
    fn remembers_image_consent_per_document_key() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let other = "https://example.org/other.md";
        store(&cache, GUIDE, &fetched(GUIDE, b"# Guide\n"));
        store(&cache, other, &fetched(other, b"# Other\n"));

        cache.allow_images(GUIDE).unwrap();

        let reopened = RemoteCache::new(folder.path());
        assert!(reopened.open(GUIDE).unwrap().images_allowed);
        assert!(!reopened.open(other).unwrap().images_allowed);
        assert_eq!(
            cache.allow_images("https://example.org/never-fetched.md"),
            Err(RemoteCacheError::NotStored)
        );
    }

    #[test]
    fn missing_entry_reported_as_not_stored() {
        let folder = tempfile::tempdir().unwrap();

        let result = RemoteCache::new(folder.path()).open(GUIDE);

        assert_eq!(result, Err(RemoteCacheError::NotStored));
    }

    #[test]
    fn offline_copy_missing_or_damaged_is_forgotten_and_reported_as_not_stored() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let damaged = "https://example.org/damaged.md";
        store(&cache, GUIDE, &fetched(GUIDE, b"# Guide\n"));
        store(&cache, damaged, &fetched(damaged, b"# Damaged\n"));
        fs::remove_file(folder.path().join(copy_file_name(GUIDE))).unwrap();
        fs::write(folder.path().join(copy_file_name(damaged)), b"# Dam").unwrap();

        let missing = cache.open(GUIDE);
        let shortened = cache.open(damaged);

        assert_eq!(missing, Err(RemoteCacheError::NotStored));
        assert_eq!(shortened, Err(RemoteCacheError::NotStored));
        assert_eq!(
            cache.size().unwrap(),
            CacheSize {
                bytes: 0,
                copies: 0
            }
        );
        assert_eq!(file_names_in(folder.path()), ["index.json"]);
    }

    #[test]
    fn stores_and_opens_only_web_keys_so_a_local_or_protected_note_is_never_kept() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let document = fetched(GUIDE, b"# Secret\n");
        for key in [
            r"C:\Users\tester\Documents\MDX Notes\protected\secret.md",
            "c:/users/tester/documents/mdx notes/protected/secret.md",
            "untitled:1",
            "http://example.org/a.md",
            "https://Example.org/a.md",
            "https://example.org/a.md#part",
        ] {
            let stored = cache.store(&CopyToStore {
                key,
                document: &document,
                fetched_at_ms: FETCHED_AT_MS,
            });

            assert_eq!(stored, Err(RemoteCacheError::InvalidRequest), "{key}");
            assert_eq!(cache.open(key), Err(RemoteCacheError::InvalidRequest));
            assert_eq!(
                cache.allow_images(key),
                Err(RemoteCacheError::InvalidRequest)
            );
        }
        assert!(!folder.path().exists() || file_names_in(folder.path()).is_empty());
    }

    #[test]
    fn refuses_a_final_address_the_address_rules_do_not_accept() {
        let folder = tempfile::tempdir().unwrap();
        let document = fetched("file:///C:/Windows/win.ini", b"# Guide\n");

        let stored = RemoteCache::new(folder.path()).store(&CopyToStore {
            key: GUIDE,
            document: &document,
            fetched_at_ms: FETCHED_AT_MS,
        });

        assert_eq!(stored, Err(RemoteCacheError::InvalidRequest));
    }

    #[test]
    fn never_keeps_a_copy_over_the_document_size_cap() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        store(&cache, GUIDE, &fetched(GUIDE, b"# Old\n"));
        let cap = usize::try_from(MAX_DOCUMENT_BYTES).unwrap();
        let oversized = fetched(GUIDE, &vec![b'a'; cap + 1]);

        let outcome = store(&cache, GUIDE, &oversized);

        assert_eq!(outcome, StoreOutcome::NotStored);
        assert_eq!(cache.open(GUIDE), Err(RemoteCacheError::NotStored));
        assert_eq!(file_names_in(folder.path()), ["index.json"]);
    }

    #[test]
    fn keeps_a_copy_of_exactly_the_document_size_cap() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let cap = usize::try_from(MAX_DOCUMENT_BYTES).unwrap();

        let outcome = store(&cache, GUIDE, &fetched(GUIDE, &vec![b'a'; cap]));

        assert_eq!(outcome, StoreOutcome::Stored);
        assert_eq!(cache.open(GUIDE).unwrap().decoded.text.len(), cap);
    }

    #[test]
    fn opening_a_copy_records_its_use_across_a_restart() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let other = "https://example.org/other.md";
        store(
            &cache,
            GUIDE,
            &fetched(
                GUIDE,
                b"# Guide
",
            ),
        );
        store(
            &cache,
            other,
            &fetched(
                other,
                b"# Other
",
            ),
        );

        cache.open(GUIDE).unwrap();

        let (index, _) = load_index(folder.path()).unwrap();
        let last_use = |key: &str| index.get(key).unwrap().last_use;
        assert!(last_use(GUIDE) > last_use(other));
    }

    #[test]
    fn refuses_a_copy_whose_entry_the_index_would_not_read_back() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        for etag in [
            "\"v1\"
Set-Cookie: a=b",
            &"a".repeat(257),
        ] {
            let mut document = fetched(
                GUIDE,
                b"# Guide
",
            );
            document.validators.etag = Some(etag.to_owned());

            let stored = cache.store(&CopyToStore {
                key: GUIDE,
                document: &document,
                fetched_at_ms: FETCHED_AT_MS,
            });

            assert_eq!(stored, Err(RemoteCacheError::InvalidRequest), "{etag}");
        }
        assert!(!folder.path().exists() || file_names_in(folder.path()).is_empty());
    }

    #[cfg(windows)]
    fn hold_open(path: &Path) -> fs::File {
        use std::os::windows::fs::OpenOptionsExt;

        fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(path)
            .unwrap()
    }

    #[cfg(windows)]
    #[test]
    fn a_copy_too_large_to_keep_never_brings_back_an_old_copy_that_could_not_be_removed() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        store(
            &cache,
            GUIDE,
            &fetched(
                GUIDE, b"# Old
",
            ),
        );
        let held_open = hold_open(&folder.path().join(copy_file_name(GUIDE)));
        let cap = usize::try_from(MAX_DOCUMENT_BYTES).unwrap();

        let outcome = store(&cache, GUIDE, &fetched(GUIDE, &vec![b'a'; cap + 1]));
        drop(held_open);

        assert_eq!(outcome, StoreOutcome::NotStored);
        let restarted = RemoteCache::new(folder.path());
        assert_eq!(restarted.open(GUIDE), Err(RemoteCacheError::NotStored));
        assert_eq!(file_names_in(folder.path()), ["index.json"]);
    }

    #[cfg(windows)]
    #[test]
    fn clearing_with_a_copy_that_cannot_be_removed_reports_it_and_removes_it_later() {
        let folder = tempfile::tempdir().unwrap();
        let cache_folder = folder.path().join("remote");
        let cache = RemoteCache::new(&cache_folder);
        let other = "https://example.org/other.md";
        store(
            &cache,
            GUIDE,
            &fetched(
                GUIDE,
                b"# Guide
",
            ),
        );
        store(
            &cache,
            other,
            &fetched(
                other,
                b"# Other
",
            ),
        );
        let held_open = hold_open(&cache_folder.join(copy_file_name(GUIDE)));

        let cleared = cache.clear();
        let left_behind = file_names_in(&cache_folder);
        drop(held_open);

        assert_eq!(cleared, Err(RemoteCacheError::StorageUnavailable));
        assert_eq!(left_behind, [copy_file_name(GUIDE)]);
        assert_eq!(cache.open(GUIDE), Err(RemoteCacheError::NotStored));
        assert_eq!(
            cache.size().unwrap(),
            CacheSize {
                bytes: 0,
                copies: 0
            }
        );
        assert!(file_names_in(&cache_folder).is_empty());
    }

    #[test]
    fn clearing_removes_every_copy_and_the_index() {
        let folder = tempfile::tempdir().unwrap();
        let cache_folder = folder.path().join("remote");
        let cache = RemoteCache::new(&cache_folder);
        store(&cache, GUIDE, &fetched(GUIDE, b"# Guide\n"));
        store(
            &cache,
            "https://example.org/b.md",
            &fetched(GUIDE, b"# B\n"),
        );

        let cleared = cache.clear().unwrap();

        assert_eq!(cleared, 2);
        assert!(!cache_folder.exists());
        assert_eq!(
            cache.size().unwrap(),
            CacheSize {
                bytes: 0,
                copies: 0
            }
        );
        assert_eq!(cache.open(GUIDE), Err(RemoteCacheError::NotStored));
    }

    #[test]
    fn a_corrupt_index_leaves_an_empty_cache_that_stores_again() {
        let folder = tempfile::tempdir().unwrap();
        store(
            &RemoteCache::new(folder.path()),
            GUIDE,
            &fetched(GUIDE, b"# Guide\n"),
        );
        fs::write(folder.path().join("index.json"), b"not json").unwrap();
        let cache = RemoteCache::new(folder.path());

        let missing = cache.open(GUIDE);
        let stored_again = store(&cache, GUIDE, &fetched(GUIDE, b"# Guide\n"));

        assert_eq!(missing, Err(RemoteCacheError::NotStored));
        assert_eq!(stored_again, StoreOutcome::Stored);
        assert_eq!(
            file_names_in(folder.path()),
            [
                copy_file_name(GUIDE),
                "index.corrupt.json".to_owned(),
                "index.json".to_owned()
            ]
        );
    }

    #[test]
    fn reports_storage_unavailable_when_the_folder_cannot_be_written() {
        let folder = tempfile::tempdir().unwrap();
        let blocked = folder.path().join("a-file");
        fs::write(&blocked, b"").unwrap();

        let stored = RemoteCache::new(&blocked).store(&CopyToStore {
            key: GUIDE,
            document: &fetched(GUIDE, b"# Guide\n"),
            fetched_at_ms: FETCHED_AT_MS,
        });

        assert_eq!(stored, Err(RemoteCacheError::StorageUnavailable));
    }

    #[test]
    fn serializes_errors_as_a_code_for_the_window() {
        assert_eq!(
            serde_json::to_string(&RemoteCacheError::NotStored).unwrap(),
            r#"{"code":"notStored"}"#
        );
        assert_eq!(
            serde_json::to_string(&RemoteCacheError::StorageUnavailable).unwrap(),
            r#"{"code":"storageUnavailable"}"#
        );
    }
}
