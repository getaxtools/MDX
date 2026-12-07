use std::collections::BTreeSet;

use rusqlite::{OptionalExtension, Transaction, params};

use super::int8_vector::Int8Vector;
use super::vector_cache::{VectorCache, VectorCacheError};

/// The row of a stored vector, which a search index keeps in place of the section hash.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct VectorId(pub i64);

/// A note's sections as the notes index last read them; no sections means the note is gone.
pub struct NoteSectionHashes {
    pub note_path: String,
    pub section_hashes: Vec<String>,
}

/// What a change set leaves to do.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct VectorWork {
    /// Sections with no stored vector, each hash once, to embed.
    pub hashes_to_embed: Vec<String>,
    /// Vectors no section uses any more or of the wrong length, already deleted, to take out of
    /// the search index.
    pub dropped: Vec<VectorId>,
}

pub struct EmbeddedSection {
    pub section_hash: String,
    pub vector: Int8Vector,
}

impl VectorCache {
    /// Records the notes' sections, then drops the vectors no section uses any more and those of
    /// the wrong length, which are embedded again; a note renamed within one change set keeps its
    /// vectors.
    pub fn apply_note_changes(
        &mut self,
        changes: &[NoteSectionHashes],
    ) -> Result<VectorWork, VectorCacheError> {
        let vector_length = self.stored_vector_length();
        let transaction = self.connection.transaction()?;
        let mut released = BTreeSet::new();
        for change in changes {
            released.extend(section_hashes_of(&transaction, &change.note_path)?);
            replace_note_sections(&transaction, change)?;
        }
        let mut dropped = drop_unused_vectors(&transaction, &released)?;
        dropped.extend(drop_vectors_of_wrong_length(
            &transaction,
            changes,
            vector_length,
        )?);
        let work = VectorWork {
            dropped,
            hashes_to_embed: hashes_without_vectors(&transaction, changes)?,
        };
        transaction.commit()?;
        Ok(work)
    }

    /// Stores each new vector once; returns its id, or `None` where the hash already has a vector,
    /// no note uses the section any more, or the vector does not fit the model.
    pub fn store_vectors(
        &mut self,
        sections: &[EmbeddedSection],
    ) -> Result<Vec<Option<VectorId>>, VectorCacheError> {
        let dimensions = self.model().dimensions;
        let transaction = self.connection.transaction()?;
        let ids = sections
            .iter()
            .map(|section| {
                if section.vector.dimensions() == dimensions {
                    store_vector(&transaction, section)
                } else {
                    Ok(None)
                }
            })
            .collect::<Result<_, _>>()?;
        transaction.commit()?;
        Ok(ids)
    }
}

fn section_hashes_of(
    transaction: &Transaction<'_>,
    note_path: &str,
) -> Result<Vec<String>, rusqlite::Error> {
    let mut statement = transaction
        .prepare_cached("SELECT section_hash FROM note_sections WHERE note_path = ?1")?;
    let hashes = statement.query_map([note_path], |row| row.get(0))?;
    hashes.collect()
}

fn replace_note_sections(
    transaction: &Transaction<'_>,
    change: &NoteSectionHashes,
) -> Result<(), rusqlite::Error> {
    transaction
        .prepare_cached("DELETE FROM note_sections WHERE note_path = ?1")?
        .execute([&change.note_path])?;
    let mut insert = transaction.prepare_cached(
        "INSERT INTO note_sections (note_path, position, section_hash) VALUES (?1, ?2, ?3)",
    )?;
    for (position, hash) in change.section_hashes.iter().enumerate() {
        let position = i64::try_from(position).unwrap_or(i64::MAX);
        insert.execute(params![change.note_path, position, hash])?;
    }
    Ok(())
}

fn drop_unused_vectors(
    transaction: &Transaction<'_>,
    released: &BTreeSet<String>,
) -> Result<Vec<VectorId>, rusqlite::Error> {
    let mut delete = transaction.prepare_cached(
        "DELETE FROM section_vectors WHERE section_hash = ?1
         AND NOT EXISTS (SELECT 1 FROM note_sections WHERE section_hash = ?1)
         RETURNING id",
    )?;
    let mut dropped = Vec::new();
    for hash in released {
        if let Some(id) = delete.query_row([hash], |row| row.get(0)).optional()? {
            dropped.push(VectorId(id));
        }
    }
    Ok(dropped)
}

fn drop_vectors_of_wrong_length(
    transaction: &Transaction<'_>,
    changes: &[NoteSectionHashes],
    vector_length: i64,
) -> Result<Vec<VectorId>, rusqlite::Error> {
    let mut delete = transaction.prepare_cached(
        "DELETE FROM section_vectors WHERE section_hash = ?1 AND length(vector) <> ?2 RETURNING id",
    )?;
    let hashes: BTreeSet<&String> = changes
        .iter()
        .flat_map(|change| &change.section_hashes)
        .collect();
    let mut dropped = Vec::new();
    for hash in hashes {
        if let Some(id) = delete
            .query_row(params![hash, vector_length], |row| row.get(0))
            .optional()?
        {
            dropped.push(VectorId(id));
        }
    }
    Ok(dropped)
}

