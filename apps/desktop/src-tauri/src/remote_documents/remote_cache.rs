use std::collections::HashSet;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, PoisonError};

use serde::Serialize;
use thiserror::Error;

use crate::attachments::ImageKind;
use crate::documents::{DecodedText, decode_document_bytes_as, encoding_for_label};

use super::cache_eviction::{CacheLimit, copies_to_remove};
use super::cache_index::{
    CacheEntry, CacheIndex, CopyKind, CopyName, is_valid_entry, load_index, read_copy,
    remove_cache_files, remove_copy, save_index, write_copy,
};
use super::document_fetch::FetchedDocument;
use super::remote_fetcher::Validators;
use super::remote_images::MAX_REMOTE_IMAGE_BYTES;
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
    #[error("the copy could not be saved")]
    NotSaved,
    #[error("the stored copy is not the version shown")]
    OtherVersionStored,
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
    /// `RemoteCache::clear_count` before the fetch began, so a copy fetched across a clear is
    /// never kept.
    pub clear_count_at_fetch: u64,
}

/// A fetched picture to keep under its own address; the document that embeds it keeps its own copy.
pub struct PictureToStore<'a> {
    pub key: &'a str,
    pub final_address: &'a str,
    pub bytes: &'a [u8],
    pub fetched_at_ms: u64,
    /// `RemoteCache::clear_count` before the fetch began, so a picture fetched across a clear is
    /// never kept.
    pub clear_count_at_fetch: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StoreOutcome {
    Stored,
    /// The copy is larger than the cache may hold, so none is kept for its key.
    NotStored,
    /// The offline copies were cleared while the document was fetched.
    ClearedDuringFetch,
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
/// or protected note never is. The cache stays within its limit, but never by removing the copy of
/// a tab that is open in any window.
pub struct RemoteCache {
    folder: PathBuf,
    /// Read on first use, so starting the app reads nothing from the cache.
    index: Mutex<Option<CacheIndex>>,
    /// Changed only while the index is locked, so a store sees every clear that came before it.
    clears: AtomicU64,
    /// Changed only while the index is locked, so a store that finishes after a lower limit is set
    /// keeps to it.
    limit: Mutex<CacheLimit>,
}

impl RemoteCache {
    pub fn new(folder: &Path) -> Self {
        Self {
            folder: folder.to_path_buf(),
            index: Mutex::new(None),
            clears: AtomicU64::new(0),
            limit: Mutex::new(CacheLimit::default()),
        }
    }

    pub fn clear_count(&self) -> u64 {
        self.clears.load(Ordering::SeqCst)
    }

    /// Keeps a fetched copy, then removes the least recently used copies of closed documents until
    /// the cache fits its limit. The new copy is kept like an open tab's, as it is about to be shown.
    /// The index is saved before any file is removed, so a copy whose file stays behind is unlisted
    /// and removed the next time the cache is read. A new version that does not fit leaves an open
    /// tab's older copy in place.
    pub fn store(
        &self,
        copy: &CopyToStore<'_>,
        open_tab_keys: &HashSet<String>,
    ) -> Result<StoreOutcome, RemoteCacheError> {
        let document = copy.document;
        if !is_canonical_web_key(copy.key) || !is_web_address(&document.final_address) {
            return Err(RemoteCacheError::InvalidRequest);
        }
        let size_bytes = u64::try_from(document.bytes.len()).unwrap_or(u64::MAX);
        let mut entry = entry_for(copy, size_bytes);
        if size_bytes <= MAX_DOCUMENT_BYTES && !is_valid_entry(&entry) {
            return Err(RemoteCacheError::InvalidRequest);
        }
        self.with_index(|folder, index| {
            if self.clear_count() != copy.clear_count_at_fetch {
                return Ok(StoreOutcome::ClearedDuringFetch);
            }
            let limit = self.limit();
            let fits = fits_in_the_cache(size_bytes, CopyKind::Document, limit);
            let name = CopyName::document(copy.key);
            let mut unlisted = Vec::new();
            if fits {
                write_copy(folder, &name, &document.bytes)?;
                entry.images_allowed = index.get(&name).is_some_and(|old| old.images_allowed);
                index.insert(entry);
            } else if !open_tab_keys.contains(copy.key) && index.remove(&name).is_some() {
                unlisted.push(name.clone());
            }
            unlisted.extend(unlist_copies_over_the_limit(
                index,
                Some(&name),
                limit,
                open_tab_keys,
            ));
            if fits || !unlisted.is_empty() {
                save_index(folder, index)?;
            }
            remove_copy_files(folder, &unlisted);
            Ok(if fits {
                StoreOutcome::Stored
            } else {
                StoreOutcome::NotStored
            })
        })
    }

    /// The stored copy of a web document; a copy that is gone or damaged is forgotten and reported
    /// as not stored.
    pub fn open(&self, key: &str) -> Result<StoredCopy, RemoteCacheError> {
        if !is_canonical_web_key(key) {
            return Err(RemoteCacheError::InvalidRequest);
        }
        self.with_index(|folder, index| {
            let name = CopyName::document(key);
            let entry = index
                .get(&name)
                .cloned()
                .ok_or(RemoteCacheError::NotStored)?;
            let encoding = encoding_for_label(&entry.encoding);
            let (Some(bytes), Some(encoding)) = (read_copy(folder, &entry)?, encoding) else {
                forget_copy(folder, index, &name)?;
                return Err(RemoteCacheError::NotStored);
            };
            index.mark_used(&name);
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

    /// Keeps a fetched picture under its own address, then brings the cache back within its limit.
    /// A picture over the picture cap is not kept, and nothing of that address is left behind.
    pub fn store_picture(
        &self,
        picture: &PictureToStore<'_>,
        open_tab_keys: &HashSet<String>,
    ) -> Result<StoreOutcome, RemoteCacheError> {
        if !is_canonical_web_key(picture.key) || !is_web_address(picture.final_address) {
            return Err(RemoteCacheError::InvalidRequest);
        }
        let size_bytes = u64::try_from(picture.bytes.len()).unwrap_or(u64::MAX);
        let entry = picture_entry_for(picture, size_bytes);
        if size_bytes <= MAX_REMOTE_IMAGE_BYTES && !is_valid_entry(&entry) {
            return Err(RemoteCacheError::InvalidRequest);
        }
        self.with_index(|folder, index| {
            if self.clear_count() != picture.clear_count_at_fetch {
                return Ok(StoreOutcome::ClearedDuringFetch);
            }
            let limit = self.limit();
            let fits = fits_in_the_cache(size_bytes, CopyKind::Picture, limit);
            let name = CopyName::picture(picture.key);
            let mut unlisted = Vec::new();
            if fits {
                write_copy(folder, &name, picture.bytes)?;
                index.insert(entry);
            } else if index.remove(&name).is_some() {
                unlisted.push(name.clone());
            }
            unlisted.extend(unlist_copies_over_the_limit(
                index,
                Some(&name),
                limit,
                open_tab_keys,
            ));
            if fits || !unlisted.is_empty() {
                save_index(folder, index)?;
            }
            remove_copy_files(folder, &unlisted);
            Ok(if fits {
                StoreOutcome::Stored
            } else {
                StoreOutcome::NotStored
            })
        })
    }

    /// The stored bytes of a web picture; a copy that is gone or damaged is forgotten and reported
    /// as not stored, so the next request fetches it again.
    pub fn open_picture(&self, key: &str) -> Result<Vec<u8>, RemoteCacheError> {
        if !is_canonical_web_key(key) {
            return Err(RemoteCacheError::InvalidRequest);
        }
        self.with_index(|folder, index| {
            let name = CopyName::picture(key);
            let entry = index
                .get(&name)
                .cloned()
                .ok_or(RemoteCacheError::NotStored)?;
            let Some(bytes) = read_copy(folder, &entry)? else {
                forget_copy(folder, index, &name)?;
                return Err(RemoteCacheError::NotStored);
            };
            // A copy damaged to its recorded length still reads; dropping it lets the next
            // request fetch the picture again instead of refusing it for good.
            if !is_a_picture_we_show(&bytes) {
                forget_copy(folder, index, &name)?;
                return Err(RemoteCacheError::NotStored);
            }
            index.mark_used(&name);
            // Not recording the use only makes this copy older for eviction; the copy still opens.
            let _ = save_index(folder, index);
            Ok(bytes)
        })
    }

    /// The offline copy exactly as it was fetched, for a copy saved byte for byte. Another window
    /// may have stored a newer version since this one was shown, so the fetch time must match.
    pub fn stored_bytes(
        &self,
        key: &str,
        shown_fetched_at_ms: u64,
    ) -> Result<Vec<u8>, RemoteCacheError> {
        if !is_canonical_web_key(key) {
            return Err(RemoteCacheError::InvalidRequest);
        }
        self.with_index(|folder, index| {
            let entry = index
                .get(&CopyName::document(key))
                .ok_or(RemoteCacheError::NotStored)?;
            if entry.fetched_at_ms != shown_fetched_at_ms {
                return Err(RemoteCacheError::OtherVersionStored);
            }
            read_copy(folder, entry)?.ok_or(RemoteCacheError::NotStored)
        })
    }

    /// Whether the reader allowed web images in this document. A document with no offline copy has
    /// given no answer, so the pictures stay held back.
    pub fn are_images_allowed(&self, key: &str) -> Result<bool, RemoteCacheError> {
        if !is_canonical_web_key(key) {
            return Err(RemoteCacheError::InvalidRequest);
        }
        self.with_index(|_, index| {
            Ok(index
                .get(&CopyName::document(key))
                .is_some_and(|entry| entry.images_allowed))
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

    /// Sets how much the copies may take and removes the least recently used copies of closed
    /// documents until the cache fits it; returns how many were removed.
    pub fn set_limit(
        &self,
        limit: CacheLimit,
        open_tab_keys: &HashSet<String>,
    ) -> Result<usize, RemoteCacheError> {
        {
            // Set even when the index cannot be read now, so later stores keep to it.
            let _index = self.index.lock().unwrap_or_else(PoisonError::into_inner);
            *self.limit.lock().unwrap_or_else(PoisonError::into_inner) = limit;
        }
        self.with_index(|folder, index| {
            let unlisted = unlist_copies_over_the_limit(index, None, limit, open_tab_keys);
            if !unlisted.is_empty() {
                save_index(folder, index)?;
            }
            remove_copy_files(folder, &unlisted);
            Ok(unlisted.len())
        })
    }

    pub fn limit(&self) -> CacheLimit {
        *self.limit.lock().unwrap_or_else(PoisonError::into_inner)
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
        self.clears.fetch_add(1, Ordering::SeqCst);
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

fn fits_in_the_cache(size_bytes: u64, kind: CopyKind, limit: CacheLimit) -> bool {
    !limit.stores_nothing() && size_bytes <= kind.size_limit() && size_bytes <= limit.bytes()
}

/// A picture is bytes, not text, so it carries the empty encoding label and no validators, and it
/// never answers for a document's image consent.
fn picture_entry_for(picture: &PictureToStore<'_>, size_bytes: u64) -> CacheEntry {
    CacheEntry {
        kind: CopyKind::Picture,
        key: picture.key.to_owned(),
        final_address: picture.final_address.to_owned(),
        encoding: String::new(),
        etag: None,
        last_modified: None,
        fetched_at_ms: picture.fetched_at_ms,
        size_bytes,
        images_allowed: false,
        last_use: 0,
    }
}

fn entry_for(copy: &CopyToStore<'_>, size_bytes: u64) -> CacheEntry {
    let document = copy.document;
    CacheEntry {
        kind: CopyKind::Document,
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

/// A picture is keyed by its own address, so an open tab protects the document it holds, not the
/// pictures in it; a picture is fetched again cheaply, so it gives way first.
fn unlist_copies_over_the_limit(
    index: &mut CacheIndex,
    new_copy: Option<&CopyName>,
    limit: CacheLimit,
    open_tab_keys: &HashSet<String>,
) -> Vec<CopyName> {
    let is_kept = |name: &CopyName| {
        new_copy == Some(name)
            || (name.kind == CopyKind::Document && open_tab_keys.contains(&name.key))
    };
    let removed = copies_to_remove(index.entries(), limit, is_kept);
    for name in &removed {
        index.remove(name);
    }
    removed
}

/// A file that cannot be removed now is unlisted already, so the next read of the cache removes it.
fn remove_copy_files(folder: &Path, names: &[CopyName]) {
    for name in names {
        let _ = remove_copy(folder, name);
    }
}

/// The kinds a window may show, which is what the fetch allows in; a drawing never becomes a copy.
fn is_a_picture_we_show(bytes: &[u8]) -> bool {
    matches!(
        ImageKind::of(bytes),
        Some(ImageKind::Png | ImageKind::Jpeg | ImageKind::Gif | ImageKind::WebP)
    )
}

fn forget_copy(
    folder: &Path,
    index: &mut CacheIndex,
    name: &CopyName,
) -> Result<(), RemoteCacheError> {
    if index.remove(name).is_some() {
        save_index(folder, index)?;
        remove_copy_files(folder, std::slice::from_ref(name));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::super::cache_index::{copy_file_name, load_index};

    /// The cache holds pictures too, and every test here stores documents.
    fn document_file_name(key: &str) -> String {
        copy_file_name(&CopyName::document(key))
    }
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

    const MEGABYTE: usize = 1024 * 1024;

    struct Rules<'a> {
        limit: CacheLimit,
        open_tab_keys: &'a HashSet<String>,
    }

    fn store(cache: &RemoteCache, key: &str, document: &FetchedDocument) -> StoreOutcome {
        store_within(cache, key, document, &rules(1000, &HashSet::new()))
    }

    /// Stores under the given limit without first removing what a lower limit would.
    fn store_within(
        cache: &RemoteCache,
        key: &str,
        document: &FetchedDocument,
        rules: &Rules<'_>,
    ) -> StoreOutcome {
        *cache.limit.lock().unwrap() = rules.limit;
        cache
            .store(&copy_of(cache, key, document), rules.open_tab_keys)
            .unwrap()
    }

    fn copy_of<'a>(
        cache: &RemoteCache,
        key: &'a str,
        document: &'a FetchedDocument,
    ) -> CopyToStore<'a> {
        CopyToStore {
            key,
            document,
            fetched_at_ms: FETCHED_AT_MS,
            clear_count_at_fetch: cache.clear_count(),
        }
    }

    fn rules(megabytes: u32, open_tab_keys: &HashSet<String>) -> Rules<'_> {
        Rules {
            limit: CacheLimit::from_megabytes(megabytes).unwrap(),
            open_tab_keys,
        }
    }

    fn address(name: &str) -> String {
        format!("https://example.org/{name}.md")
    }

    /// A document of whole megabytes, so limits in megabytes are easy to reason about.
    fn document_of(name: &str, megabytes: usize) -> FetchedDocument {
        fetched(&address(name), &vec![b'a'; megabytes * MEGABYTE])
    }

    fn stored_names(cache: &RemoteCache, names: &[&str]) -> Vec<String> {
        names
            .iter()
            .filter(|name| cache.open(&address(name)).is_ok())
            .map(|name| (*name).to_owned())
            .collect()
    }

    const BADGE: &str = "https://example.org/img/badge.png";
    const BADGE_BYTES: [u8; 8] = [137, 80, 78, 71, 13, 10, 26, 10];

    fn picture_file_name(key: &str) -> String {
        copy_file_name(&CopyName::picture(key))
    }

    fn store_picture(cache: &RemoteCache, key: &str, bytes: &[u8]) -> StoreOutcome {
        *cache.limit.lock().unwrap() = CacheLimit::from_megabytes(1000).unwrap();
        cache
            .store_picture(
                &PictureToStore {
                    key,
                    final_address: key,
                    bytes,
                    fetched_at_ms: FETCHED_AT_MS,
                    clear_count_at_fetch: cache.clear_count(),
                },
                &HashSet::new(),
            )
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
                fs::read(folder.path().join(document_file_name(key))).unwrap(),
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
            [document_file_name(GUIDE), "index.json".to_owned()]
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
    fn copy_keeps_the_bytes() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let bytes = b"\xEF\xBB\xBF# Guide\r\nText\r\n";
        store(&cache, GUIDE, &fetched(GUIDE, bytes));

        let stored = RemoteCache::new(folder.path()).stored_bytes(GUIDE, FETCHED_AT_MS);

        assert_eq!(stored.unwrap(), bytes);
    }

    #[test]
    fn copy_of_a_version_other_than_the_one_shown_is_refused() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        store(
            &cache,
            GUIDE,
            &fetched(GUIDE, b"# Fetched by another window\n"),
        );

        let stored = cache.stored_bytes(GUIDE, FETCHED_AT_MS - 1);

        assert_eq!(stored, Err(RemoteCacheError::OtherVersionStored));
        assert_eq!(
            serde_json::to_string(&RemoteCacheError::OtherVersionStored).unwrap(),
            r#"{"code":"otherVersionStored"}"#
        );
    }

    #[test]
    fn stored_bytes_refuse_a_missing_copy_and_a_key_that_is_not_a_web_key() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());

        let missing = cache.stored_bytes(GUIDE, FETCHED_AT_MS);
        let local = cache.stored_bytes("C:\\Notes\\guide.md", FETCHED_AT_MS);

        assert_eq!(missing, Err(RemoteCacheError::NotStored));
        assert_eq!(local, Err(RemoteCacheError::InvalidRequest));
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
        fs::remove_file(folder.path().join(document_file_name(GUIDE))).unwrap();
        fs::write(folder.path().join(document_file_name(damaged)), b"# Dam").unwrap();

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
            let stored = cache.store(
                &CopyToStore {
                    key,
                    document: &document,
                    fetched_at_ms: FETCHED_AT_MS,
                    clear_count_at_fetch: 0,
                },
                &HashSet::new(),
            );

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

        let stored = RemoteCache::new(folder.path()).store(
            &CopyToStore {
                key: GUIDE,
                document: &document,
                fetched_at_ms: FETCHED_AT_MS,
                clear_count_at_fetch: 0,
            },
            &HashSet::new(),
        );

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
    fn cache_over_its_limit_removes_the_least_recently_used_copies_of_closed_documents() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let nothing_open = HashSet::new();
        for name in ["first", "second", "third"] {
            store_within(
                &cache,
                &address(name),
                &document_of(name, 3),
                &rules(10, &nothing_open),
            );
        }
        cache.open(&address("first")).unwrap();

        store_within(
            &cache,
            &address("fourth"),
            &document_of("fourth", 3),
            &rules(10, &nothing_open),
        );

        assert_eq!(
            stored_names(&cache, &["first", "second", "third", "fourth"]),
            ["first", "third", "fourth"]
        );
        assert!(
            !folder
                .path()
                .join(document_file_name(&address("second")))
                .exists()
        );
        assert_eq!(cache.size().unwrap().bytes, 9 * MEGABYTE as u64);
    }

    #[test]
    fn eviction_order_follows_the_last_use_across_a_restart() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let nothing_open = HashSet::new();
        for name in ["first", "second", "third"] {
            store_within(
                &cache,
                &address(name),
                &document_of(name, 3),
                &rules(10, &nothing_open),
            );
        }
        cache.open(&address("first")).unwrap();
        cache.open(&address("second")).unwrap();
        let restarted = RemoteCache::new(folder.path());

        store_within(
            &restarted,
            &address("fourth"),
            &document_of("fourth", 6),
            &rules(10, &nothing_open),
        );

        assert_eq!(
            stored_names(&restarted, &["first", "second", "third", "fourth"]),
            ["second", "fourth"]
        );
    }

    #[test]
    fn open_tab_protection_keeps_the_copies_of_open_tabs_over_the_limit() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let open_tabs: HashSet<String> = [address("open-a"), address("open-b")].into();
        for name in ["open-a", "closed", "open-b"] {
            store_within(
                &cache,
                &address(name),
                &document_of(name, 4),
                &rules(100, &open_tabs),
            );
        }

        store_within(
            &cache,
            &address("new"),
            &document_of("new", 4),
            &rules(10, &open_tabs),
        );

        assert_eq!(
            stored_names(&cache, &["open-a", "closed", "open-b", "new"]),
            ["open-a", "open-b", "new"]
        );
        assert_eq!(cache.size().unwrap().bytes, 12 * MEGABYTE as u64);
    }

    #[test]
    fn a_copy_larger_than_the_limit_is_not_stored_and_its_old_copy_goes() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let nothing_open = HashSet::new();
        store_within(
            &cache,
            &address("big"),
            &document_of("big", 1),
            &rules(5, &nothing_open),
        );
        store_within(
            &cache,
            &address("small"),
            &document_of("small", 1),
            &rules(5, &nothing_open),
        );

        let outcome = store_within(
            &cache,
            &address("big"),
            &document_of("big", 6),
            &rules(5, &nothing_open),
        );

        assert_eq!(outcome, StoreOutcome::NotStored);
        assert_eq!(stored_names(&cache, &["big", "small"]), ["small"]);
    }

    #[test]
    fn limit_0_stores_nothing() {
        let folder = tempfile::tempdir().unwrap();
        let cache_folder = folder.path().join("remote");
        let cache = RemoteCache::new(&cache_folder);

        let outcome = store_within(
            &cache,
            GUIDE,
            &fetched(GUIDE, b"# Guide\n"),
            &rules(0, &HashSet::new()),
        );

        assert_eq!(outcome, StoreOutcome::NotStored);
        assert_eq!(cache.open(GUIDE), Err(RemoteCacheError::NotStored));
        assert!(!cache_folder.exists());
    }

    #[test]
    fn limit_0_stores_nothing_even_an_empty_document_and_removes_closed_empty_copies() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let closed = address("closed");
        store(&cache, &closed, &fetched(&closed, b""));

        let outcome = store_within(
            &cache,
            GUIDE,
            &fetched(GUIDE, b""),
            &rules(0, &HashSet::new()),
        );

        assert_eq!(outcome, StoreOutcome::NotStored);
        assert_eq!(cache.open(GUIDE), Err(RemoteCacheError::NotStored));
        assert_eq!(cache.open(&closed), Err(RemoteCacheError::NotStored));
        assert_eq!(file_names_in(folder.path()), ["index.json"]);
    }

    #[test]
    fn limit_0_removes_the_copies_of_closed_documents_and_keeps_open_ones() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let open_tabs: HashSet<String> = [address("open")].into();
        for name in ["open", "closed"] {
            store_within(
                &cache,
                &address(name),
                &document_of(name, 1),
                &rules(100, &open_tabs),
            );
        }

        let outcome = store_within(
            &cache,
            &address("new"),
            &document_of("new", 1),
            &rules(0, &open_tabs),
        );

        assert_eq!(outcome, StoreOutcome::NotStored);
        assert_eq!(stored_names(&cache, &["open", "closed", "new"]), ["open"]);
    }

    #[test]
    fn cache_over_its_limit_after_a_lower_limit_removes_closed_copies_and_keeps_open_ones() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let open_tabs: HashSet<String> = [address("open")].into();
        for name in ["open", "old", "recent"] {
            store_within(
                &cache,
                &address(name),
                &document_of(name, 1),
                &rules(100, &open_tabs),
            );
        }

        let removed = cache
            .set_limit(CacheLimit::from_megabytes(2).unwrap(), &open_tabs)
            .unwrap();

        assert_eq!(removed, 1);
        assert_eq!(
            stored_names(&cache, &["open", "old", "recent"]),
            ["open", "recent"]
        );
        assert_eq!(cache.size().unwrap().copies, 2);
        assert!(!file_names_in(folder.path()).contains(&document_file_name(&address("old"))));
    }

    #[test]
    fn cache_over_its_limit_after_a_fetch_started_under_a_higher_limit_keeps_no_new_copy() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let nothing_open = HashSet::new();
        let document = fetched(GUIDE, b"# Guide\n");
        let started_at_100_mb = copy_of(&cache, GUIDE, &document);

        cache
            .set_limit(CacheLimit::from_megabytes(0).unwrap(), &nothing_open)
            .unwrap();
        let outcome = cache.store(&started_at_100_mb, &nothing_open).unwrap();

        assert_eq!(outcome, StoreOutcome::NotStored);
        assert_eq!(cache.open(GUIDE), Err(RemoteCacheError::NotStored));
    }

    #[test]
    fn cache_over_its_limit_keeps_the_older_copy_of_an_open_tab_whose_new_version_does_not_fit() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let open_tabs: HashSet<String> = [address("open")].into();
        store_within(
            &cache,
            &address("open"),
            &document_of("open", 1),
            &rules(5, &open_tabs),
        );

        let outcome = store_within(
            &cache,
            &address("open"),
            &document_of("open", 6),
            &rules(5, &open_tabs),
        );

        assert_eq!(outcome, StoreOutcome::NotStored);
        assert_eq!(
            cache.open(&address("open")).unwrap().decoded.text.len(),
            MEGABYTE
        );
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
        let last_use = |key: &str| index.get(&CopyName::document(key)).unwrap().last_use;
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

            let stored = cache.store(
                &CopyToStore {
                    key: GUIDE,
                    document: &document,
                    fetched_at_ms: FETCHED_AT_MS,
                    clear_count_at_fetch: 0,
                },
                &HashSet::new(),
            );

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
        let held_open = hold_open(&folder.path().join(document_file_name(GUIDE)));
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
        let held_open = hold_open(&cache_folder.join(document_file_name(GUIDE)));

        let cleared = cache.clear();
        let left_behind = file_names_in(&cache_folder);
        drop(held_open);

        assert_eq!(cleared, Err(RemoteCacheError::StorageUnavailable));
        assert_eq!(left_behind, [document_file_name(GUIDE)]);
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
    fn a_copy_fetched_before_a_clear_is_not_kept() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let clear_count_at_fetch = cache.clear_count();
        cache.clear().unwrap();

        let stored = cache.store(
            &CopyToStore {
                key: GUIDE,
                document: &fetched(
                    GUIDE,
                    b"# Guide
",
                ),
                fetched_at_ms: FETCHED_AT_MS,
                clear_count_at_fetch,
            },
            &HashSet::new(),
        );

        assert_eq!(stored, Ok(StoreOutcome::ClearedDuringFetch));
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
                document_file_name(GUIDE),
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

        let stored = RemoteCache::new(&blocked).store(
            &CopyToStore {
                key: GUIDE,
                document: &fetched(GUIDE, b"# Guide\n"),
                fetched_at_ms: FETCHED_AT_MS,
                clear_count_at_fetch: 0,
            },
            &HashSet::new(),
        );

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
        assert_eq!(
            serde_json::to_string(&RemoteCacheError::NotSaved).unwrap(),
            r#"{"code":"notSaved"}"#
        );
    }

    #[test]
    fn write_and_read_back_gives_a_picture_its_bytes() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());

        assert_eq!(
            store_picture(&cache, BADGE, &BADGE_BYTES),
            StoreOutcome::Stored
        );

        assert_eq!(cache.open_picture(BADGE).unwrap(), BADGE_BYTES.to_vec());
    }

    #[test]
    fn a_picture_damaged_to_its_recorded_length_is_dropped_instead_of_read_back() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        store_picture(&cache, BADGE, &BADGE_BYTES);
        let copy = folder
            .path()
            .join(copy_file_name(&CopyName::picture(BADGE)));
        fs::write(&copy, [0u8; BADGE_BYTES.len()]).unwrap();

        assert_eq!(cache.open_picture(BADGE), Err(RemoteCacheError::NotStored));

        assert!(!copy.exists(), "the damaged copy is removed");
        assert_eq!(
            cache.open_picture(BADGE),
            Err(RemoteCacheError::NotStored),
            "and it is not recorded either"
        );
    }

    #[test]
    fn every_kind_a_window_shows_reads_back_from_the_cache() {
        let kinds: [(&str, &[u8]); 3] = [
            ("https://example.org/img/a.jpg", b"\xFF\xD8\xFF"),
            ("https://example.org/img/a.gif", b"GIF89a"),
            ("https://example.org/img/a.webp", b"RIFF\0\0\0\0WEBP"),
        ];
        for (address, bytes) in kinds {
            let folder = tempfile::tempdir().unwrap();
            let cache = RemoteCache::new(folder.path());
            store_picture(&cache, address, bytes);

            assert_eq!(cache.open_picture(address), Ok(bytes.to_vec()), "{address}");
        }
    }

    #[test]
    fn a_drawing_in_the_cache_is_never_read_back_as_a_picture() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let drawing = b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>";
        store_picture(&cache, BADGE, drawing);

        assert_eq!(cache.open_picture(BADGE), Err(RemoteCacheError::NotStored));
    }

    #[test]
    fn a_picture_and_a_document_of_one_address_keep_two_copies() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let document = fetched(BADGE, b"# not really a picture");

        store(&cache, BADGE, &document);
        store_picture(&cache, BADGE, &BADGE_BYTES);

        assert_eq!(cache.open_picture(BADGE).unwrap(), BADGE_BYTES.to_vec());
        assert_eq!(
            cache.open(BADGE).unwrap().decoded.text,
            "# not really a picture"
        );
        assert!(file_names_in(folder.path()).contains(&document_file_name(BADGE)));
        assert!(file_names_in(folder.path()).contains(&picture_file_name(BADGE)));
    }

    #[test]
    fn a_picture_is_held_to_the_picture_size_cap_not_the_document_one() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let over_the_picture_cap = vec![b'a'; usize::try_from(MAX_REMOTE_IMAGE_BYTES).unwrap() + 1];

        assert_eq!(
            store_picture(&cache, BADGE, &over_the_picture_cap),
            StoreOutcome::NotStored
        );

        assert_eq!(
            cache.open_picture(BADGE),
            Err(RemoteCacheError::NotStored),
            "a picture over its own cap is not kept, though a document of that size would be"
        );
    }

    #[test]
    fn keeps_a_picture_of_exactly_the_picture_size_cap() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let mut at_the_cap = BADGE_BYTES.to_vec();
        at_the_cap.resize(usize::try_from(MAX_REMOTE_IMAGE_BYTES).unwrap(), b'a');

        assert_eq!(
            store_picture(&cache, BADGE, &at_the_cap),
            StoreOutcome::Stored
        );

        assert_eq!(cache.open_picture(BADGE).unwrap().len(), at_the_cap.len());
    }

    #[test]
    fn a_picture_never_claims_the_image_consent_of_a_document() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());

        store_picture(&cache, BADGE, &BADGE_BYTES);

        let (index, _) = load_index(folder.path()).unwrap();
        let entry = index.get(&CopyName::picture(BADGE)).unwrap();
        assert!(!entry.images_allowed);
        assert_eq!(entry.encoding, "");
        assert_eq!(entry.etag, None);
        assert_eq!(entry.last_modified, None);
    }

    #[test]
    fn stores_and_opens_only_web_keys_for_pictures_too() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());

        for key in [
            r"C:\Users\tester\Documents\MDX Notes\badge.png",
            "http://example.org/img/badge.png",
            "https://example.org/img/badge.png#top",
        ] {
            assert_eq!(
                cache.store_picture(
                    &PictureToStore {
                        key,
                        final_address: key,
                        bytes: &BADGE_BYTES,
                        fetched_at_ms: FETCHED_AT_MS,
                        clear_count_at_fetch: cache.clear_count(),
                    },
                    &HashSet::new(),
                ),
                Err(RemoteCacheError::InvalidRequest),
                "{key}"
            );
            assert_eq!(
                cache.open_picture(key),
                Err(RemoteCacheError::InvalidRequest),
                "{key}"
            );
        }
    }

    #[test]
    fn refuses_a_pictures_final_address_the_address_rules_do_not_accept() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());

        let stored = cache.store_picture(
            &PictureToStore {
                key: BADGE,
                final_address: "http://example.org/img/badge.png",
                bytes: &BADGE_BYTES,
                fetched_at_ms: FETCHED_AT_MS,
                clear_count_at_fetch: cache.clear_count(),
            },
            &HashSet::new(),
        );

        assert_eq!(stored, Err(RemoteCacheError::InvalidRequest));
    }

    #[test]
    fn a_picture_fetched_across_a_clear_is_never_kept() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        let clear_count_at_fetch = cache.clear_count();
        cache.clear().unwrap();

        let stored = cache.store_picture(
            &PictureToStore {
                key: BADGE,
                final_address: BADGE,
                bytes: &BADGE_BYTES,
                fetched_at_ms: FETCHED_AT_MS,
                clear_count_at_fetch,
            },
            &HashSet::new(),
        );

        assert_eq!(stored, Ok(StoreOutcome::ClearedDuringFetch));
        assert_eq!(cache.open_picture(BADGE), Err(RemoteCacheError::NotStored));
    }

    #[test]
    fn clearing_the_offline_copies_takes_the_pictures_too() {
        let folder = tempfile::tempdir().unwrap();
        let cache_folder = folder.path().join("remote");
        let cache = RemoteCache::new(&cache_folder);
        store_picture(&cache, BADGE, &BADGE_BYTES);

        assert_eq!(cache.clear().unwrap(), 1);

        assert_eq!(cache.open_picture(BADGE), Err(RemoteCacheError::NotStored));
        assert!(!cache_folder.exists());
    }

    #[test]
    fn a_picture_whose_file_is_gone_is_forgotten_and_reported_as_not_stored() {
        let folder = tempfile::tempdir().unwrap();
        let cache = RemoteCache::new(folder.path());
        store_picture(&cache, BADGE, &BADGE_BYTES);
        fs::remove_file(folder.path().join(picture_file_name(BADGE))).unwrap();

        assert_eq!(cache.open_picture(BADGE), Err(RemoteCacheError::NotStored));

        assert_eq!(
            load_index(folder.path())
                .unwrap()
                .0
                .get(&CopyName::picture(BADGE)),
            None,
            "the entry goes with the copy, so the next request fetches again"
        );
    }
}
