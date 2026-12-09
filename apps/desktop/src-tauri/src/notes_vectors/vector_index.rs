use super::int8_vector::Int8Vector;
use super::section_vectors::VectorId;
use super::vector_cache::VectorCacheError;

/// A vector found for a query; a higher similarity is closer in meaning.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct VectorMatch {
    pub id: VectorId,
    pub similarity: f32,
}

/// Where an index reads the full vectors to rank its candidates.
pub trait StoredVectors {
    /// The vectors of the ids that are still stored, in the order asked.
    fn stored_vectors(
        &self,
        ids: &[VectorId],
    ) -> Result<Vec<(VectorId, Int8Vector)>, VectorCacheError>;
}

/// Finds the section vectors closest to a query, so another kind of index can replace one without
/// changing its callers.
pub trait VectorIndex {
    fn add(&mut self, id: VectorId, vector: &Int8Vector);
    fn remove(&mut self, id: VectorId);
    /// Up to `limit` vectors, closest first.
    fn nearest(
        &self,
        query: &Int8Vector,
        limit: usize,
        stored: &dyn StoredVectors,
    ) -> Result<Vec<VectorMatch>, VectorCacheError>;
}

/// Closest first; equal similarities keep a fixed order by id.
pub fn rank_closest_first(matches: &mut [VectorMatch]) {
    matches.sort_by(|left, right| {
        right
            .similarity
            .total_cmp(&left.similarity)
            .then_with(|| left.id.cmp(&right.id))
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(id: i64, similarity: f32) -> VectorMatch {
        VectorMatch {
            id: VectorId(id),
            similarity,
        }
    }

    #[test]
    fn the_closest_match_comes_first_and_ties_keep_the_order_of_their_ids() {
        let mut matches = [found(3, 0.5), found(2, 0.9), found(1, 0.5)];

        rank_closest_first(&mut matches);

        assert_eq!(matches, [found(2, 0.9), found(1, 0.5), found(3, 0.5)]);
    }
}
