const INT8_LIMIT: f32 = 127.0;
const BITS_PER_WORD: usize = 64;

/// A section's vector stored in one byte per dimension, with the scale that turns it back into numbers.
#[derive(Debug, Clone, PartialEq)]
pub struct Int8Vector {
    scale: f32,
    values: Vec<i8>,
}

impl Int8Vector {
    /// Scales the vector so its largest value becomes 127, then rounds every value to a whole number.
    pub fn quantized(values: &[f32]) -> Self {
        let largest = values
            .iter()
            .fold(0.0_f32, |largest, value| largest.max(value.abs()));
        if largest == 0.0 || !largest.is_finite() {
            return Self {
                scale: 0.0,
                values: vec![0; values.len()],
            };
        }
        let scale = largest / INT8_LIMIT;
        Self {
            scale,
            values: values
                .iter()
                .map(|value| (value / scale).round().clamp(-INT8_LIMIT, INT8_LIMIT) as i8)
                .collect(),
        }
    }

    pub fn from_stored(scale: f32, bytes: &[u8]) -> Self {
        Self {
            scale,
            values: bytes
                .iter()
                .map(|byte| i8::from_ne_bytes(byte.to_ne_bytes()))
                .collect(),
        }
    }

    pub fn scale(&self) -> f32 {
        self.scale
    }

    pub fn stored_bytes(&self) -> Vec<u8> {
        self.values
            .iter()
            .map(|value| u8::from_ne_bytes(value.to_ne_bytes()))
            .collect()
    }

    pub fn dimensions(&self) -> usize {
        self.values.len()
    }

    /// The dot product of the two vectors as numbers; for vectors of length one it is their cosine.
    pub fn similarity(&self, other: &Self) -> f32 {
        let whole_number_dot: i32 = self
            .values
            .iter()
            .zip(&other.values)
            .map(|(left, right)| i32::from(*left) * i32::from(*right))
            .sum();
        whole_number_dot as f32 * self.scale * other.scale
    }

    /// One bit per dimension, set where the value is above zero.
    pub fn binary_code(&self) -> Vec<u64> {
        self.values
            .chunks(BITS_PER_WORD)
            .map(|chunk| {
                chunk
                    .iter()
                    .enumerate()
                    .filter(|(_, value)| **value > 0)
                    .fold(0_u64, |word, (bit, _)| word | (1 << bit))
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_largest_value_becomes_127() {
        let vector = Int8Vector::quantized(&[0.5, -1.0, 0.25]);

        assert_eq!(vector.stored_bytes(), [64_u8, 129, 32]);
        assert!((vector.scale() - 1.0 / 127.0).abs() < f32::EPSILON);
    }

    #[test]
    fn a_vector_of_zeros_keeps_its_length() {
        let vector = Int8Vector::quantized(&[0.0; 3]);

        assert_eq!(vector.dimensions(), 3);
        assert!(vector.similarity(&vector).abs() < f32::EPSILON);
    }

    #[test]
    fn a_stored_vector_reads_back_unchanged() {
        let vector = Int8Vector::quantized(&[0.3, -0.7, 0.1, 0.9]);

        let read = Int8Vector::from_stored(vector.scale(), &vector.stored_bytes());

        assert_eq!(read, vector);
    }

    #[test]
    fn the_similarity_of_a_unit_vector_with_itself_is_about_one() {
        let vector = Int8Vector::quantized(&[0.6, 0.0, -0.8]);

        assert!((vector.similarity(&vector) - 1.0).abs() < 0.01);
    }

    #[test]
    fn the_binary_code_has_one_bit_per_dimension() {
        let mut values = vec![-1.0; 70];
        values[0] = 1.0;
        values[65] = 1.0;

        let code = Int8Vector::quantized(&values).binary_code();

        assert_eq!(code, [1, 2]);
    }
}
