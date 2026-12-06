use std::collections::BinaryHeap;

use super::int8_vector::Int8Vector;
use super::section_vectors::VectorId;
use super::vector_cache::{VectorCache, VectorCacheError};
use super::vector_index::{StoredVectors, VectorIndex, VectorMatch, rank_closest_first};

/// How many candidates the binary codes pick before the full vectors rank them.
pub const RERANK_CANDIDATES: usize = 200;

/// One bit per dimension of every vector in memory, 32 bytes for 256 dimensions; the closest codes
/// by Hamming distance are ranked again with the full vectors read from the cache.
pub struct BinaryCodeIndex {
    dimensions: usize,
    words_per_code: usize,
    codes: Vec<u64>,
    ids: Vec<VectorId>,
}

impl BinaryCodeIndex {
    pub fn new(dimensions: usize) -> Self {
        Self {
            dimensions,
            words_per_code: dimensions.div_ceil(u64::BITS as usize).max(1),
            codes: Vec::new(),
            ids: Vec::new(),
        }
    }

    /// An index of every vector the cache holds.
    pub fn load(cache: &VectorCache) -> Result<Self, VectorCacheError> {
        let mut index = Self::new(cache.model().dimensions);
        cache.each_stored_vector(|id, vector| index.add(id, &vector))?;
        Ok(index)
    }

    pub fn code_memory_bytes(&self) -> usize {
        self.codes.len() * size_of::<u64>()
    }

    /// The `count` codes closest to the query; codes at the same distance keep the first added.
    fn candidates(&self, query_code: &[u64], count: usize) -> Vec<VectorId> {
        let mut closest: BinaryHeap<(u32, usize)> = BinaryHeap::with_capacity(count + 1);
        for (position, code) in self.codes.chunks_exact(self.words_per_code).enumerate() {
            let distance = hamming_distance(code, query_code);
            if closest.len() < count {
                closest.push((distance, position));
            } else if closest.peek().is_some_and(|farthest| distance < farthest.0) {
                closest.pop();
                closest.push((distance, position));
            }
        }
        closest
            .into_iter()
            .filter_map(|(_, position)| self.ids.get(position).copied())
            .collect()
    }
}

impl VectorIndex for BinaryCodeIndex {
    /// A vector of other dimensions is left out; the cache never holds one.
    fn add(&mut self, id: VectorId, vector: &Int8Vector) {
        if vector.dimensions() != self.dimensions {
            return;
        }
        let mut code = vector.binary_code();
        code.resize(self.words_per_code, 0);
        self.codes.extend(code);
        self.ids.push(id);
    }

    fn remove(&mut self, id: VectorId) {
        let Some(position) = self.ids.iter().position(|known| *known == id) else {
            return;
        };
        self.ids.swap_remove(position);
        let last_start = self.codes.len().saturating_sub(self.words_per_code);
        self.codes
            .copy_within(last_start.., position * self.words_per_code);
        self.codes.truncate(last_start);
    }

    fn nearest(
        &self,
        query: &Int8Vector,
        limit: usize,
        stored: &dyn StoredVectors,
    ) -> Result<Vec<VectorMatch>, VectorCacheError> {
        if limit == 0 {
            return Ok(Vec::new());
        }
        let candidates = self.candidates(&query.binary_code(), RERANK_CANDIDATES.max(limit));
        let mut matches: Vec<VectorMatch> = stored
            .stored_vectors(&candidates)?
            .into_iter()
            .map(|(id, vector)| VectorMatch {
                id,
                similarity: vector.similarity(query),
            })
            .collect();
        rank_closest_first(&mut matches);
        matches.truncate(limit);
        Ok(matches)
    }
}

