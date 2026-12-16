//! The entry points that read bytes another program could have written: every protected file, the
//! manifest and the vault file come from disk, where a sync tool or an attacker may have put anything.
//! A fuzz target feeds them arbitrary bytes; they must refuse what they cannot read, never panic, and
//! never allocate more than their limits allow.

use super::encrypted_file::{ExpectedFile, FileHeader, open_file, parse_plain_stream};
use super::key_slots::{DataKey, VAULT_ID_BYTES, unwrap_data_key};
use super::manifest::Manifest;
use super::section_records::SectionRecord;
use super::vault_file::Vault;

/// The vault id the fuzz target reads with; its seed inputs are sealed for this vault.
#[cfg(any(test, fuzzing))]
pub const FUZZ_VAULT_ID: [u8; VAULT_ID_BYTES] = [0x46; VAULT_ID_BYTES];

/// The data key the fuzz target reads with. Its seed inputs are sealed with it, so an input that
/// still opens after a mutation is found again from its bytes alone.
#[cfg(any(test, fuzzing))]
pub fn fuzz_data_key() -> DataKey {
    DataKey::with_bytes_for_tests(1, [0x5A; super::KEY_BYTES])
}

/// Reads `bytes` as each kind of protected input with a fixed key, as a fuzz target does.
pub fn read_untrusted_input(bytes: &[u8], data_key: &DataKey, vault_id: &[u8; VAULT_ID_BYTES]) {
    if let Ok(header) = FileHeader::parse(bytes) {
        let _ = open_file(
            bytes,
            data_key,
            vault_id,
            &ExpectedFile::note(header.note_id),
        );
    }
    let _ = Manifest::open(bytes, data_key, vault_id);
    read_as_decrypted_content(bytes);
    read_as_vault(bytes, data_key);
}

/// A changed byte fails a file's authentication, so mutated files rarely reach what is read after
/// decryption; those parsers are fed the bytes directly as well.
fn read_as_decrypted_content(bytes: &[u8]) {
    let _ = parse_plain_stream(bytes);
    let _ = Manifest::from_content(0, bytes);
}

