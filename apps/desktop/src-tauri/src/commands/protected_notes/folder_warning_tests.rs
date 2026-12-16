use super::*;
use crate::secrets::InMemoryDeviceSecrets;

const PASSWORD: &str = "correct horse battery";
const QUICK: KdfParameters = KdfParameters::FLOOR;

struct WarnedSection {
    folder: tempfile::TempDir,
    notes: ProtectedNotes,
    place: SectionPlace,
    note_id: String,
}

fn edit(note_id: &str, text: &str) -> ProtectedNoteEdit {
    ProtectedNoteEdit {
        note_id: note_id.to_owned(),
        text: text.to_owned(),
        encoding: "utf-8".to_owned(),
        has_byte_order_mark: false,
    }
}

fn new_note(title: &str) -> NewProtectedNote {
    NewProtectedNote {
        title: title.to_owned(),
        folder: String::new(),
    }
}

/// A section unlocked over an older copy of its manifest, so its folder warning waits for the user.
fn section_with_a_folder_warning() -> WarnedSection {
    let folder = tempfile::tempdir().unwrap();
    let place = section_place_of(folder.path());
    let notes = ProtectedNotes::new(
        Box::new(InMemoryDeviceSecrets::default()),
        folder.path().join("records.json"),
    );
    notes.set_up(&place, PASSWORD, QUICK).unwrap();
    let note_id = notes.create(&place, &new_note("Bank details"), 1).unwrap();
    let manifest = folder
        .path()
        .join(NOTES_APP_FOLDER)
        .join(SECTION_FOLDER_NAME)
        .join("manifest.mdxp");
    let older_manifest = fs::read(&manifest).unwrap();
    notes.save(&place, &edit(&note_id, "PIN 4821"), 2).unwrap();
    notes.lock(&place.lock_target());
    fs::write(&manifest, older_manifest).unwrap();
    let answer = notes.unlock(&place, PASSWORD, false).unwrap();
    assert_eq!(answer.folder_warning, Some(FolderWarning::OlderNotes));
    WarnedSection {
        folder,
        notes,
        place,
        note_id,
    }
}

#[test]
fn the_status_carries_the_folder_warning_that_waits() {
    let warned = section_with_a_folder_warning();

    let status = warned.notes.status(&warned.place);

    assert_eq!(status.folder_warning, Some(FolderWarning::OlderNotes));
    assert_eq!(
        serde_json::to_value(status).unwrap()["folderWarning"],
        "olderNotes"
    );
}

#[test]
fn a_second_window_reads_the_same_folder_warning() {
    let warned = section_with_a_folder_warning();
    let second_window = section_place_of(warned.folder.path());

    let status = warned.notes.status(&second_window);

    assert!(status.is_unlocked);
    assert_eq!(status.folder_warning, Some(FolderWarning::OlderNotes));
    assert_eq!(
        warned.notes.list(&second_window).map(|_| ()),
        Err(ProtectedCommandError::FolderWarningPending)
    );
}

#[test]
fn the_notes_are_not_listed_while_a_folder_warning_waits() {
    let warned = section_with_a_folder_warning();

    let listed = warned.notes.list(&warned.place);

    assert_eq!(
        listed.map(|_| ()),
        Err(ProtectedCommandError::FolderWarningPending)
    );
}

#[test]
fn a_note_does_not_open_while_a_folder_warning_waits() {
    let warned = section_with_a_folder_warning();

    let opened = warned.notes.open(&warned.place, &warned.note_id);

    assert_eq!(
        opened.map(|_| ()),
        Err(ProtectedCommandError::FolderWarningPending)
    );
}

#[test]
fn no_note_is_created_while_a_folder_warning_waits() {
    let warned = section_with_a_folder_warning();

    let created = warned.notes.create(&warned.place, &new_note("Passport"), 3);

    assert_eq!(created, Err(ProtectedCommandError::FolderWarningPending));
    warned.notes.accept_folder(&warned.place).unwrap();
    assert_eq!(warned.notes.list(&warned.place).unwrap().len(), 1);
}

#[test]
fn no_note_is_saved_while_a_folder_warning_waits() {
    let warned = section_with_a_folder_warning();

    let saved = warned
        .notes
        .save(&warned.place, &edit(&warned.note_id, "PIN 9999"), 3);

    assert_eq!(saved, Err(ProtectedCommandError::FolderWarningPending));
    warned.notes.accept_folder(&warned.place).unwrap();
    let opened = warned.notes.open(&warned.place, &warned.note_id).unwrap();
    assert_eq!(opened.text, "PIN 4821");
}

#[test]
fn work_on_a_section_whose_folder_warning_waits_never_runs() {
    let warned = section_with_a_folder_warning();
    let mut has_run = false;

    let refused = warned.notes.with_accepted_section(&warned.place, |_| {
        has_run = true;
        Ok(())
    });

    assert_eq!(refused, Err(ProtectedCommandError::FolderWarningPending));
    assert!(!has_run);
}

#[test]
fn nothing_is_copied_while_a_folder_warning_waits() {
    let warned = section_with_a_folder_warning();

    let refused = warned.notes.may_copy_from(&warned.place.location_key);

    assert_eq!(refused, Err(ProtectedCommandError::FolderWarningPending));
    warned.notes.accept_folder(&warned.place).unwrap();
    assert_eq!(
        warned.notes.may_copy_from(&warned.place.location_key),
        Ok(())
    );
}

#[test]
fn accepting_the_folder_drops_its_warning_and_the_notes_list_again() {
    let warned = section_with_a_folder_warning();

    warned.notes.accept_folder(&warned.place).unwrap();

    let status = warned.notes.status(&warned.place);
    assert_eq!(status.folder_warning, None);
    assert!(
        serde_json::to_value(status)
            .unwrap()
            .get("folderWarning")
            .is_none()
    );
    assert_eq!(warned.notes.list(&warned.place).unwrap().len(), 1);
}

#[test]
fn locking_the_section_drops_its_folder_warning() {
    let warned = section_with_a_folder_warning();

    warned.notes.lock(&warned.place.lock_target());

    let status = warned.notes.status(&warned.place);
    assert!(!status.is_unlocked);
    assert_eq!(status.folder_warning, None);
}

#[test]
fn locking_every_section_drops_their_folder_warnings() {
    let warned = section_with_a_folder_warning();

    warned.notes.lock_all();

    assert_eq!(warned.notes.status(&warned.place).folder_warning, None);
}

#[test]
fn the_warning_waits_again_after_a_lock_until_the_folder_is_accepted() {
    let warned = section_with_a_folder_warning();
    warned.notes.lock(&warned.place.lock_target());

    warned.notes.unlock(&warned.place, PASSWORD, false).unwrap();

    assert_eq!(
        warned.notes.status(&warned.place).folder_warning,
        Some(FolderWarning::OlderNotes)
    );
    assert_eq!(
        warned.notes.list(&warned.place).map(|_| ()),
        Err(ProtectedCommandError::FolderWarningPending)
    );
}

#[test]
fn the_refusal_for_a_waiting_folder_warning_is_only_a_code() {
    let json = serde_json::to_string(&ProtectedCommandError::FolderWarningPending).unwrap();

    assert_eq!(json, r#"{"code":"folderWarningPending"}"#);
}