/// How many dimensions of two binary codes point to opposite sides.
fn hamming_distance(left: &[u64], right: &[u64]) -> u32 {
    left.iter()
        .zip(right)
        .map(|(left, right)| (left ^ right).count_ones())
        .sum()
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;
    use crate::notes_vectors::section_vectors::{EmbeddedSection, NoteSectionHashes};
    use crate::notes_vectors::synthetic_vectors::{
        FIXTURE_DIMENSIONS, MemoryVectors, SyntheticVectors, full_int8_scan,
    };
    use crate::notes_vectors::vector_cache::{VectorModel, vector_cache_file_path};

    const FIXTURE_TOPICS: usize = 40;
    const VECTORS_PER_TOPIC: usize = 50;
    const RESULTS: usize = 10;

    fn fixture() -> (BinaryCodeIndex, MemoryVectors, SyntheticVectors) {
        let mut synthetic = SyntheticVectors::new(FIXTURE_TOPICS, 7);
        let mut index = BinaryCodeIndex::new(FIXTURE_DIMENSIONS);
        let mut stored = HashMap::new();
        for number in 0..FIXTURE_TOPICS * VECTORS_PER_TOPIC {
            let id = VectorId(i64::try_from(number).unwrap());
            let vector = synthetic.about_topic(number % FIXTURE_TOPICS);
            index.add(id, &vector);
            stored.insert(id, vector);
        }
        (index, MemoryVectors(stored), synthetic)
    }

    fn ids_of(matches: &[VectorMatch]) -> Vec<VectorId> {
        matches.iter().map(|found| found.id).collect()
    }

    fn unit_vector(values: &[f32]) -> Int8Vector {
        Int8Vector::quantized(values)
    }

    fn small_index() -> (BinaryCodeIndex, MemoryVectors) {
        let vectors = [
            (VectorId(1), unit_vector(&[1.0, 0.0, 0.0])),
            (VectorId(2), unit_vector(&[0.0, 1.0, 0.0])),
            (VectorId(3), unit_vector(&[0.0, 0.6, 0.8])),
        ];
        let mut index = BinaryCodeIndex::new(3);
        for (id, vector) in &vectors {
            index.add(*id, vector);
        }
        (index, MemoryVectors(vectors.into_iter().collect()))
    }

    #[test]
    fn the_nearest_vector_ranks_first() {
        let (index, stored) = small_index();

        let matches = index
            .nearest(&unit_vector(&[0.0, 0.5, 0.86]), 3, &stored)
            .unwrap();

        assert_eq!(ids_of(&matches), [VectorId(3), VectorId(2), VectorId(1)]);
    }

    #[test]
    fn results_equal_a_full_int8_scan_on_the_fixture() {
        let (index, stored, mut synthetic) = fixture();

        for topic in 0..FIXTURE_TOPICS {
            let query = synthetic.about_topic(topic);

            let matches = index.nearest(&query, RESULTS, &stored).unwrap();

            assert_eq!(matches, full_int8_scan(&stored, &query, RESULTS));
        }
    }

    #[test]
    fn memory_holds_32_bytes_per_section() {
        let (index, stored, _) = fixture();

        let bytes = index.code_memory_bytes();

        assert_eq!(bytes, 32 * stored.0.len());
    }

    #[test]
    fn a_removed_vector_is_no_longer_found() {
        let (mut index, stored) = small_index();

        index.remove(VectorId(1));
        index.remove(VectorId(99));

        let matches = index
            .nearest(&unit_vector(&[1.0, 0.0, 0.0]), 3, &stored)
            .unwrap();
        assert_eq!(ids_of(&matches), [VectorId(2), VectorId(3)]);
        assert_eq!(index.code_memory_bytes(), 2 * size_of::<u64>());
    }

    #[test]
    fn a_vector_of_other_dimensions_is_left_out() {
        let (mut index, _) = small_index();

        index.add(VectorId(4), &unit_vector(&[1.0, 0.0]));

        assert_eq!(index.code_memory_bytes(), 3 * size_of::<u64>());
    }

    #[test]
    fn no_results_are_asked_for_none() {
        let (index, stored) = small_index();

        let matches = index
            .nearest(&unit_vector(&[1.0, 0.0, 0.0]), 0, &stored)
            .unwrap();

        assert!(matches.is_empty());
    }

    #[test]
    fn the_index_of_a_cache_finds_its_vectors() {
        let folder = tempfile::tempdir().unwrap();
        let model = VectorModel {
            id: "model-a".to_owned(),
            dimensions: 3,
        };
        let path = vector_cache_file_path(folder.path(), "location-1");
        let mut cache = VectorCache::open(&path, &model).unwrap().0;
        cache
            .apply_note_changes(&[NoteSectionHashes {
                note_path: "Garden.md".to_owned(),
                section_hashes: vec!["roses".to_owned(), "tax".to_owned()],
            }])
            .unwrap();
        let ids = cache
            .store_vectors(&[
                EmbeddedSection {
                    section_hash: "roses".to_owned(),
                    vector: unit_vector(&[1.0, 0.0, 0.0]),
                },
                EmbeddedSection {
                    section_hash: "tax".to_owned(),
                    vector: unit_vector(&[0.0, 0.0, 1.0]),
                },
            ])
            .unwrap();

        let index = BinaryCodeIndex::load(&cache).unwrap();
        let matches = index
            .nearest(&unit_vector(&[0.9, 0.1, 0.0]), 1, &cache)
            .unwrap();

        assert_eq!(ids_of(&matches), [ids.first().unwrap().unwrap()]);
    }

    #[test]
    fn the_hamming_distance_counts_the_different_bits() {
        assert_eq!(hamming_distance(&[0b1011, 0], &[0b0001, 1]), 3);
    }
}
