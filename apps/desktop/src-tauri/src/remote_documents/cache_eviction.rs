use super::cache_index::{CacheEntry, CopyName};

const BYTES_PER_MEGABYTE: u64 = 1024 * 1024;
pub const DEFAULT_CACHE_LIMIT_MEGABYTES: u32 = 100;
pub const MAX_CACHE_LIMIT_MEGABYTES: u32 = 1000;
/// Many tiny copies would make the index slow to read long before they fill the limit; this many
/// entries with the longest fields still make an index the cache reads back.
pub const MAX_CACHED_COPIES: usize = 1_000;

/// How much the offline copies may take, set by the user from 0 (store nothing) to 1,000 MB.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CacheLimit {
    megabytes: u32,
}

impl CacheLimit {
    pub fn from_megabytes(megabytes: u32) -> Option<Self> {
        (megabytes <= MAX_CACHE_LIMIT_MEGABYTES).then_some(Self { megabytes })
    }

    /// A larger value than the settings allow takes the largest limit.
    pub fn clamped_from_megabytes(megabytes: u32) -> Self {
        Self::from_megabytes(megabytes).unwrap_or(Self {
            megabytes: MAX_CACHE_LIMIT_MEGABYTES,
        })
    }

    pub fn bytes(self) -> u64 {
        u64::from(self.megabytes) * BYTES_PER_MEGABYTE
    }

    /// Even an empty document is not kept then.
    pub fn stores_nothing(self) -> bool {
        self.megabytes == 0
    }

    fn holds(self, total_bytes: u64, count: usize) -> bool {
        let fits = total_bytes <= self.bytes() && count <= MAX_CACHED_COPIES;
        fits && (count == 0 || !self.stores_nothing())
    }
}

impl Default for CacheLimit {
    fn default() -> Self {
        Self {
            megabytes: DEFAULT_CACHE_LIMIT_MEGABYTES,
        }
    }
}

/// The keys of the copies to remove, least recently used first, until the rest fit the limit.
/// A kept copy is never chosen, so the copies of open tabs may leave the cache over its limit.
pub fn copies_to_remove<'a>(
    entries: impl Iterator<Item = &'a CacheEntry>,
    limit: CacheLimit,
    is_kept: impl Fn(&CopyName) -> bool,
) -> Vec<CopyName> {
    let entries: Vec<&CacheEntry> = entries.collect();
    let mut total_bytes: u64 = entries.iter().map(|entry| entry.size_bytes).sum();
    let mut count = entries.len();
    let mut candidates: Vec<&CacheEntry> = entries
        .into_iter()
        .filter(|entry| !is_kept(&entry.name()))
        .collect();
    candidates.sort_by_key(|entry| entry.last_use);
    let mut removed = Vec::new();
    for entry in candidates {
        if limit.holds(total_bytes, count) {
            break;
        }
        total_bytes = total_bytes.saturating_sub(entry.size_bytes);
        count -= 1;
        removed.push(entry.name());
    }
    removed
}

#[cfg(test)]
mod tests {
    use super::super::cache_index::{CacheIndex, CopyKind, IndexOpening, load_index, save_index};
    use super::super::document_fetch::MAX_VALIDATOR_LENGTH;
    use super::super::response_limits::MAX_DOCUMENT_BYTES;
    use super::super::web_address::MAX_ADDRESS_LENGTH;
    use super::*;

    const MEGABYTE: u64 = BYTES_PER_MEGABYTE;

    fn entry(name: &str, size_bytes: u64, last_use: u64) -> CacheEntry {
        CacheEntry {
            kind: CopyKind::Document,
            key: format!("https://example.org/{name}.md"),
            final_address: format!("https://example.org/{name}.md"),
            encoding: "UTF-8".to_owned(),
            etag: None,
            last_modified: None,
            fetched_at_ms: 0,
            size_bytes,
            images_allowed: false,
            last_use,
        }
    }

    fn limit(megabytes: u32) -> CacheLimit {
        CacheLimit::from_megabytes(megabytes).unwrap()
    }

    fn keys(names: &[&str]) -> Vec<CopyName> {
        names
            .iter()
            .map(|name| CopyName::document(&format!("https://example.org/{name}.md")))
            .collect()
    }

    #[test]
    fn the_limit_is_100_mb_by_default_and_may_be_set_from_0_to_1000_mb() {
        assert_eq!(CacheLimit::default().bytes(), 100 * MEGABYTE);
        assert_eq!(limit(0).bytes(), 0);
        assert_eq!(limit(1000).bytes(), 1000 * MEGABYTE);
        assert_eq!(CacheLimit::from_megabytes(1001), None);
        assert_eq!(CacheLimit::from_megabytes(u32::MAX), None);
    }