/// The vault file, then each key slot it holds opened with the fixed key, as an unlock would.
fn read_as_vault(bytes: &[u8], data_key: &DataKey) {
    let Ok(vault) = Vault::from_json(bytes) else {
        return;
    };
    let _ = SectionRecord::of(&vault, 0);
    for slot in &vault.slots {
        let _ = unwrap_data_key(slot, data_key.bytes(), &vault.vault_id);
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;

    use super::*;
    use crate::protected_notes::encrypted_file::tests::{VAULT, header, metadata};
    use crate::protected_notes::{
        FileKind, FileMetadata, KdfParameters, KeySlot, Manifest, ManifestEntry,
        PASSWORD_SALT_BYTES, SlotKind, json_sized_once, seal_file, wrap_data_key,
    };

    const SEED_NOTE_ID: [u8; 16] = [0x4E; 16];
    const ONE_CHUNK_NOTE: &str = "note-one-chunk.mdxp";
    const TWO_CHUNK_NOTE: &str = "note-two-chunks.mdxp";
    const SEALED_MANIFEST: &str = "manifest.mdxp";
    const VAULT_FILE: &str = "vault.json";
    const MANIFEST_CONTENT: &str = "manifest-content.json";
    const PLAIN_STREAM: &str = "plain-stream.bin";

    /// A small generator with a fixed seed, so every run feeds the same inputs.
    struct Xorshift(u64);

    impl Xorshift {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }

        fn below(&mut self, limit: usize) -> usize {
            usize::try_from(self.next() % u64::try_from(limit.max(1)).unwrap()).unwrap()
        }
    }

    fn mutated(original: &[u8], random: &mut Xorshift) -> Vec<u8> {
        let mut bytes = original.to_vec();
        match random.below(4) {
            0 => {
                let place = random.below(bytes.len());
                if let Some(byte) = bytes.get_mut(place) {
                    *byte ^= u8::try_from(random.below(255) + 1).unwrap();
                }
            }
            1 => bytes.truncate(random.below(bytes.len())),
            2 => bytes
                .extend((0..random.below(300)).map(|_| u8::try_from(random.below(256)).unwrap())),
            _ => {
                let start = random.below(bytes.len());
                bytes.drain(start..(start + random.below(100)).min(bytes.len()));
            }
        }
        bytes
    }

    #[test]
    fn arbitrary_and_mutated_inputs_are_refused_without_panicking() {
        let key = DataKey::generate(1).unwrap();
        let note = seal_file(&header(2, &key), &metadata("Note"), b"text", &key).unwrap();
        let manifest = Manifest {
            revision: 1,
            entries: vec![ManifestEntry {
                note_id: [5; 16],
                revision: 2,
                title: "Note".to_owned(),
                folder: String::new(),
                kind: crate::protected_notes::FileKind::Note,
                modified_ms: 1,
            }],
            previous_key_files: None,
        }
        .seal(&VAULT, &key)
        .unwrap();
        let vault = Vault::create("correct horse battery", KdfParameters::FLOOR)
            .unwrap()
            .vault
            .to_json()
            .unwrap();
        let seeds = [note, manifest, vault, Vec::new(), b"MDXP".to_vec()];
        let mut random = Xorshift(0x9E37_79B9_7F4A_7C15);

        for round in 0..3_000 {
            let seed = &seeds[round % seeds.len()];
            let input = mutated(seed, &mut random);
            read_untrusted_input(&input, &key, &VAULT);
            if input != *seed {
                let expected =
                    ExpectedFile::note(crate::protected_notes::encrypted_file::tests::NOTE);
                assert!(
                    open_file(&input, &key, &VAULT, &expected).is_err(),
                    "round {round}"
                );
            }
        }
    }

    fn fuzz_seed_folder() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("fuzz/corpus/protected_notes_parsers")
    }

    fn read_seed(name: &str) -> Vec<u8> {
        fs::read(fuzz_seed_folder().join(name)).unwrap()
    }

    #[test]
    fn every_fuzz_seed_input_reads_as_the_kind_it_seeds() {
        let key = fuzz_data_key();
        let note = ExpectedFile::note(SEED_NOTE_ID);

        let one_chunk = open_file(&read_seed(ONE_CHUNK_NOTE), &key, &FUZZ_VAULT_ID, &note);
        let two_chunks = open_file(&read_seed(TWO_CHUNK_NOTE), &key, &FUZZ_VAULT_ID, &note);
        let manifest = Manifest::open(&read_seed(SEALED_MANIFEST), &key, &FUZZ_VAULT_ID);
        let vault = Vault::from_json(&read_seed(VAULT_FILE)).unwrap();
        let manifest_content = Manifest::from_content(0, &read_seed(MANIFEST_CONTENT));
        let plain_stream = parse_plain_stream(&read_seed(PLAIN_STREAM));

        assert_eq!(one_chunk.unwrap().content.as_slice(), b"# Seed\n");
        assert_eq!(
            two_chunks.unwrap().content.len(),
            crate::protected_notes::PLAIN_CHUNK_BYTES
        );
        assert_eq!(manifest.unwrap().entries.len(), 1);
        assert_eq!(vault.vault_id, FUZZ_VAULT_ID);
        for slot in &vault.slots {
            let unwrapped = unwrap_data_key(slot, key.bytes(), &vault.vault_id).unwrap();
            assert_eq!(unwrapped.bytes(), key.bytes());
        }
        assert_eq!(manifest_content.unwrap().entries.len(), 1);
        assert_eq!(plain_stream.unwrap().1.as_slice(), b"# Seed\n");
    }

    #[test]
    fn every_fuzz_seed_input_is_read_without_panicking() {
        let key = fuzz_data_key();

        for seed in fs::read_dir(fuzz_seed_folder()).unwrap() {
            read_untrusted_input(
                &fs::read(seed.unwrap().path()).unwrap(),
                &key,
                &FUZZ_VAULT_ID,
            );
        }
    }

    fn seed_header(revision: u64, note_id: [u8; 16], key: &DataKey) -> FileHeader {
        FileHeader {
            vault_id: FUZZ_VAULT_ID,
            data_key_id: key.id,
            note_id,
            revision,
        }
    }

    fn seed_manifest() -> Manifest {
        Manifest {
            revision: 3,
            entries: vec![ManifestEntry {
                note_id: SEED_NOTE_ID,
                revision: 2,
                title: "Seed".to_owned(),
                folder: "Folder".to_owned(),
                kind: FileKind::Note,
                modified_ms: 1_700_000_000_000,
            }],
            previous_key_files: None,
        }
    }

    fn seed_metadata(content: &[u8]) -> FileMetadata {
        let mut seed = metadata("Seed");
        seed.content_length = u64::try_from(content.len()).unwrap();
        seed
    }

    /// `u32 metadata length ‖ metadata JSON ‖ content ‖ zeros up to the next KiB`, as a decrypted file.
    fn seed_plain_stream(content: &[u8]) -> Vec<u8> {
        let metadata_json = json_sized_once(&seed_metadata(content)).unwrap();
        let mut plain = u32::try_from(metadata_json.len())
            .unwrap()
            .to_be_bytes()
            .to_vec();
        plain.extend_from_slice(&metadata_json);
        plain.extend_from_slice(content);
        plain.resize(plain.len().div_ceil(1_024) * 1_024, 0);
        plain
    }

    fn seed_vault(key: &DataKey) -> Vec<u8> {
        let password = SlotKind::Password {
            parameters: KdfParameters::FLOOR,
            salt: [0x53; PASSWORD_SALT_BYTES],
        };
        let slots: Vec<KeySlot> = [password, SlotKind::Recovery, SlotKind::Device]
            .into_iter()
            .map(|kind| wrap_data_key(key, key.bytes(), &FUZZ_VAULT_ID, kind).unwrap())
            .collect();
        Vault {
            vault_id: FUZZ_VAULT_ID,
            slots,
        }
        .to_json()
        .unwrap()
    }

    fn fuzz_seed_inputs() -> Vec<(&'static str, Vec<u8>)> {
        let key = fuzz_data_key();
        let short_note = b"# Seed\n".to_vec();
        let long_note = vec![b'a'; crate::protected_notes::PLAIN_CHUNK_BYTES];
        let seal_note = |content: &[u8]| {
            let header = seed_header(2, SEED_NOTE_ID, &key);
            seal_file(&header, &seed_metadata(content), content, &key).unwrap()
        };
        let sealed_manifest = seed_manifest().seal(&FUZZ_VAULT_ID, &key).unwrap();
        let manifest_content = open_file(
            &sealed_manifest,
            &key,
            &FUZZ_VAULT_ID,
            &ExpectedFile::MANIFEST,
        )
        .unwrap()
        .content
        .to_vec();
        vec![
            (ONE_CHUNK_NOTE, seal_note(&short_note)),
            (TWO_CHUNK_NOTE, seal_note(&long_note)),
            (SEALED_MANIFEST, sealed_manifest),
            (VAULT_FILE, seed_vault(&key)),
            (MANIFEST_CONTENT, manifest_content),
            (PLAIN_STREAM, seed_plain_stream(&short_note)),
        ]
    }

    /// Run by hand after a format change: `cargo nextest run --run-ignored only
    /// writes_missing_fuzz_seed_inputs`. Seeds already there are kept, as sealing again gives new
    /// nonces and so new bytes.
    #[test]
    #[ignore = "writes the fuzz seed inputs into the source tree"]
    fn writes_missing_fuzz_seed_inputs() {
        let folder = fuzz_seed_folder();
        fs::create_dir_all(&folder).unwrap();

        for (name, bytes) in fuzz_seed_inputs() {
            let path = folder.join(name);
            if !path.exists() {
                fs::write(path, bytes).unwrap();
            }
        }
    }
}
