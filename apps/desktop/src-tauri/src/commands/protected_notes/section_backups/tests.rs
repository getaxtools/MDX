use std::fs;
use std::path::Path;

use zeroize::Zeroizing;

use super::*;
use crate::commands::protected_notes::leak_scan::{
    assert_no_file_name_or_content_has, files_under,
};
use crate::commands::protected_notes::{RecoveryUnlock, section_place_of};
use crate::protected_notes::KdfParameters;
use crate::secrets::InMemoryDeviceSecrets;

const PASSWORD: &str = "correct horse battery";
const NEW_PASSWORD: &str = "staple purple lantern";

fn notes_at(records: &Path) -> ProtectedNotes {
    ProtectedNotes::new(
        Box::new(InMemoryDeviceSecrets::default()),
        records.join("records.json"),
    )
}

fn notes_location(root: &Path, name: &str) -> SectionPlace {
    let folder = root.join(name);
    fs::create_dir_all(&folder).unwrap();
    section_place_of(&dunce::canonicalize(folder).unwrap())
}

fn saved_notes(
    notes: &ProtectedNotes,
    place: &SectionPlace,
    titles_folders_and_texts: &[(&str, &str, &str)],
) -> Vec<String> {
    titles_folders_and_texts
        .iter()
        .map(|(title, folder, text)| {
            notes
                .with_section(place, |section| {
                    let note_id = section.create(title, folder, 1)?;
                    section.save(&note_id, text.as_bytes(), 2)?;
                    Ok(note_id)
                })
                .unwrap()
        })
        .collect()
}

fn sorted_titles_and_folders(
    notes: &ProtectedNotes,
    place: &SectionPlace,
) -> Vec<(String, String)> {
    let mut listed: Vec<(String, String)> = notes
        .list(place)
        .unwrap()
        .into_iter()
        .map(|note| (note.title, note.folder))
        .collect();
    listed.sort();
    listed
}

#[test]
fn restore_from_backup_on_a_new_notes_location_unlocks_and_every_note_opens() {
    let root = tempfile::tempdir().unwrap();
    let backups = root.path().join("Backups");
    fs::create_dir(&backups).unwrap();
    let notes = notes_at(root.path());
    let first = notes_location(root.path(), "First");
    notes
        .set_up(&first, PASSWORD, KdfParameters::FLOOR)
        .unwrap();
    let written = [
        ("Bank details", "", "PIN 4821"),
        ("Passport", "Travel", "Number X1234567"),
    ];
    let note_ids = saved_notes(&notes, &first, &written);

    let backup = notes.back_up(&first, || Some(backups.clone())).unwrap();
    let second = notes_location(root.path(), "Second");
    let restored = notes.restore(&second, || backup.as_deref().map(PathBuf::from));
    assert!(notes.lock(&first.lock_target()).is_some());
    fs::remove_dir_all(root.path().join("First")).unwrap();
    fs::remove_dir_all(&backups).unwrap();
    notes.unlock(&second, PASSWORD, false).unwrap();

    assert!(backup.unwrap().ends_with("MDX protected notes backup"));
    assert_eq!(restored, Ok(true));
    assert_eq!(
        sorted_titles_and_folders(&notes, &second),
        written.map(|(title, folder, _)| (title.to_owned(), folder.to_owned()))
    );
    for (note_id, (_, _, text)) in note_ids.iter().zip(written) {
        assert_eq!(notes.open(&second, note_id).unwrap().text, text);
    }
}

/// Each file under `folder`, by its path inside it, with its bytes.
fn files_and_bytes(folder: &Path) -> Vec<(PathBuf, Vec<u8>)> {
    let mut files: Vec<(PathBuf, Vec<u8>)> = files_under(folder)
        .into_iter()
        .map(|file| {
            let bytes = fs::read(&file).unwrap();
            (file.strip_prefix(folder).unwrap().to_path_buf(), bytes)
        })
        .collect();
    files.sort();
    files
}

#[test]
fn a_backup_holds_only_the_encrypted_section_files_and_no_title_text_or_folder() {
    let root = tempfile::tempdir().unwrap();
    let backups = root.path().join("Backups");
    fs::create_dir(&backups).unwrap();
    let notes = notes_at(root.path());
    let place = notes_location(root.path(), "Notes");
    notes
        .set_up(&place, PASSWORD, KdfParameters::FLOOR)
        .unwrap();
    let note_ids = saved_notes(
        &notes,
        &place,
        &[("Bank details", "Money matters", "PIN 4821")],
    );
    let section = place.folder.as_ref().to_path_buf();
    let encrypted_files = files_and_bytes(&section);
    fs::write(section.join("notes").join("Bank details.md"), "PIN 4821").unwrap();
    fs::write(section.join("Money matters.txt"), "PIN 4821").unwrap();

    let backup = PathBuf::from(
        notes
            .back_up(&place, || Some(backups.clone()))
            .unwrap()
            .unwrap(),
    );

    let copied = files_and_bytes(&backup);
    let note_file = Path::new("notes").join(format!("{}.mdxp", note_ids[0]));
    assert!(
        copied.iter().any(|(path, _)| *path == note_file),
        "{copied:?}"
    );
    assert_eq!(copied, encrypted_files);
    assert_no_file_name_or_content_has(&backups, &["Bank details", "Money matters", "PIN 4821"]);
}