    #[test]
    fn a_limit_above_1000_mb_from_the_settings_takes_1000_mb() {
        let clamped = [0, 250, 1000, 1001, u32::MAX].map(CacheLimit::clamped_from_megabytes);

        assert_eq!(
            clamped,
            [limit(0), limit(250), limit(1000), limit(1000), limit(1000)]
        );
    }

    #[test]
    fn eviction_order_removes_the_least_recently_used_first_until_the_rest_fit() {
        let entries = [
            entry("newest", 40 * MEGABYTE, 9),
            entry("oldest", 30 * MEGABYTE, 1),
            entry("middle", 20 * MEGABYTE, 5),
            entry("older", 30 * MEGABYTE, 3),
        ];

        let removed = copies_to_remove(entries.iter(), limit(65), |_| false);

        assert_eq!(removed, keys(&["oldest", "older"]));
    }

    #[test]
    fn removes_nothing_when_the_copies_fit_the_limit_exactly() {
        let entries = [entry("a", 60 * MEGABYTE, 1), entry("b", 40 * MEGABYTE, 2)];

        let removed = copies_to_remove(entries.iter(), limit(100), |_| false);

        assert!(removed.is_empty());
    }

    #[test]
    fn open_tab_protection_never_removes_a_kept_copy() {
        let entries = [
            entry("open", 60 * MEGABYTE, 1),
            entry("closed", 30 * MEGABYTE, 2),
            entry("recent", 30 * MEGABYTE, 3),
        ];
        let open_key = keys(&["open"]);

        let removed = copies_to_remove(entries.iter(), limit(90), |name| open_key.contains(name));

        assert_eq!(removed, keys(&["closed"]));
    }

    #[test]
    fn open_tabs_may_leave_the_cache_over_its_limit() {
        let entries = [entry("open", 60 * MEGABYTE, 1), entry("closed", 1, 2)];

        let removed = copies_to_remove(entries.iter(), limit(50), |name| {
            name.key.ends_with("open.md")
        });

        assert_eq!(removed, keys(&["closed"]));
    }

    #[test]
    fn limit_0_removes_every_copy_that_is_not_kept() {
        let entries = [entry("a", 1, 1), entry("b", 0, 2), entry("open", 10, 3)];

        let removed = copies_to_remove(entries.iter(), limit(0), |name| {
            name.key.ends_with("open.md")
        });

        assert_eq!(removed, keys(&["a", "b"]));
    }

    #[test]
    fn limit_0_removes_empty_copies_too() {
        let entries = [entry("a", 0, 1), entry("b", 0, 2), entry("open", 0, 3)];

        let removed = copies_to_remove(entries.iter(), limit(0), |name| {
            name.key.ends_with("open.md")
        });

        assert_eq!(removed, keys(&["a", "b"]));
        assert!(limit(0).stores_nothing());
        assert!(!limit(1).stores_nothing());
    }

    #[test]
    fn the_most_copies_with_the_longest_fields_make_an_index_that_reads_back() {
        let folder = tempfile::tempdir().unwrap();
        let mut index = CacheIndex::default();
        for number in 0..MAX_CACHED_COPIES {
            index.insert(longest_entry(number));
        }

        save_index(folder.path(), &index).unwrap();
        let (loaded, opening) = load_index(folder.path()).unwrap();

        assert_eq!(opening, IndexOpening::Opened);
        assert_eq!(loaded.copy_count(), MAX_CACHED_COPIES);
    }

    /// Quotes are allowed in an address and in a version tag and take two bytes in the index.
    fn longest_entry(number: usize) -> CacheEntry {
        let address = |end: &str| {
            let start = format!("https://example.org/{number}/{end}");
            format!("{start}{}", "\"".repeat(MAX_ADDRESS_LENGTH - start.len()))
        };
        CacheEntry {
            kind: CopyKind::Document,
            key: address("key"),
            final_address: address("final"),
            encoding: "windows-1252".to_owned(),
            etag: Some("\"".repeat(MAX_VALIDATOR_LENGTH)),
            last_modified: Some("\\".repeat(MAX_VALIDATOR_LENGTH)),
            fetched_at_ms: u64::MAX,
            size_bytes: MAX_DOCUMENT_BYTES,
            images_allowed: false,
            last_use: u64::MAX,
        }
    }

    #[test]
    fn removes_the_oldest_copies_over_the_most_allowed_count() {
        let entries: Vec<CacheEntry> = (0..MAX_CACHED_COPIES + 2)
            .map(|number| entry(&format!("copy-{number}"), 1, u64::try_from(number).unwrap()))
            .collect();

        let removed = copies_to_remove(entries.iter(), limit(100), |_| false);

        assert_eq!(removed, keys(&["copy-0", "copy-1"]));
    }
}
