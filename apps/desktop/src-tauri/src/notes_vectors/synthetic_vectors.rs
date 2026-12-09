//! Made-up vectors grouped by topic, as a model gives notes about the same subject, from a fixed
//! seed so every run sees the same ones.

use std::collections::HashMap;

use super::int8_vector::Int8Vector;
use super::section_vectors::VectorId;
use super::vector_cache::VectorCacheError;
use super::vector_index::{StoredVectors, VectorMatch, rank_closest_first};

pub const FIXTURE_DIMENSIONS: usize = 256;
const NOISE_SHARE: f32 = 1.0;

pub struct SyntheticVectors {
    random_state: u64,
    topic_centres: Vec<Vec<f32>>,
}

impl SyntheticVectors {
    pub fn new(topic_count: usize, seed: u64) -> Self {
        let mut vectors = Self {
            random_state: seed,
            topic_centres: Vec::new(),
        };
        vectors.topic_centres = (0..topic_count).map(|_| vectors.random_values()).collect();
        vectors
    }

    /// A unit vector about the topic: its centre plus as much noise again.
    pub fn about_topic(&mut self, topic: usize) -> Int8Vector {
        let noise = self.random_values();
        let centre = &self.topic_centres[topic % self.topic_centres.len()];
        let values: Vec<f32> = centre
            .iter()
            .zip(noise)
            .map(|(centre, noise)| centre + NOISE_SHARE * noise)
            .collect();
        let length = values.iter().map(|value| value * value).sum::<f32>().sqrt();
        let unit: Vec<f32> = values.iter().map(|value| value / length).collect();
        Int8Vector::quantized(&unit)
    }

    fn random_values(&mut self) -> Vec<f32> {
        (0..FIXTURE_DIMENSIONS)
            .map(|_| self.next_between_minus_one_and_one())
            .collect()
    }

    // SplitMix64: small, fast and the same on every machine.
    fn next_between_minus_one_and_one(&mut self) -> f32 {
        self.random_state = self.random_state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut mixed = self.random_state;
        mixed = (mixed ^ (mixed >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        mixed = (mixed ^ (mixed >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        mixed ^= mixed >> 31;
        (mixed >> 40) as f32 / (1_u64 << 24) as f32 * 2.0 - 1.0
    }
}

/// Vectors kept in memory, standing in for the cache file.
pub struct MemoryVectors(pub HashMap<VectorId, Int8Vector>);

impl StoredVectors for MemoryVectors {
    fn stored_vectors(
        &self,
        ids: &[VectorId],
    ) -> Result<Vec<(VectorId, Int8Vector)>, VectorCacheError> {
        Ok(ids
            .iter()
            .filter_map(|id| Some((*id, self.0.get(id)?.clone())))
            .collect())
    }
}

/// The exact answer: every vector compared with the query.
pub fn full_int8_scan(
    vectors: &MemoryVectors,
    query: &Int8Vector,
    limit: usize,
) -> Vec<VectorMatch> {
    let mut matches: Vec<VectorMatch> = vectors
        .0
        .iter()
        .map(|(id, vector)| VectorMatch {
            id: *id,
            similarity: vector.similarity(query),
        })
        .collect();
    rank_closest_first(&mut matches);
    matches.truncate(limit);
    matches
}
