use std::collections::BTreeSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, params};

/// Raised whenever the tables change; a cache of another version is deleted and built again.
pub const VECTOR_CACHE_SCHEMA_VERSION: i64 = 2;
const VECTOR_CACHE_FILE_EXTENSION: &str = "notes-vectors";
/// The log files first, so the suffix of a log file is found before the empty one.
const CACHE_FILE_SUFFIXES: [&str; 3] = ["-wal", "-shm", ""];

#[derive(Debug, thiserror::Error)]
pub enum VectorCacheError {
    #[error("the vector cache could not be used: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("the vector cache file could not be changed: {0}")]
    File(#[from] io::Error),
}

/// The model whose vectors a cache holds; vectors of two models never mix in one file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VectorModel {
    pub id: String,
    pub dimensions: usize,
}

/// How a cache was found when it was opened.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CacheOpening {
    Created,
    Opened,
    /// The file was from another version or model, or could not be read, so it was built again.
    Rebuilt(RebuildReason),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RebuildReason {
    OtherSchemaVersion,
    OtherModel,
    Unreadable,
}

/// The section vectors of one Notes location, in a file beside its notes index and never inside the
/// location, so a notes index rebuild or a location move keeps them.
pub struct VectorCache {
    pub(super) connection: Connection,
    model: VectorModel,
}

pub fn vector_cache_file_path(index_folder: &Path, location_id: &str) -> PathBuf {
    index_folder.join(format!("{location_id}.{VECTOR_CACHE_FILE_EXTENSION}"))
}

impl VectorCache {
    /// Opens the location's cache, building a new one for a missing, older, newer or corrupt file
    /// or for a file that holds another model's vectors.
    pub fn open(
        file_path: &Path,
        model: &VectorModel,
    ) -> Result<(Self, CacheOpening), VectorCacheError> {
        if let Some(folder) = file_path.parent() {
            fs::create_dir_all(folder)?;
        }
        let existed = file_path.exists();
        let (connection, opening) = match open_existing(file_path, model) {
            Ok(connection) if existed => (connection, CacheOpening::Opened),
            Ok(connection) => (connection, CacheOpening::Created),
            Err(reason) => {
                remove_cache_files(file_path)?;
                (create(file_path, model)?, CacheOpening::Rebuilt(reason))
            }
        };
        let cache = Self {
            connection,
            model: model.clone(),
        };
        Ok((cache, opening))
    }

    pub fn model(&self) -> &VectorModel {
        &self.model
    }
}

fn open_existing(file_path: &Path, model: &VectorModel) -> Result<Connection, RebuildReason> {
    let connection = Connection::open(file_path).map_err(|_| RebuildReason::Unreadable)?;
    let version: i64 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|_| RebuildReason::Unreadable)?;
    match version {
        0 if is_empty(&connection) => {
            drop(connection);
            create(file_path, model).map_err(|_| RebuildReason::Unreadable)
        }
        VECTOR_CACHE_SCHEMA_VERSION => {
            configure(&connection).map_err(|_| RebuildReason::Unreadable)?;
            if !passes_quick_check(&connection) {
                return Err(RebuildReason::Unreadable);
            }
            if stored_model(&connection)? != *model {
                return Err(RebuildReason::OtherModel);
            }
            Ok(connection)
        }
        _ => Err(RebuildReason::OtherSchemaVersion),
    }
}

fn stored_model(connection: &Connection) -> Result<VectorModel, RebuildReason> {
    let (id, dimensions): (String, i64) = connection
        .query_row("SELECT model_id, dimensions FROM cache_model", [], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })
        .map_err(|_| RebuildReason::Unreadable)?;
    let dimensions = usize::try_from(dimensions).map_err(|_| RebuildReason::Unreadable)?;
    Ok(VectorModel { id, dimensions })
}

fn passes_quick_check(connection: &Connection) -> bool {
    connection
        .query_row("PRAGMA quick_check(1)", [], |row| row.get::<_, String>(0))
        .is_ok_and(|result| result == "ok")
}

fn is_empty(connection: &Connection) -> bool {
    connection
        .query_row("SELECT count(*) FROM sqlite_schema", [], |row| {
            row.get::<_, i64>(0)
        })
        .is_ok_and(|count| count == 0)
}

