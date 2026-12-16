//! Run with `cargo test --release --lib vector_benchmark -- --ignored --nocapture`; it prints the
//! numbers the design records and fails when a query is slower than the target.

use std::fs;
use std::time::{Duration, Instant};

use super::binary_code_index::BinaryCodeIndex;
use super::section_vectors::{EmbeddedSection, NoteSectionHashes};
use super::synthetic_vectors::{FIXTURE_DIMENSIONS, SyntheticVectors};
use super::vector_cache::{VectorCache, VectorModel, vector_cache_file_path};
use super::vector_index::VectorIndex;

const NOTE_COUNT: usize = 50_000;
const SECTIONS_PER_NOTE: usize = 5;
const TOPICS: usize = 500;
const QUERY_TARGET: Duration = Duration::from_millis(150);
const QUERY_RUNS: u32 = 20;
const RESULTS: usize = 50;

fn section_hash(note: usize, section: usize) -> String {
    format!("{:064x}", note * SECTIONS_PER_NOTE + section)
}

fn notes() -> Vec<NoteSectionHashes> {
    (0..NOTE_COUNT)
        .map(|note| NoteSectionHashes {
            note_path: format!("Folder {}/Note {note}.md", note / 250),
            section_hashes: (0..SECTIONS_PER_NOTE)
                .map(|section| section_hash(note, section))
                .collect(),
        })
        .collect()
}

fn embedded_sections(synthetic: &mut SyntheticVectors) -> Vec<EmbeddedSection> {
    (0..NOTE_COUNT)
        .flat_map(|note| (0..SECTIONS_PER_NOTE).map(move |section| (note, section)))
        .map(|(note, section)| EmbeddedSection {
            section_hash: section_hash(note, section),
            vector: synthetic.about_topic(note + section),
        })
        .collect()
}

#[test]
#[ignore = "a benchmark; run it by hand in a release build"]
fn the_50_000_notes_answer_under_150_ms() {
    let folder = tempfile::tempdir().unwrap();
    let path = vector_cache_file_path(folder.path(), "benchmark");
    let model = VectorModel {
        id: "benchmark".to_owned(),
        dimensions: FIXTURE_DIMENSIONS,
    };
    let mut cache = VectorCache::open(&path, &model).unwrap().0;
    let mut synthetic = SyntheticVectors::new(TOPICS, 11);
    cache.apply_note_changes(&notes()).unwrap();
    let started = Instant::now();
    cache
        .store_vectors(&embedded_sections(&mut synthetic))
        .unwrap();
    let store = started.elapsed();

    let started = Instant::now();
    let index = BinaryCodeIndex::load(&cache).unwrap();
    let load = started.elapsed();
    let queries: Vec<_> = (0..QUERY_RUNS)
        .map(|run| synthetic.about_topic(run as usize))
        .collect();
    let started = Instant::now();
    for query in &queries {
        assert_eq!(
            index.nearest(query, RESULTS, &cache).unwrap().len(),
            RESULTS
        );
    }
    let query = started.elapsed() / QUERY_RUNS;

    let cache_kib = fs::metadata(&path).map_or(0, |metadata| metadata.len()) / 1024;
    println!(
        "{NOTE_COUNT} notes, {} sections: store {store:?}, load {load:?}, codes {} KiB, cache {cache_kib} KiB, query {query:?}",
        NOTE_COUNT * SECTIONS_PER_NOTE,
        index.code_memory_bytes() / 1024,
    );
    assert!(query < QUERY_TARGET, "a query took {query:?}");
}