fn hashes_without_vectors(
    transaction: &Transaction<'_>,
    changes: &[NoteSectionHashes],
) -> Result<Vec<String>, rusqlite::Error> {
    let mut has_vector =
        transaction.prepare_cached("SELECT 1 FROM section_vectors WHERE section_hash = ?1")?;
    let mut missing = BTreeSet::new();
    for hash in changes.iter().flat_map(|change| &change.section_hashes) {
        if !missing.contains(hash) && !has_vector.exists([hash])? {
            missing.insert(hash.clone());
        }
    }
    Ok(missing.into_iter().collect())
}

fn store_vector(
    transaction: &Transaction<'_>,
    section: &EmbeddedSection,
) -> Result<Option<VectorId>, rusqlite::Error> {
    let inserted = transaction
        .prepare_cached(
            "INSERT OR IGNORE INTO section_vectors (section_hash, scale, vector)
             SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM note_sections WHERE section_hash = ?1)",
        )?
        .execute(params![
            section.section_hash,
            f64::from(section.vector.scale()),
            section.vector.stored_bytes()
        ])?;
    Ok((inserted == 1).then(|| VectorId(transaction.last_insert_rowid())))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::notes_vectors::vector_cache::{VectorModel, vector_cache_file_path};
    use crate::notes_vectors::vector_index::StoredVectors;

    const DIMENSIONS: usize = 4;

    fn open_cache(folder: &tempfile::TempDir) -> VectorCache {
        let model = VectorModel {
            id: "model-a".to_owned(),
            dimensions: DIMENSIONS,
        };
        VectorCache::open(&vector_cache_file_path(folder.path(), "location-1"), &model)
            .unwrap()
            .0
    }

    fn note(note_path: &str, section_hashes: &[&str]) -> NoteSectionHashes {
        NoteSectionHashes {
            note_path: note_path.to_owned(),
            section_hashes: section_hashes
                .iter()
                .map(|hash| (*hash).to_owned())
                .collect(),
        }
    }

    fn embedded(section_hash: &str) -> EmbeddedSection {
        EmbeddedSection {
            section_hash: section_hash.to_owned(),
            vector: Int8Vector::quantized(&[1.0, 0.5, 0.0, -0.5]),
        }
    }

    fn embed_all(cache: &mut VectorCache, work: &VectorWork) {
        let sections: Vec<EmbeddedSection> = work
            .hashes_to_embed
            .iter()
            .map(|hash| embedded(hash))
            .collect();
        cache.store_vectors(&sections).unwrap();
    }

    fn stored_hashes(cache: &VectorCache) -> Vec<String> {
        let mut statement = cache
            .connection
            .prepare("SELECT section_hash FROM section_vectors ORDER BY section_hash")
            .unwrap();
        statement
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    #[test]
    fn an_unchanged_section_is_not_embedded_again() {
        let folder = tempfile::tempdir().unwrap();
        let mut cache = open_cache(&folder);
        let first = cache
            .apply_note_changes(&[note("Plan.md", &["intro", "steps"])])
            .unwrap();
        embed_all(&mut cache, &first);

        let work = cache
            .apply_note_changes(&[note("Plan.md", &["intro", "steps edited"])])
            .unwrap();

        assert_eq!(first.hashes_to_embed, ["intro", "steps"]);
        assert_eq!(work.hashes_to_embed, ["steps edited"]);
    }

    #[test]
    fn only_changed_sections_are_processed() {
        let folder = tempfile::tempdir().unwrap();
        let mut cache = open_cache(&folder);
        let built = cache
            .apply_note_changes(&[note("Week.md", &["mon", "tue", "wed", "thu", "fri"])])
            .unwrap();
        embed_all(&mut cache, &built);

        let work = cache
            .apply_note_changes(&[note("Week.md", &["mon", "tue", "wed edited", "thu", "fri"])])
            .unwrap();

        assert_eq!(work.hashes_to_embed, ["wed edited"]);
    }

    #[test]
    fn a_section_two_notes_share_is_embedded_once() {
        let folder = tempfile::tempdir().unwrap();
        let mut cache = open_cache(&folder);

        let work = cache
            .apply_note_changes(&[note("A.md", &["shared"]), note("B.md", &["shared"])])
            .unwrap();

        assert_eq!(work.hashes_to_embed, ["shared"]);
    }

    #[test]
    fn a_renamed_note_reuses_its_vectors() {
        let folder = tempfile::tempdir().unwrap();
        let mut cache = open_cache(&folder);
        let built = cache
            .apply_note_changes(&[note("Old name.md", &["intro", "steps"])])
            .unwrap();
        embed_all(&mut cache, &built);

        let work = cache
            .apply_note_changes(&[
                note("Old name.md", &[]),
                note("New name.md", &["intro", "steps"]),
            ])
            .unwrap();

        assert_eq!(work, VectorWork::default());
        assert_eq!(stored_hashes(&cache), ["intro", "steps"]);
    }

    #[test]
    fn rebuild_notes_index_keeps_the_vectors() {
        let folder = tempfile::tempdir().unwrap();
        let mut cache = open_cache(&folder);
        let notes = [note("A.md", &["a1", "a2"]), note("B.md", &["b1"])];
        let built = cache.apply_note_changes(&notes).unwrap();
        embed_all(&mut cache, &built);

        let work = cache.apply_note_changes(&notes).unwrap();

        assert_eq!(work, VectorWork::default());
        assert_eq!(stored_hashes(&cache), ["a1", "a2", "b1"]);
    }

    #[test]
    fn a_removed_sections_vector_is_dropped_when_no_section_uses_it() {
        let folder = tempfile::tempdir().unwrap();
        let mut cache = open_cache(&folder);
        let built = cache
            .apply_note_changes(&[note("A.md", &["kept", "shared"]), note("B.md", &["shared"])])
            .unwrap();
        embed_all(&mut cache, &built);

        let still_used = cache
            .apply_note_changes(&[note("A.md", &["kept"])])
            .unwrap();
        let unused = cache.apply_note_changes(&[note("B.md", &[])]).unwrap();

        assert!(still_used.dropped.is_empty());
        assert_eq!(unused.dropped.len(), 1);
        assert_eq!(stored_hashes(&cache), ["kept"]);
    }

    #[test]
    fn a_dropped_vectors_id_is_never_given_to_another_vector() {
        let folder = tempfile::tempdir().unwrap();
        let mut cache = open_cache(&folder);
        cache
            .apply_note_changes(&[note("Old.md", &["old text"])])
            .unwrap();
        let old_id = cache.store_vectors(&[embedded("old text")]).unwrap()[0].unwrap();
        let removed = cache.apply_note_changes(&[note("Old.md", &[])]).unwrap();
        cache
            .apply_note_changes(&[note("Old.md", &["new text"])])
            .unwrap();

        let new_id = cache.store_vectors(&[embedded("new text")]).unwrap()[0].unwrap();

        assert_eq!(removed.dropped, [old_id]);
        assert_ne!(new_id, old_id);
        assert!(cache.stored_vectors(&[old_id]).unwrap().is_empty());
    }

    #[test]
    fn a_stored_vector_of_the_wrong_length_is_embedded_again() {
        let folder = tempfile::tempdir().unwrap();
        let mut cache = open_cache(&folder);
        cache
            .apply_note_changes(&[note("A.md", &["intro"])])
            .unwrap();
        let damaged_id = cache.store_vectors(&[embedded("intro")]).unwrap()[0].unwrap();
        cache
            .connection
            .execute(
                "UPDATE section_vectors SET vector = x'0102' WHERE id = ?1",
                [damaged_id.0],
            )
            .unwrap();

        let work = cache
            .apply_note_changes(&[note("A.md", &["intro"])])
            .unwrap();
        let rebuilt_id = cache.store_vectors(&[embedded("intro")]).unwrap()[0].unwrap();

        assert_eq!(work.hashes_to_embed, ["intro"]);
        assert_eq!(work.dropped, [damaged_id]);
        assert_eq!(
            cache.stored_vectors(&[rebuilt_id]).unwrap(),
            [(rebuilt_id, embedded("intro").vector)]
        );
    }

    #[test]
    fn a_vector_for_a_section_no_note_uses_is_not_stored() {
        let folder = tempfile::tempdir().unwrap();
        let mut cache = open_cache(&folder);
        cache
            .apply_note_changes(&[note("A.md", &["current"])])
            .unwrap();

        let ids = cache
            .store_vectors(&[embedded("current"), embedded("left meanwhile")])
            .unwrap();

        assert!(ids.first().unwrap().is_some());
        assert_eq!(ids.get(1), Some(&None));
        assert_eq!(stored_hashes(&cache), ["current"]);
    }

    #[test]
    fn a_hash_that_has_a_vector_is_not_stored_twice() {
        let folder = tempfile::tempdir().unwrap();
        let mut cache = open_cache(&folder);
        cache
            .apply_note_changes(&[note("A.md", &["intro"])])
            .unwrap();
        cache.store_vectors(&[embedded("intro")]).unwrap();

        let ids = cache.store_vectors(&[embedded("intro")]).unwrap();

        assert_eq!(ids, [None]);
    }

    #[test]
    fn a_vector_of_other_dimensions_is_not_stored() {
        let folder = tempfile::tempdir().unwrap();
        let mut cache = open_cache(&folder);
        cache
            .apply_note_changes(&[note("A.md", &["intro"])])
            .unwrap();
        let too_long = EmbeddedSection {
            section_hash: "intro".to_owned(),
            vector: Int8Vector::quantized(&[1.0; DIMENSIONS + 1]),
        };

        let ids = cache.store_vectors(&[too_long]).unwrap();

        assert_eq!(ids, [None]);
        assert!(stored_hashes(&cache).is_empty());
    }
}