fn create(file_path: &Path, model: &VectorModel) -> Result<Connection, VectorCacheError> {
    let mut connection = Connection::open(file_path)?;
    configure(&connection)?;
    let transaction = connection.transaction()?;
    transaction.execute_batch(SCHEMA)?;
    transaction.execute(
        "INSERT INTO cache_model (model_id, dimensions) VALUES (?1, ?2)",
        params![
            model.id,
            i64::try_from(model.dimensions).unwrap_or(i64::MAX)
        ],
    )?;
    transaction.pragma_update(None, "user_version", VECTOR_CACHE_SCHEMA_VERSION)?;
    transaction.commit()?;
    Ok(connection)
}

fn configure(connection: &Connection) -> Result<(), rusqlite::Error> {
    // Deleted vectors are overwritten, as a note may have left for the protected section.
    connection.pragma_update(None, "secure_delete", true)?;
    connection.pragma_update(None, "synchronous", "NORMAL")?;
    connection
        .pragma_update_and_check(None, "journal_mode", "WAL", |row| row.get::<_, String>(0))?;
    Ok(())
}

/// Deletes every vector cache in the folder with its log files, and nothing else; returns how many
/// caches there were.
pub fn remove_vector_caches_in(index_folder: &Path) -> io::Result<usize> {
    let entries = match fs::read_dir(index_folder) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(0),
        Err(error) => return Err(error),
    };
    let mut cache_paths = BTreeSet::new();
    for entry in entries {
        cache_paths.extend(cache_path_of(&entry?.path()));
    }
    for cache_path in &cache_paths {
        remove_cache_files(cache_path)?;
    }
    Ok(cache_paths.len())
}

/// The cache a file belongs to, for the cache itself and for its `-wal` and `-shm` files.
fn cache_path_of(file_path: &Path) -> Option<PathBuf> {
    let file_name = file_path.file_name()?.to_str()?;
    let cache_file_name = CACHE_FILE_SUFFIXES
        .iter()
        .find_map(|suffix| file_name.strip_suffix(suffix))?;
    let location_id = cache_file_name
        .strip_suffix(VECTOR_CACHE_FILE_EXTENSION)?
        .strip_suffix('.')?;
    (!location_id.is_empty()).then(|| file_path.with_file_name(cache_file_name))
}

