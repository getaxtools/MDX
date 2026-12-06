use super::*;
use crate::secrets::InMemoryDeviceSecrets;

const PASSWORD: &str = "correct horse battery";
const QUICK: KdfParameters = KdfParameters::FLOOR;

fn set_up_section() -> (tempfile::TempDir, ProtectedNotes, SectionPlace) {
    let notes_folder = tempfile::tempdir().unwrap();
    let place = section_place_of(notes_folder.path());
    let records = notes_folder.path().join("records.json");
    let notes = ProtectedNotes::new(Box::new(InMemoryDeviceSecrets::default()), records);
    notes.set_up(&place, PASSWORD, QUICK).unwrap();
    (notes_folder, notes, place)
}

#[test]
fn an_unlock_answers_with_a_generation_newer_than_the_lock_before_it() {
    let (_folder, notes, place) = set_up_section();
    let first = notes.status(&place).generation;
    let locked = notes.lock(&place.lock_target()).unwrap();

    let unlocked = notes.unlock(&place, PASSWORD, false).unwrap().generation;

    assert!(first < locked, "{first} {locked}");
    assert!(locked < unlocked, "{locked} {unlocked}");
}

#[test]
fn the_status_carries_the_generation_of_the_last_lock_or_unlock() {
    let (_folder, notes, place) = set_up_section();
    let locked = notes.lock(&place.lock_target()).unwrap();
    assert_eq!(notes.status(&place).generation, locked);

    let unlocked = notes.unlock(&place, PASSWORD, false).unwrap().generation;

    assert_eq!(notes.status(&place).generation, unlocked);
}

#[test]
fn locking_every_section_names_a_generation_newer_than_the_unlock() {
    let (_folder, notes, place) = set_up_section();
    let unlocked = notes.status(&place).generation;

    let locked = notes.lock_all();

    assert_eq!(
        locked.location_keys,
        std::slice::from_ref(&place.location_key)
    );
    assert!(unlocked < locked.generation);
    assert_eq!(notes.status(&place).generation, locked.generation);
}

#[test]
fn the_generation_never_goes_back_over_locks_and_unlocks() {
    let (_folder, notes, place) = set_up_section();
    let mut seen = vec![notes.status(&place).generation];

    for _ in 0..3 {
        seen.push(notes.lock(&place.lock_target()).unwrap());
        seen.push(notes.unlock(&place, PASSWORD, false).unwrap().generation);
        seen.push(notes.lock_all().generation);
        seen.push(notes.unlock(&place, PASSWORD, false).unwrap().generation);
    }

    assert!(seen.windows(2).all(|pair| pair[0] < pair[1]), "{seen:?}");
}

#[test]
fn locking_a_section_that_is_locked_already_changes_nothing() {
    let (_folder, notes, place) = set_up_section();
    notes.lock(&place.lock_target());
    let before = notes.status(&place).generation;

    assert_eq!(notes.lock(&place.lock_target()), None);

    assert_eq!(notes.status(&place).generation, before);
}

#[test]
fn a_failed_unlock_does_not_change_the_generation() {
    let (_folder, notes, place) = set_up_section();
    notes.lock(&place.lock_target());
    let before = notes.status(&place).generation;

    assert!(notes.unlock(&place, "wrong password here", false).is_err());

    assert_eq!(notes.status(&place).generation, before);
}

#[test]
fn the_status_and_the_unlock_answer_name_the_generation_on_the_wire() {
    let (_folder, notes, place) = set_up_section();
    notes.lock(&place.lock_target());
    let answer = notes.unlock(&place, PASSWORD, false).unwrap();

    let status = serde_json::to_value(notes.status(&place)).unwrap();
    let unlock = serde_json::to_value(answer).unwrap();

    assert_eq!(status["generation"], answer.generation);
    assert_eq!(unlock["generation"], answer.generation);
}

#[test]
fn an_unlock_refused_as_locked_does_not_change_the_generation() {
    let (_folder, notes, place) = set_up_section();
    notes.lock_all();
    let unlock_start = notes.unlock_start();
    let section = UnlockedSection::unlock_with_password(&place.folder, PASSWORD).unwrap();
    notes.lock_all();
    let before = notes.status(&place).generation;

    let refused = notes.keep_unlocked(&place, section, &unlock_start);

    assert!(matches!(refused, Err(ProtectedCommandError::Locked)));
    assert_eq!(notes.status(&place).generation, before);
}