#[test]
fn a_restored_backup_unlocks_with_the_recovery_key_and_then_with_the_new_password_only() {
    let root = tempfile::tempdir().unwrap();
    let backups = root.path().join("Backups");
    fs::create_dir(&backups).unwrap();
    let notes = notes_at(root.path());
    let first = notes_location(root.path(), "First");
    let set_up = notes
        .set_up(&first, PASSWORD, KdfParameters::FLOOR)
        .unwrap();
    let written = [
        ("Bank details", "", "PIN 4821"),
        ("Passport", "Travel", "Number X1234567"),
    ];
    let note_ids = saved_notes(&notes, &first, &written);
    let backup = notes.back_up(&first, || Some(backups.clone())).unwrap();
    assert!(notes.lock(&first.lock_target()).is_some());
    let second = notes_location(root.path(), "Second");
    notes
        .restore(&second, || backup.as_deref().map(PathBuf::from))
        .unwrap();
    let recovery = RecoveryUnlock {
        recovery_key: set_up.recovery_key,
        new_password: Zeroizing::new(NEW_PASSWORD.to_owned()),
    };

    notes
        .unlock_with_recovery(&second, &recovery, KdfParameters::FLOOR)
        .unwrap();

    for (note_id, (_, _, text)) in note_ids.iter().zip(written) {
        assert_eq!(notes.open(&second, note_id).unwrap().text, text);
    }
    assert!(notes.lock(&second.lock_target()).is_some());
    assert_eq!(
        notes.unlock(&second, PASSWORD, false).map(|_| ()),
        Err(ProtectedCommandError::WrongPassword)
    );
    assert!(notes.unlock(&second, NEW_PASSWORD, false).is_ok());
}

#[test]
fn cancelled_dialogs_change_nothing_and_a_backup_never_goes_inside_the_section() {
    let root = tempfile::tempdir().unwrap();
    let notes = notes_at(root.path());
    let first = notes_location(root.path(), "First");
    let empty = notes_location(root.path(), "Empty");

    assert_eq!(
        notes.back_up(&first, || None),
        Err(ProtectedCommandError::NotSetUp)
    );
    notes
        .set_up(&first, PASSWORD, KdfParameters::FLOOR)
        .unwrap();
    let inside = first.folder.as_ref().join("notes");

    assert_eq!(notes.back_up(&first, || None), Ok(None));
    assert_eq!(
        notes.back_up(&first, || Some(inside)),
        Err(ProtectedCommandError::AccessDenied)
    );
    assert_eq!(notes.restore(&empty, || None), Ok(false));
    assert_eq!(
        notes.restore(&first, || Some(root.path().to_path_buf())),
        Err(ProtectedCommandError::AlreadySetUp)
    );
    assert!(!empty.folder.is_set_up());
}

#[test]
fn locking_never_waits_for_a_backup_in_progress() {
    let root = tempfile::tempdir().unwrap();
    let notes = notes_at(root.path());
    let first = notes_location(root.path(), "First");
    notes
        .set_up(&first, PASSWORD, KdfParameters::FLOOR)
        .unwrap();
    let copying = notes.copying_files();

    let locked = notes.lock_all();

    assert_eq!(locked.location_keys.len(), 1);
    assert!(!notes.status(&first).is_unlocked);
    drop(copying);
}

#[test]
fn a_save_waits_for_the_backup_and_lands_after_it() {
    let root = tempfile::tempdir().unwrap();
    let backups = root.path().join("Backups");
    fs::create_dir(&backups).unwrap();
    let notes = std::sync::Arc::new(notes_at(root.path()));
    let first = notes_location(root.path(), "First");
    notes
        .set_up(&first, PASSWORD, KdfParameters::FLOOR)
        .unwrap();
    let copying = notes.copying_files();
    let saving = {
        let notes = std::sync::Arc::clone(&notes);
        let first = section_place_of(&first.notes_folder);
        std::thread::spawn(move || {
            notes.with_section(&first, |section| Ok(section.create("Later", "", 2)?))
        })
    };

    std::thread::sleep(std::time::Duration::from_millis(100));
    assert!(!saving.is_finished());
    drop(copying);

    assert!(saving.join().unwrap().is_ok());
}