fn remove_cache_files(file_path: &Path) -> io::Result<()> {
    for suffix in CACHE_FILE_SUFFIXES {
        let path = PathBuf::from(format!("{}{suffix}", file_path.display()));
        match fs::remove_file(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

const SCHEMA: &str = "
CREATE TABLE cache_model (
    model_id TEXT NOT NULL,
    dimensions INTEGER NOT NULL
) STRICT;
CREATE TABLE section_vectors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    section_hash TEXT NOT NULL UNIQUE,
    scale REAL NOT NULL,
    vector BLOB NOT NULL
) STRICT;
CREATE TABLE note_sections (
    note_path TEXT NOT NULL,
    position INTEGER NOT NULL,
    section_hash TEXT NOT NULL,
    PRIMARY KEY (note_path, position)
) STRICT, WITHOUT ROWID;
CREATE INDEX note_sections_by_hash ON note_sections (section_hash);
";

#[cfg(test)]
mod tests {
    use sha2::{Digest, Sha256};

    use super::*;

    /// SHA-256 of the schema of each version. A changed schema under the same version would open
    /// an older file as if it had the new tables.
    const SCHEMA_HASHES_BY_VERSION: &[(i64, &str)] = &[
        (
            1,
            "51c3ec0fb923270958f87ff300fdd569094ce68771464123b333b66ffb3ce170",
        ),
        (
            2,
            "629cb4ca0cec4cc1e7c69bd45477c8beebcf3b50144510c7d87f02d8e87c9c18",
        ),
    ];

    fn small_model(id: &str) -> VectorModel {
        VectorModel {
            id: id.to_owned(),
            dimensions: 4,
        }
    }

    fn store_a_vector(cache: &VectorCache) {
        cache
            .connection
            .execute(
                "INSERT INTO section_vectors (section_hash, scale, vector) VALUES ('hash-1', 1.0, x'01020304')",
                [],
            )
            .unwrap();
    }

    fn vector_count(cache: &VectorCache) -> i64 {
        cache
            .connection
            .query_row("SELECT count(*) FROM section_vectors", [], |row| row.get(0))
            .unwrap()
    }

    fn set_schema_version(cache: &VectorCache, version: i64) {
        cache
            .connection
            .pragma_update(None, "user_version", version)
            .unwrap();
    }

    #[test]
    fn creates_a_new_cache() {
        let folder = tempfile::tempdir().unwrap();
        let path = vector_cache_file_path(folder.path(), "location-1");

        let (cache, opening) = VectorCache::open(&path, &small_model("model-a")).unwrap();

        assert_eq!(opening, CacheOpening::Created);
        assert_eq!(cache.model(), &small_model("model-a"));
        assert_eq!(vector_count(&cache), 0);
        assert!(path.exists());
    }

    #[test]
    fn the_cache_file_is_named_for_its_location_beside_the_notes_index() {
        let folder = Path::new("index-folder");

        let path = vector_cache_file_path(folder, "location-1");

        assert_eq!(path, folder.join("location-1.notes-vectors"));
    }

    #[test]
    fn opens_a_cache_it_made_before() {
        let folder = tempfile::tempdir().unwrap();
        let path = vector_cache_file_path(folder.path(), "location-1");
        let (cache, _) = VectorCache::open(&path, &small_model("model-a")).unwrap();
        store_a_vector(&cache);
        drop(cache);

        let (cache, opening) = VectorCache::open(&path, &small_model("model-a")).unwrap();

        assert_eq!(opening, CacheOpening::Opened);
        assert_eq!(vector_count(&cache), 1);
    }

    #[test]
    fn another_model_id_rebuilds_the_cache() {
        let folder = tempfile::tempdir().unwrap();
        let path = vector_cache_file_path(folder.path(), "location-1");
        let (cache, _) = VectorCache::open(&path, &small_model("model-a")).unwrap();
        store_a_vector(&cache);
        drop(cache);

        let (cache, opening) = VectorCache::open(&path, &small_model("model-b")).unwrap();

        assert_eq!(opening, CacheOpening::Rebuilt(RebuildReason::OtherModel));
        assert_eq!(cache.model(), &small_model("model-b"));
        assert_eq!(vector_count(&cache), 0);
    }

    #[test]
    fn a_corrupt_cache_is_rebuilt_and_reported() {
        let folder = tempfile::tempdir().unwrap();
        let path = vector_cache_file_path(folder.path(), "location-1");
        fs::write(
            &path,
            b"this is not a database, only some bytes that look nothing like one",
        )
        .unwrap();

        let (cache, opening) = VectorCache::open(&path, &small_model("model-a")).unwrap();

        assert_eq!(opening, CacheOpening::Rebuilt(RebuildReason::Unreadable));
        assert_eq!(vector_count(&cache), 0);
    }

    fn overwrite_last_page(path: &Path) {
        let mut bytes = fs::read(path).unwrap();
        let page_size = usize::from(u16::from_be_bytes([bytes[16], bytes[17]]));
        let last_page_start = bytes.len() - page_size;
        bytes[last_page_start..].fill(0xA5);
        fs::write(path, bytes).unwrap();
    }

    #[test]
    fn a_damaged_cache_that_still_opens_is_rebuilt_and_reported() {
        let folder = tempfile::tempdir().unwrap();
        let path = vector_cache_file_path(folder.path(), "location-1");
        let (cache, _) = VectorCache::open(&path, &small_model("model-a")).unwrap();
        store_a_vector(&cache);
        drop(cache);
        overwrite_last_page(&path);

        let (cache, opening) = VectorCache::open(&path, &small_model("model-a")).unwrap();

        assert_eq!(opening, CacheOpening::Rebuilt(RebuildReason::Unreadable));
        assert_eq!(vector_count(&cache), 0);
    }

    #[test]
    fn rebuilding_a_damaged_cache_deletes_only_its_own_files() {
        let folder = tempfile::tempdir().unwrap();
        let path = vector_cache_file_path(folder.path(), "location-1");
        fs::write(&path, b"not a database").unwrap();
        let neighbours = [
            folder.path().join("location-1.notes-index"),
            folder.path().join("location-2.notes-vectors"),
            folder.path().join("readme.txt"),
        ];
        for neighbour in &neighbours {
            fs::write(neighbour, b"kept").unwrap();
        }

        VectorCache::open(&path, &small_model("model-a")).unwrap();

        for neighbour in &neighbours {
            assert_eq!(fs::read(neighbour).unwrap(), b"kept");
        }
    }

    #[test]
    fn removing_the_caches_of_a_folder_takes_their_logs_and_nothing_else() {
        let folder = tempfile::tempdir().unwrap();
        let (cache, _) = VectorCache::open(
            &vector_cache_file_path(folder.path(), "location-1"),
            &small_model("model-a"),
        )
        .unwrap();
        drop(cache);
        let removed_files = [
            "location-2.notes-vectors",
            "location-2.notes-vectors-wal",
            "location-2.notes-vectors-shm",
            "location-3.notes-vectors-wal",
        ];
        let kept_files = [
            "location-1.notes-index",
            "location-1.notes-index-wal",
            "readme.txt",
        ];
        for name in removed_files.iter().chain(&kept_files) {
            fs::write(folder.path().join(name), b"bytes").unwrap();
        }

        let removed = remove_vector_caches_in(folder.path()).unwrap();

        assert_eq!(removed, 3);
        assert!(!vector_cache_file_path(folder.path(), "location-1").exists());
        for name in removed_files {
            assert!(!folder.path().join(name).exists(), "{name}");
        }
        for name in kept_files {
            assert!(folder.path().join(name).exists(), "{name}");
        }
    }

    #[test]
    fn removing_the_caches_of_a_folder_that_cannot_be_listed_is_reported() {
        let parent = tempfile::tempdir().unwrap();
        let not_a_folder = parent.path().join("notes-indexes");
        fs::write(&not_a_folder, b"a file, not a folder").unwrap();

        let result = remove_vector_caches_in(&not_a_folder);

        assert!(result.is_err());
    }

    #[test]
    fn removing_the_caches_of_a_missing_folder_removes_none() {
        let parent = tempfile::tempdir().unwrap();

        let removed = remove_vector_caches_in(&parent.path().join("never-created")).unwrap();

        assert_eq!(removed, 0);
    }

    #[test]
    fn a_cache_without_its_model_is_rebuilt_and_reported() {
        let folder = tempfile::tempdir().unwrap();
        let path = vector_cache_file_path(folder.path(), "location-1");
        let (cache, _) = VectorCache::open(&path, &small_model("model-a")).unwrap();
        cache
            .connection
            .execute("DELETE FROM cache_model", [])
            .unwrap();
        drop(cache);

        let (_, opening) = VectorCache::open(&path, &small_model("model-a")).unwrap();

        assert_eq!(opening, CacheOpening::Rebuilt(RebuildReason::Unreadable));
    }

    #[test]
    fn an_older_cache_is_rebuilt() {
        let folder = tempfile::tempdir().unwrap();
        let path = vector_cache_file_path(folder.path(), "location-1");
        let (cache, _) = VectorCache::open(&path, &small_model("model-a")).unwrap();
        store_a_vector(&cache);
        set_schema_version(&cache, VECTOR_CACHE_SCHEMA_VERSION - 1);
        drop(cache);

        let (cache, opening) = VectorCache::open(&path, &small_model("model-a")).unwrap();

        assert_eq!(
            opening,
            CacheOpening::Rebuilt(RebuildReason::OtherSchemaVersion)
        );
        assert_eq!(vector_count(&cache), 0);
    }

    #[test]
    fn a_newer_cache_is_rebuilt() {
        let folder = tempfile::tempdir().unwrap();
        let path = vector_cache_file_path(folder.path(), "location-1");
        let (cache, _) = VectorCache::open(&path, &small_model("model-a")).unwrap();
        store_a_vector(&cache);
        set_schema_version(&cache, VECTOR_CACHE_SCHEMA_VERSION + 1);
        drop(cache);

        let (cache, opening) = VectorCache::open(&path, &small_model("model-a")).unwrap();

        assert_eq!(
            opening,
            CacheOpening::Rebuilt(RebuildReason::OtherSchemaVersion)
        );
        assert_eq!(vector_count(&cache), 0);
    }

    #[test]
    fn the_schema_of_a_version_never_changes() {
        let schema_hash = format!("{:x}", Sha256::digest(SCHEMA.as_bytes()));

        let recorded = SCHEMA_HASHES_BY_VERSION
            .iter()
            .find(|(version, _)| *version == VECTOR_CACHE_SCHEMA_VERSION)
            .map(|(_, hash)| *hash);

        assert_eq!(
            recorded,
            Some(schema_hash.as_str()),
            "raise the schema version and record its hash instead of editing a schema in use"
        );
    }
}
