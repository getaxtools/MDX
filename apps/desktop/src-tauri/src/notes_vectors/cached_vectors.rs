use rusqlite::{OptionalExtension, Row};

use super::int8_vector::Int8Vector;
use super::section_vectors::VectorId;
use super::vector_cache::{VectorCache, VectorCacheError};
use super::vector_index::StoredVectors;

impl VectorCache {
    /// Hands every stored vector of the model's dimensions to `visit`, to fill a search index when
    /// the workspace opens.
    pub fn each_stored_vector(
        &self,
        mut visit: impl FnMut(VectorId, Int8Vector),
    ) -> Result<(), VectorCacheError> {
        let mut statement = self.connection.prepare(
            "SELECT id, scale, vector FROM section_vectors WHERE length(vector) = ?1 ORDER BY id",
        )?;
        let mut rows = statement.query([self.stored_vector_length()])?;
        while let Some(row) = rows.next()? {
            visit(VectorId(row.get(0)?), vector_from(row, 1)?);
        }
        Ok(())
    }

    /// One byte per dimension; a vector of another length is never read, as it would rank wrongly.
    pub(super) fn stored_vector_length(&self) -> i64 {
        i64::try_from(self.model().dimensions).unwrap_or(i64::MAX)
    }
}

impl StoredVectors for VectorCache {
    fn stored_vectors(
        &self,
        ids: &[VectorId],
    ) -> Result<Vec<(VectorId, Int8Vector)>, VectorCacheError> {
        let mut statement = self.connection.prepare_cached(
            "SELECT scale, vector FROM section_vectors WHERE id = ?1 AND length(vector) = ?2",
        )?;
        let vector_length = self.stored_vector_length();
        let mut found = Vec::with_capacity(ids.len());
        for id in ids {
            if let Some(vector) = statement
                .query_row([id.0, vector_length], |row| vector_from(row, 0))
                .optional()?
            {
                found.push((*id, vector));
            }
        }
        Ok(found)
    }
}

fn vector_from(row: &Row<'_>, scale_column: usize) -> Result<Int8Vector, rusqlite::Error> {
    let scale: f64 = row.get(scale_column)?;
    let bytes: Vec<u8> = row.get(scale_column + 1)?;
    Ok(Int8Vector::from_stored(scale as f32, &bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::notes_vectors::section_vectors::{EmbeddedSection, NoteSectionHashes};
    use crate::notes_vectors::vector_cache::{VectorModel, vector_cache_file_path};

    fn cache_with_two_vectors(folder: &tempfile::TempDir) -> (VectorCache, Vec<Option<VectorId>>) {
        let model = VectorModel {
            id: "model-a".to_owned(),
            dimensions: 2,
        };
        let path = vector_cache_file_path(folder.path(), "location-1");
        let mut cache = VectorCache::open(&path, &model).unwrap().0;
        cache
            .apply_note_changes(&[NoteSectionHashes {
                note_path: "A.md".to_owned(),
                section_hashes: vec!["first".to_owned(), "second".to_owned()],
            }])
            .unwrap();
        let ids = cache
            .store_vectors(&[
                EmbeddedSection {
                    section_hash: "first".to_owned(),
                    vector: Int8Vector::quantized(&[1.0, 0.0]),
                },
                EmbeddedSection {
                    section_hash: "second".to_owned(),
                    vector: Int8Vector::quantized(&[0.0, -1.0]),
                },
            ])
            .unwrap();
        (cache, ids)
    }

    #[test]
    fn every_stored_vector_is_visited_once() {
        let folder = tempfile::tempdir().unwrap();
        let (cache, ids) = cache_with_two_vectors(&folder);
        let mut visited = Vec::new();

        cache
            .each_stored_vector(|id, vector| visited.push((Some(id), vector)))
            .unwrap();

        assert_eq!(
            visited,
            [
                (*ids.first().unwrap(), Int8Vector::quantized(&[1.0, 0.0])),
                (*ids.get(1).unwrap(), Int8Vector::quantized(&[0.0, -1.0])),
            ]
        );
    }

    #[test]
    fn a_stored_vector_of_other_dimensions_is_never_read() {
        let folder = tempfile::tempdir().unwrap();
        let (cache, ids) = cache_with_two_vectors(&folder);
        let first = ids.first().unwrap().unwrap();
        let second = ids.get(1).unwrap().unwrap();
        cache
            .connection
            .execute(
                "UPDATE section_vectors SET vector = x'010203' WHERE id = ?1",
                [second.0],
            )
            .unwrap();
        let mut visited = Vec::new();

        cache.each_stored_vector(|id, _| visited.push(id)).unwrap();
        let read = cache.stored_vectors(&[first, second]).unwrap();

        assert_eq!(visited, [first]);
        assert_eq!(read, [(first, Int8Vector::quantized(&[1.0, 0.0]))]);
    }

    #[test]
    fn a_dropped_vector_is_no_longer_read() {
        let folder = tempfile::tempdir().unwrap();
        let (mut cache, ids) = cache_with_two_vectors(&folder);
        let first = ids.first().unwrap().unwrap();
        let second = ids.get(1).unwrap().unwrap();
        cache
            .apply_note_changes(&[NoteSectionHashes {
                note_path: "A.md".to_owned(),
                section_hashes: vec!["second".to_owned()],
            }])
            .unwrap();

        let read = cache.stored_vectors(&[first, second]).unwrap();

        assert_eq!(read, [(second, Int8Vector::quantized(&[0.0, -1.0]))]);
    }
}
