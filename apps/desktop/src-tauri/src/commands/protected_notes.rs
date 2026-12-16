use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, RwLock, RwLockReadGuard, RwLockWriteGuard};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use zeroize::Zeroizing;

use crate::app_windows::OpenWindows;
use crate::commands::documents::run_blocking;
use crate::commands::notes::allowed_root;
use crate::commands::notes_location::now_ms;
use crate::commands::protected_lock_requests::{
    SAVE_BEFORE_LOCK_TIMEOUT, save_everywhere_before_lock,
};
use crate::documents::{
    DocumentAccessList, DocumentError, DocumentLocation, LineEnding, canonical_key_of,
    decode_document_bytes, detect_line_ending, encode_document_text, encoding_for_label,
    is_markdown_path, locate_document, write_bytes_atomically,
};
use crate::notes::{NotesRoot, create_note};
use crate::notes_index::NotesIndexes;
use crate::notes_location::{NOTES_APP_FOLDER, read_marker};
use crate::protected_clipboard::clear_clipboard_after_lock;
use crate::protected_idle_lock::{
    ProtectedIdleLock, idle_lock_time_from_minutes, use_idle_lock_time, watch_for_idle,
};
use crate::protected_notes::{
    FileKind, FolderWarning, KEY_BYTES, KdfParameters, NoteMovedIn, NoteState, ProtectedError,
    Reencryption, ReencryptionFinish, SectionFolder, SectionRecords, SlotKind, UnlockedSection,
    calibrate, derive_password_key, has_this_pc_device_slot, has_unfinished_reencryption,
    recovery_key_from_text, recovery_key_text, stored_device_key, unlock_on_this_pc,
};
use crate::secrets::DeviceSecretStore;
use crate::storage::WorkspaceDatabase;
use plain_deletion::{PlainDeletion, delete_if_unchanged};

/// The protected section's folder inside the notes location's app folder, which plain-note features
/// never list, index or watch.
const SECTION_FOLDER_NAME: &str = "protected";
const NOTES_KIND_ID: &str = "notes";
const MIN_PASSWORD_CHARACTERS: usize = 10;
const MAX_PASSWORD_BYTES: usize = 1_024;
const MAX_RECOVERY_KEY_BYTES: usize = 256;
const NOTE_ID_HEX_CHARACTERS: usize = 32;
const MAX_TITLE_CHARACTERS: usize = 255;
const MAX_FOLDER_BYTES: usize = 4_096;
const MAX_NOTE_TEXT_BYTES: usize = 64 * 1_024 * 1_024;
/// Set-up and a new password stay within this time on this PC.
const UNLOCK_BUDGET: Duration = Duration::from_millis(1_500);
/// Files a re-encryption seals again per call, so other commands wait at most a moment for the section.
const REENCRYPTION_BATCH: usize = 16;

/// The unlocked sections, by their notes location, and the store that remembers them on this PC.
/// Locking a section drops it, which wipes its keys.
pub struct ProtectedNotes {
    sections: Mutex<HashMap<String, UnlockedSection>>,
    secrets: Box<dyn DeviceSecretStore>,
    /// What this PC last saw of each section, to tell when an older copy of a folder came back.
    records: SectionRecords,
    /// Sections unlocked with a folder warning the user has not accepted yet, and the warning; their
    /// records wait, and their notes stay closed. Taken after the sections, before the pending passwords.
    awaiting_acceptance: Mutex<HashMap<String, FolderWarning>>,
    /// The new password given with a recovery key while a folder warning waited, written once the
    /// folder is accepted and dropped when the section locks.
    pending_recovery_passwords: Mutex<HashMap<String, (Zeroizing<String>, KdfParameters)>>,
    /// Held shared by everything that writes a section's files and exclusively by a backup or a
    /// restore, so a copy never sees half a save. Apart from the sections, so locking never waits
    /// for a copy.
    copies: RwLock<()>,
    /// Counted under the sections, so an unlock that began before every section locked keeps
    /// nothing.
    times_every_section_locked: AtomicU64,
    /// Goes up with every lock and unlock, counted under the sections, so a window can tell which of
    /// two answers about a section is the newer one.
    generation: AtomicU64,
}

/// When an unlock began, against the times every section has locked.
struct UnlockStart(u64);

impl ProtectedNotes {
    pub fn new(secrets: Box<dyn DeviceSecretStore>, records_file: PathBuf) -> Self {
        Self {
            sections: Mutex::new(HashMap::new()),
            secrets,
            records: SectionRecords::new(records_file),
            awaiting_acceptance: Mutex::new(HashMap::new()),
            pending_recovery_passwords: Mutex::new(HashMap::new()),
            copies: RwLock::new(()),
            times_every_section_locked: AtomicU64::new(0),
            generation: AtomicU64::new(0),
        }
    }

    fn unlock_start(&self) -> UnlockStart {
        UnlockStart(self.times_every_section_locked.load(Ordering::SeqCst))
    }

    /// Taken before the sections, and never twice on one thread.
    fn writing_files(&self) -> RwLockReadGuard<'_, ()> {
        self.copies.read().unwrap_or_else(PoisonError::into_inner)
    }

    fn copying_files(&self) -> RwLockWriteGuard<'_, ()> {
        self.copies.write().unwrap_or_else(PoisonError::into_inner)
    }

    fn pending_recovery_passwords(
        &self,
    ) -> MutexGuard<'_, HashMap<String, (Zeroizing<String>, KdfParameters)>> {
        self.pending_recovery_passwords
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    fn awaiting(&self) -> MutexGuard<'_, HashMap<String, FolderWarning>> {
        self.awaiting_acceptance
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// Keeps an unlocked section, and says when its folder is older than this PC last saw. A
    /// password change that stopped halfway is finished only when no warning waits and the section
    /// was unlocked with the newest password. Refused as locked when every section locked after
    /// the unlock began.
    fn keep_unlocked(
        &self,
        place: &SectionPlace,
        section: UnlockedSection,
        start: &UnlockStart,
    ) -> Answer<UnlockAnswer> {
        let seen = section.record()?;
        let (folder_warning, generation) = {
            let mut sections = self.sections();
            if self.has_every_section_locked_since(start) {
                return Err(ProtectedCommandError::Locked);
            }
            let folder_warning = self.records.warning_for(&section.vault_id(), &seen);
            match folder_warning {
                Some(warning) => {
                    self.awaiting().insert(place.location_key.clone(), warning);
                }
                None => self.records.remember(&section.vault_id(), &seen),
            }
            sections.insert(place.location_key.clone(), section);
            (folder_warning, self.next_generation())
        };
        if folder_warning.is_none() {
            self.finish_stopped_password_change(place)?;
        }
        self.note_this_pc_device_slot(place)?;
        Ok(UnlockAnswer {
            folder_warning,
            generation,
        })
    }

    /// Taken while holding the sections, so the order of generations is the order of the changes.
    fn next_generation(&self) -> u64 {
        self.generation.fetch_add(1, Ordering::SeqCst) + 1
    }

    fn current_generation(&self) -> u64 {
        self.generation.load(Ordering::SeqCst)
    }

    /// Read while holding the sections, so no lock of every section can run before what follows.
    fn has_every_section_locked_since(&self, start: &UnlockStart) -> bool {
        self.times_every_section_locked.load(Ordering::SeqCst) != start.0
    }

    /// The new password from an unlock with the recovery key waits for the user to accept the
    /// folder, unless every section locked since the unlock began.
    fn keep_password_until_folder_accepted(
        &self,
        place: &SectionPlace,
        new_password: (Zeroizing<String>, KdfParameters),
        start: &UnlockStart,
    ) -> Answer<()> {
        let _sections = self.sections();
        if self.has_every_section_locked_since(start) {
            return Err(ProtectedCommandError::Locked);
        }
        self.pending_recovery_passwords()
            .insert(place.location_key.clone(), new_password);
        Ok(())
    }

    /// Notes which device slot this PC remembers the section with, after anything that may have
    /// added, removed or remade it, so the status can tell without reading the secret.
    fn note_this_pc_device_slot(&self, place: &SectionPlace) -> Answer<()> {
        self.with_section(place, |section| {
            let vault_id = section.vault_id();
            let slot_id = self
                .this_pc_key(&vault_id)
                .and_then(|key| section.device_slot_id_for(&key));
            self.records
                .note_this_pc_device_slot(&vault_id, slot_id.as_ref());
            Ok(())
        })
    }

    /// This PC's remembered device key for a vault, when it has one; none when the store cannot be
    /// read, so its device slot is then removed too and has to be remembered again.
    fn this_pc_key(&self, vault_id: &[u8; 16]) -> Option<Zeroizing<[u8; KEY_BYTES]>> {
        stored_device_key(self.secrets.as_ref(), vault_id)
    }

    fn finish_stopped_password_change(&self, place: &SectionPlace) -> Answer<()> {
        self.with_section(place, |section| {
            if section.password_slot_count() > 1 && section.was_opened_with_newest_password() {
                let this_pc_key = self.this_pc_key(&section.vault_id());
                section.finish_password_change(this_pc_key.as_deref())?;
            }
            Ok(())
        })
    }

    /// The user accepts the folder as it is: what this PC saw of it is updated.
    /// Refused unless a folder warning waits for this location, so nothing else can update the record.
    /// A new password from a recovery unlock is added under the same hold, so no lock or unlock can
    /// come between the acceptance and the password; when it cannot be added, both keep waiting.
    fn accept_folder(&self, place: &SectionPlace) -> Answer<()> {
        let has_new_password = self.with_section(place, |section| {
            if !self.awaiting().contains_key(&place.location_key) {
                return Err(ProtectedCommandError::InvalidRequest);
            }
            let pending = self
                .pending_recovery_passwords()
                .get(&place.location_key)
                .cloned();
            if let Some((new_password, parameters)) = &pending {
                section.add_password_slot(new_password, *parameters)?;
            }
            self.awaiting().remove(&place.location_key);
            self.pending_recovery_passwords()
                .remove(&place.location_key);
            Ok(pending.is_some())
        })?;
        if has_new_password {
            self.finish_password_change(place)?;
            self.note_this_pc_device_slot(place)?;
        }
        Ok(())
    }

    fn sections(&self) -> MutexGuard<'_, HashMap<String, UnlockedSection>> {
        self.sections.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Text may be copied from the section's notes only while they could be opened.
    pub fn may_copy_from(&self, location_key: &str) -> Answer<()> {
        let sections = self.sections();
        if !sections.contains_key(location_key) {
            return Err(ProtectedCommandError::Locked);
        }
        if self.awaiting().contains_key(location_key) {
            return Err(ProtectedCommandError::FolderWarningPending);
        }
        Ok(())
    }

    /// The notes locations whose sections are unlocked now.
    pub fn unlocked_location_keys(&self) -> Vec<String> {
        self.sections().keys().cloned().collect()
    }

    /// Locks every section, as on sleep, session lock or quit; returns the locations that were open.
    pub fn lock_all(&self) -> LockedSections {
        let mut sections = self.sections();
        self.times_every_section_locked
            .fetch_add(1, Ordering::SeqCst);
        self.awaiting().clear();
        self.pending_recovery_passwords().clear();
        let location_keys = sections.drain().map(|(location, _)| location).collect();
        LockedSections {
            location_keys,
            generation: self.next_generation(),
        }
    }
}

/// Sent to every window when sections lock, so each closes their notes; it names the notes
/// locations by their canonical keys and the generation of the lock, and holds nothing of the notes.
pub const PROTECTED_NOTES_LOCKED_EVENT: &str = "protected-notes-locked";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockedSections {
    location_keys: Vec<String>,
    generation: u64,
}

/// Sends an event to one window by its label.
pub trait WindowEmitter {
    fn emit_to_window(&self, label: &str, locked: &LockedSections);
}

impl WindowEmitter for AppHandle {
    fn emit_to_window(&self, label: &str, locked: &LockedSections) {
        let _ = self.emit_to(label, PROTECTED_NOTES_LOCKED_EVENT, locked.clone());
    }
}

/// Tells every open window which sections locked; nothing is sent when none did.
pub fn broadcast_locked(
    emitter: &impl WindowEmitter,
    window_labels: &[String],
    locked: &LockedSections,
) {
    if locked.location_keys.is_empty() {
        return;
    }
    for label in window_labels {
        emitter.emit_to_window(label, locked);
    }
}

fn broadcast_from(app: &AppHandle, locked: &LockedSections) {
    clear_clipboard_after_lock(app, &locked.location_keys);
    let labels = app.state::<Arc<OpenWindows>>().labels();
    broadcast_locked(app, &labels, locked);
}

/// Locks every section once every window has saved what it could of their notes; edits a window
/// could not save are lost and that window says so.
pub async fn lock_every_section(app: &AppHandle, save_timeout: Duration) {
    let notes = Arc::clone(&app.state::<Arc<ProtectedNotes>>());
    // Whether the windows saved in time changes nothing here: the locking must happen either way,
    // or a window that never answers would keep the keys in memory. Hence the ignored answer.
    save_everywhere_before_lock(app, notes.unlocked_location_keys(), save_timeout).await;
    broadcast_from(app, &notes.lock_all());
}

/// Locks every section as the app quits, so their keys are wiped before the process ends. It saves
/// nothing: a normal quit has closed every window, and a Windows shutdown never arrives here - it
/// saves and locks while answering Windows, then the process ends without a quit.
pub fn lock_every_section_on_quit(app: &AppHandle) {
    if let Some(notes) = app.try_state::<Arc<ProtectedNotes>>() {
        clear_clipboard_after_lock(app, &notes.lock_all().location_keys);
    }
}

/// Why a protected section command failed, as a code only: never a key, a title or any note text.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(tag = "code", rename_all = "camelCase")]
pub enum ProtectedCommandError {
    #[error("wrong password or key")]
    WrongPassword,
    #[error("the key derivation could not run")]
    UnlockFailed,
    #[error("not enough memory")]
    NotEnoughMemory,
    #[error("damaged or changed outside MDX")]
    Tampered,
    #[error("vault file missing")]
    VaultMissing,
    #[error("locked")]
    Locked,
    #[error("not set up")]
    NotSetUp,
    #[error("set up already")]
    AlreadySetUp,
    #[error("not remembered on this PC")]
    NotRemembered,
    #[error("password too short")]
    PasswordTooShort,
    #[error("written by a newer version")]
    UnsupportedVersion,
    #[error("too large")]
    TooLarge,
    #[error("unavailable")]
    Unavailable,
    #[error("not found")]
    NotFound,
    #[error("invalid request")]
    InvalidRequest,
    #[error("access denied")]
    AccessDenied,
    #[error("a re-encryption is not finished")]
    ReencryptionPending,
    #[error("a re-encryption holds files back that would be dropped")]
    ReencryptionUnverifiable,
    #[error("the plain note changed while it was moved")]
    PlainNoteChanged,
    #[error("the plain note changed while it was moved, and its protected copy stayed")]
    PlainNoteChangedCopyKept,
    #[error("the note is open in another window")]
    NoteOpenElsewhere,
    #[error("the protected note changed while it was moved out")]
    ProtectedNoteChanged,
    #[error("the protected note changed while it was moved out, and the plain copy stayed")]
    ProtectedNoteChangedCopyKept,
    #[error("a folder warning waits for the user")]
    FolderWarningPending,
}

impl From<ProtectedError> for ProtectedCommandError {
    fn from(error: ProtectedError) -> Self {
        match error {
            ProtectedError::WrongKey => Self::WrongPassword,
            ProtectedError::KeyDerivationFailed => Self::UnlockFailed,
            ProtectedError::NotEnoughMemory => Self::NotEnoughMemory,
            ProtectedError::Tampered => Self::Tampered,
            ProtectedError::UnsupportedVersion => Self::UnsupportedVersion,
            ProtectedError::TooLarge
            | ProtectedError::ExcessiveKeyDerivation
            | ProtectedError::WeakKeyDerivation => Self::TooLarge,
            ProtectedError::NotSetUp => Self::NotSetUp,
            ProtectedError::AlreadySetUp => Self::AlreadySetUp,
            ProtectedError::VaultFileMissing => Self::VaultMissing,
            ProtectedError::NoteNotFound => Self::NotFound,
            ProtectedError::NotRemembered => Self::NotRemembered,
            ProtectedError::ReencryptionPending => Self::ReencryptionPending,
            ProtectedError::ReencryptionUnverifiable => Self::ReencryptionUnverifiable,
            ProtectedError::RandomUnavailable
            | ProtectedError::SecretStoreUnavailable
            | ProtectedError::Storage => Self::Unavailable,
        }
    }
}

impl From<DocumentError> for ProtectedCommandError {
    fn from(error: DocumentError) -> Self {
        match error {
            DocumentError::NotFound => Self::NotFound,
            DocumentError::AccessDenied => Self::AccessDenied,
            DocumentError::TooLarge => Self::TooLarge,
            _ => Self::InvalidRequest,
        }
    }
}

pub type Answer<T> = Result<T, ProtectedCommandError>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProtectedStatus {
    is_set_up: bool,
    is_unlocked: bool,
    /// The unlocked section's folder warning the user has not answered, the same for every window;
    /// its notes stay closed until the folder is accepted or the section locks.
    #[serde(skip_serializing_if = "Option::is_none")]
    folder_warning: Option<FolderWarning>,
    /// The vault still has the device slot this PC noted when it was remembered; whether its key is
    /// still stored is known only on unlock.
    can_unlock_on_this_pc: bool,
    /// A re-encryption is not finished; it goes on once the section is unlocked.
    is_reencrypting: bool,
    /// Of the last lock or unlock of any section, read with the section's state, so a window ignores
    /// an answer older than one it has applied.
    generation: u64,
}

/// The current password, the new one, and whether every file is to be sealed again with a new key.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PasswordChange {
    current_password: Zeroizing<String>,
    new_password: Zeroizing<String>,
    reencrypt: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordChangeAnswer {
    /// With a re-encryption, the new recovery key, shown once; the old one no longer opens the
    /// section.
    #[serde(skip_serializing_if = "Option::is_none")]
    recovery_key: Option<Zeroizing<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReencryptionProgress {
    /// Files still to seal again; none once the re-encryption is over.
    remaining: usize,
    /// Files that were damaged already and are left as they were.
    damaged: usize,
    /// Files sealed with the old key that were not recorded when it started or changed since, such
    /// as an older copy; the old key is kept for them until the user finishes the re-encryption.
    held_back: usize,
    /// Which files are notes cannot be told: the manifest that records them is lost or the old
    /// key's slot does not open. Restore `manifest.mdxp` or `vault.json` from history first.
    is_unverifiable: bool,
}

/// The user's word on ending a re-encryption: the number of files left unreadable, as the last step
/// reported, and, when it cannot be checked, that the user was told to restore the section's files
/// from history first and finishes anyway.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FinishReencryption {
    discard_count: Option<usize>,
    acknowledge_unverifiable: bool,
}

/// An unlocked section, and a warning when its folder is older than this PC last saw it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnlockAnswer {
    #[serde(skip_serializing_if = "Option::is_none")]
    folder_warning: Option<FolderWarning>,
    /// Of this unlock, newer than every lock and unlock before it.
    generation: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetUpAnswer {
    /// Shown once, then never again; should the user not have kept it, a new one replaces it.
    recovery_key: Zeroizing<String>,
}

#[derive(Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProtectedNoteSummary {
    note_id: String,
    title: String,
    folder: String,
    kind: FileKind,
    modified_ms: u64,
    state: NoteState,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProtectedNoteText {
    text: String,
    encoding: &'static str,
    has_byte_order_mark: bool,
    has_decoding_errors: bool,
    line_ending: LineEnding,
    revision: u64,
    /// An older copy replaced this note's file, as a sync tool restoring an old version would.
    is_older_copy: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProtectedNoteEdit {
    note_id: String,
    text: String,
    encoding: String,
    has_byte_order_mark: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewProtectedNote {
    title: String,
    folder: String,
}

/// A protected section command's place: the notes location's key and its section folder.
struct SectionPlace {
    location_key: String,
    folder: SectionFolder,
    /// The notes location itself, whose plain notes move in and out.
    notes_folder: PathBuf,
}

/// The section of a granted notes location shown by this window's Notes workspace; any other window
/// or folder is refused.
fn section_place(window: &WebviewWindow, location: &str) -> Answer<SectionPlace> {
    let access = window.state::<Arc<DocumentAccessList>>();
    section_place_where(location, &access, |folder| {
        is_shown_notes_location(window, folder)
    })
}

/// All a lock needs of a section; it opens nothing, so only a lock accepts it.
struct LockTarget {
    location_key: String,
}

impl SectionPlace {
    fn lock_target(&self) -> LockTarget {
        LockTarget {
            location_key: self.location_key.clone(),
        }
    }
}

/// The section a lock may reach: any granted notes location with a notes location marker, shown or
/// not, so a lock asked just before the window switches workspace still happens.
fn lockable_section_place(window: &WebviewWindow, location: &str) -> Answer<LockTarget> {
    let access = window.state::<Arc<DocumentAccessList>>();
    section_place_where(location, &access, |_| true).map(|place| place.lock_target())
}

fn section_place_where(
    location: &str,
    access: &DocumentAccessList,
    is_shown: impl FnOnce(&Path) -> bool,
) -> Answer<SectionPlace> {
    let root = allowed_root(location, access)?;
    if read_marker(root.folder())?.is_none() || !is_shown(root.folder()) {
        return Err(ProtectedCommandError::AccessDenied);
    }
    Ok(section_place_of(root.folder()))
}

/// The canonical key of the section the window's Notes workspace shows, checked as every command checks it.
pub fn location_key_of_shown_section(window: &WebviewWindow, location: &str) -> Answer<String> {
    section_place(window, location).map(|place| place.location_key)
}

fn section_place_of(notes_folder: &Path) -> SectionPlace {
    SectionPlace {
        notes_folder: notes_folder.to_path_buf(),
        location_key: canonical_key_of(&notes_folder.to_string_lossy()),
        folder: SectionFolder::new(
            notes_folder
                .join(NOTES_APP_FOLDER)
                .join(SECTION_FOLDER_NAME),
        ),
    }
}

/// The window reports a Notes workspace whose location is this folder.
fn is_shown_notes_location(window: &WebviewWindow, notes_folder: &Path) -> bool {
    let Some(workspace_id) = window
        .state::<Arc<OpenWindows>>()
        .workspace_of(window.label())
    else {
        return false;
    };
    let Ok(registry) = window.state::<WorkspaceDatabase>().load_registry() else {
        return false;
    };
    let access = window.state::<Arc<DocumentAccessList>>();
    registry
        .iter()
        .find(|record| record.id.as_str() == workspace_id)
        .filter(|record| record.kind_id.as_str() == NOTES_KIND_ID)
        .and_then(|record| notes_folder_of(record.kind_data.as_deref()?))
        .is_some_and(|folder| names_the_notes_folder(&folder, notes_folder, &access))
}

/// The webview writes the registry, so its folder is located only when a grant could cover it; a
/// share or device none covers is never asked on the network.
fn names_the_notes_folder(
    registry_folder: &Path,
    notes_folder: &Path,
    access: &DocumentAccessList,
) -> bool {
    access.check_before_io(registry_folder).is_ok()
        && locate_document(registry_folder).is_ok_and(|folder| folder.path() == notes_folder)
}

fn notes_folder_of(kind_data: &str) -> Option<PathBuf> {
    let data: serde_json::Value = serde_json::from_str(kind_data).ok()?;
    data.get("location")?
        .get("path")?
        .as_str()
        .map(PathBuf::from)
}

fn state_of(window: &WebviewWindow) -> Arc<ProtectedNotes> {
    Arc::clone(&window.state::<Arc<ProtectedNotes>>())
}

/// A password, read straight into memory that is wiped when dropped, refused when too long.
fn password_of(password: Zeroizing<String>) -> Answer<Zeroizing<String>> {
    if password.len() > MAX_PASSWORD_BYTES {
        return Err(ProtectedCommandError::InvalidRequest);
    }
    Ok(password)
}

fn new_password_of(password: Zeroizing<String>) -> Answer<Zeroizing<String>> {
    let password = password_of(password)?;
    if password.chars().count() < MIN_PASSWORD_CHARACTERS {
        return Err(ProtectedCommandError::PasswordTooShort);
    }
    Ok(password)
}

fn validated_note_id(note_id: &str) -> Answer<&str> {
    let is_note_id = note_id.len() == NOTE_ID_HEX_CHARACTERS
        && note_id
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte));
    if is_note_id {
        Ok(note_id)
    } else {
        Err(ProtectedCommandError::InvalidRequest)
    }
}

/// The settings that unlock within the budget on this PC, measured once.
fn calibrated_parameters() -> KdfParameters {
    calibrate(UNLOCK_BUDGET, |parameters| {
        let started = Instant::now();
        let _ = derive_password_key("calibration", &[0; 32], parameters);
        started.elapsed()
    })
}

impl ProtectedNotes {
    fn status(&self, place: &SectionPlace) -> ProtectedStatus {
        let (is_unlocked, folder_warning, generation) = {
            let sections = self.sections();
            (
                sections.contains_key(&place.location_key),
                self.awaiting().get(&place.location_key).copied(),
                self.current_generation(),
            )
        };
        ProtectedStatus {
            is_set_up: place.folder.is_set_up(),
            is_unlocked,
            folder_warning,
            generation,
            can_unlock_on_this_pc: has_this_pc_device_slot(&place.folder, |vault_id| {
                self.records.this_pc_device_slot(vault_id)
            }),
            is_reencrypting: has_unfinished_reencryption(&place.folder),
        }
    }

    fn set_up(
        &self,
        place: &SectionPlace,
        password: &str,
        parameters: KdfParameters,
    ) -> Answer<SetUpAnswer> {
        let start = self.unlock_start();
        let (section, recovery_key) = {
            let _writing = self.writing_files();
            place.folder.set_up(password, parameters)?
        };
        self.keep_set_up_section(place, section, &start)?;
        Ok(SetUpAnswer {
            recovery_key: recovery_key_text(&recovery_key),
        })
    }

    /// A section set up while every section locked stays locked and still gives its recovery key,
    /// since the folder is set up already.
    fn keep_set_up_section(
        &self,
        place: &SectionPlace,
        section: UnlockedSection,
        start: &UnlockStart,
    ) -> Answer<()> {
        match self.keep_unlocked(place, section, start) {
            Ok(_) | Err(ProtectedCommandError::Locked) => Ok(()),
            Err(error) => Err(error),
        }
    }

    fn unlock(
        &self,
        place: &SectionPlace,
        password: &str,
        should_remember: bool,
    ) -> Answer<UnlockAnswer> {
        let start = self.unlock_start();
        let section = {
            let _writing = self.writing_files();
            UnlockedSection::unlock_with_password(&place.folder, password)?
        };
        let answer = self.keep_unlocked(place, section, &start)?;
        if should_remember {
            self.with_section(place, |section| {
                Ok(section.remember_on_this_pc(self.secrets.as_ref())?)
            })?;
            self.note_this_pc_device_slot(place)?;
        }
        Ok(answer)
    }

    fn unlock_with_recovery(
        &self,
        place: &SectionPlace,
        recovery: &RecoveryUnlock,
        parameters: KdfParameters,
    ) -> Answer<UnlockAnswer> {
        let start = self.unlock_start();
        let key = recovery_key_from_text(&recovery.recovery_key)?;
        let section = {
            let _writing = self.writing_files();
            UnlockedSection::unlock_with_key(&place.folder, SlotKind::Recovery, &key)?
        };
        let answer = self.keep_unlocked(place, section, &start)?;
        if answer.folder_warning.is_some() {
            // Like any other change, the new password waits until the folder is accepted.
            self.keep_password_until_folder_accepted(
                place,
                (recovery.new_password.clone(), parameters),
                &start,
            )?;
            return Ok(answer);
        }
        self.replace_password(place, &recovery.new_password, parameters)?;
        self.note_this_pc_device_slot(place)?;
        Ok(answer)
    }

    /// A new password in two steps, each noted as seen by this PC: its slot is written beside the
    /// old one, then the old one and other PCs' device slots are removed.
    fn replace_password(
        &self,
        place: &SectionPlace,
        new_password: &str,
        parameters: KdfParameters,
    ) -> Answer<()> {
        self.with_section(place, |section| {
            Ok(section.add_password_slot(new_password, parameters)?)
        })?;
        self.finish_password_change(place)
    }

    fn finish_password_change(&self, place: &SectionPlace) -> Answer<()> {
        self.with_section(place, |section| {
            let this_pc_key = self.this_pc_key(&section.vault_id());
            section.finish_password_change(this_pc_key.as_deref())?;
            Ok(())
        })
    }

    /// Runs work that changes what unlocks the section, once the current password is confirmed;
    /// refused while a folder warning waits for the user.
    fn with_current_password<T>(
        &self,
        place: &SectionPlace,
        current_password: &str,
        work: impl FnOnce(&mut UnlockedSection) -> Answer<T>,
    ) -> Answer<T> {
        self.with_accepted_section(place, |section| {
            if !section.is_current_password(current_password)? {
                return Err(ProtectedCommandError::WrongPassword);
            }
            work(section)
        })
    }

    /// Changes the password; with `reencrypt`, every file is to be sealed again with a new data key
    /// and a new recovery key is returned, to show once.
    fn change_password(
        &self,
        place: &SectionPlace,
        change: &PasswordChange,
        parameters: KdfParameters,
    ) -> Answer<PasswordChangeAnswer> {
        if change.reencrypt {
            let recovery_key =
                self.with_current_password(place, &change.current_password, |section| {
                    let this_pc_key = self.this_pc_key(&section.vault_id());
                    Ok(section.start_reencryption(
                        &change.new_password,
                        parameters,
                        this_pc_key.as_deref(),
                    )?)
                })?;
            self.note_this_pc_device_slot(place)?;
            return Ok(PasswordChangeAnswer {
                recovery_key: Some(recovery_key_text(&recovery_key)),
            });
        }
        // The check and the first step run under one lock of the section.
        self.with_current_password(place, &change.current_password, |section| {
            if section.is_reencrypting() {
                return Err(ProtectedCommandError::ReencryptionPending);
            }
            Ok(section.add_password_slot(&change.new_password, parameters)?)
        })?;
        self.finish_password_change(place)?;
        self.note_this_pc_device_slot(place)?;
        Ok(PasswordChangeAnswer { recovery_key: None })
    }

    /// Refused while a folder warning waits: an older folder could end the re-encryption early.
    fn continue_reencryption(&self, place: &SectionPlace) -> Answer<ReencryptionProgress> {
        self.with_accepted_section(place, |section| {
            let Reencryption {
                remaining,
                damaged,
                held_back,
                is_unverifiable,
            } = section.continue_reencryption(REENCRYPTION_BATCH)?;
            Ok(ReencryptionProgress {
                remaining,
                damaged,
                held_back,
                is_unverifiable,
            })
        })
    }

    /// Ends a re-encryption that holds files back, at the user's word, with the password and the
    /// number of files it leaves unreadable, as the last step reported.
    fn finish_reencryption(
        &self,
        place: &SectionPlace,
        password: &str,
        finish: ReencryptionFinish,
    ) -> Answer<()> {
        self.with_current_password(place, password, |section| {
            Ok(section.finish_reencryption(finish)?)
        })
    }

    fn new_recovery_key(&self, place: &SectionPlace, password: &str) -> Answer<SetUpAnswer> {
        let recovery_key = self.with_current_password(place, password, |section| {
            Ok(section.replace_recovery_key()?)
        })?;
        Ok(SetUpAnswer {
            recovery_key: recovery_key_text(&recovery_key),
        })
    }

    fn unlock_on_this_pc(&self, place: &SectionPlace) -> Answer<UnlockAnswer> {
        let start = self.unlock_start();
        let section = {
            let _writing = self.writing_files();
            unlock_on_this_pc(&place.folder, self.secrets.as_ref())?
        };
        self.keep_unlocked(place, section, &start)
    }

    fn forget_this_pc(&self, place: &SectionPlace) -> Answer<()> {
        self.with_section(place, |section| {
            Ok(section.forget_this_pc(self.secrets.as_ref())?)
        })?;
        self.note_this_pc_device_slot(place)
    }

    /// Returns the generation of the lock when the section was unlocked.
    fn lock(&self, target: &LockTarget) -> Option<u64> {
        let mut sections = self.sections();
        self.awaiting().remove(&target.location_key);
        self.pending_recovery_passwords()
            .remove(&target.location_key);
        sections.remove(&target.location_key)?;
        Some(self.next_generation())
    }

    /// Runs work on an unlocked section; what this PC saw of it is updated afterwards, unless a folder
    /// warning waits for the user.
    fn with_section<T>(
        &self,
        place: &SectionPlace,
        work: impl FnOnce(&mut UnlockedSection) -> Answer<T>,
    ) -> Answer<T> {
        let _writing = self.writing_files();
        let mut sections = self.sections();
        let section = sections
            .get_mut(&place.location_key)
            .ok_or(ProtectedCommandError::Locked)?;
        let result = work(section)?;
        if !self.awaiting().contains_key(&place.location_key)
            && let Ok(seen) = section.record()
        {
            self.records.remember(&section.vault_id(), &seen);
        }
        Ok(result)
    }

    /// Runs work on an unlocked section whose folder the user has accepted; refused while a folder
    /// warning waits, checked under the same hold of the sections as the work, so an unlock that
    /// finds a warning cannot slip in between.
    fn with_accepted_section<T>(
        &self,
        place: &SectionPlace,
        work: impl FnOnce(&mut UnlockedSection) -> Answer<T>,
    ) -> Answer<T> {
        self.with_section(place, |section| {
            if self.awaiting().contains_key(&place.location_key) {
                return Err(ProtectedCommandError::FolderWarningPending);
            }
            work(section)
        })
    }

    fn list(&self, place: &SectionPlace) -> Answer<Vec<ProtectedNoteSummary>> {
        self.with_accepted_section(place, |section| {
            Ok(section
                .notes()
                .into_iter()
                .map(|note| ProtectedNoteSummary {
                    note_id: note.note_id,
                    title: note.title,
                    folder: note.folder,
                    kind: note.kind,
                    modified_ms: note.modified_ms,
                    state: note.state,
                })
                .collect())
        })
    }

    fn create(&self, place: &SectionPlace, note: &NewProtectedNote, now_ms: u64) -> Answer<String> {
        let is_valid = !note.title.trim().is_empty()
            && note.title.chars().count() <= MAX_TITLE_CHARACTERS
            && note.folder.len() <= MAX_FOLDER_BYTES;
        if !is_valid {
            return Err(ProtectedCommandError::InvalidRequest);
        }
        self.with_accepted_section(place, |section| {
            Ok(section.create(&note.title, &note.folder, now_ms)?)
        })
    }

    fn open(&self, place: &SectionPlace, note_id: &str) -> Answer<ProtectedNoteText> {
        let note_id = validated_note_id(note_id)?;
        self.with_accepted_section(place, |section| {
            let opened = section.open(note_id)?;
            let decoded = decode_document_bytes(&opened.bytes);
            let mut text = Zeroizing::new(decoded.text);
            Ok(ProtectedNoteText {
                line_ending: detect_line_ending(&text),
                text: std::mem::take(&mut *text),
                encoding: decoded.encoding,
                has_byte_order_mark: decoded.has_byte_order_mark,
                has_decoding_errors: decoded.has_decoding_errors,
                revision: opened.revision,
                is_older_copy: opened.is_older_copy,
            })
        })
    }

    fn save(&self, place: &SectionPlace, edit: &ProtectedNoteEdit, now_ms: u64) -> Answer<u64> {
        let note_id = validated_note_id(&edit.note_id)?;
        if edit.text.len() > MAX_NOTE_TEXT_BYTES {
            return Err(ProtectedCommandError::TooLarge);
        }
        let encoding =
            encoding_for_label(&edit.encoding).ok_or(ProtectedCommandError::InvalidRequest)?;
        let bytes = Zeroizing::new(encode_document_text(
            &edit.text,
            encoding,
            edit.has_byte_order_mark,
        )?);
        self.with_accepted_section(place, |section| Ok(section.save(note_id, &bytes, now_ms)?))
    }
}

/// A plain note of the notes location to bring into the section, the folder inside the section it
/// goes to, and the user's confirmation that the plain note is deleted for good while copies made
/// before, in sync history, backups or the Recycle Bin, are not touched.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProtectedMoveIn {
    note: String,
    into_folder: String,
    confirmed: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveInAnswer {
    note_id: String,
    /// The plain note could not be deleted, so it is still there and the window says so.
    is_plain_copy_kept: bool,
    /// The search index could not be rewritten, so it may still hold the note's words.
    is_index_copy_kept: bool,
}

/// A protected note to write out as a plain note in a folder of the notes location, after the user
/// confirmed that the copy is not protected.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProtectedMoveOut {
    note_id: String,
    into_folder: String,
    confirmed: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveOutAnswer {
    note: DocumentLocation,
    /// The protected note could not be removed, so it is still there beside the plain copy.
    is_protected_copy_kept: bool,
}

/// Writes a plain note with a title and its bytes into a folder of the notes location.
type PlainWriter<'writer> =
    dyn Fn(&NotesRoot, &Path, &str, &[u8]) -> Answer<DocumentLocation> + 'writer;

/// Removes the plain copy of a move out that cannot finish, and says why it stopped.
fn undone_move_out(written: &DocumentLocation, bytes: &[u8]) -> ProtectedCommandError {
    match delete_if_unchanged(&written.path(), bytes) {
        Ok(PlainDeletion::Deleted) => ProtectedCommandError::ProtectedNoteChanged,
        _ => ProtectedCommandError::ProtectedNoteChangedCopyKept,
    }
}

/// Names a plain note written out may take: its title, then numbered, then a plain name when the
/// title cannot be a file name.
const MAX_NAME_ATTEMPTS: usize = 20;
const FALLBACK_NOTE_NAME: &str = "Protected note";

impl ProtectedNotes {
    /// Moves a plain note into the section: sealed, read back and opened to the same bytes, and only
    /// then deleted for good with `delete_plain`, not sent to the Recycle Bin, where anyone at the
    /// PC could read it. A note with child notes, or outside the notes location, is refused.
    fn move_in(
        &self,
        place: &SectionPlace,
        request: &ProtectedMoveIn,
        delete_plain: &dyn Fn(&Path, &[u8]) -> std::io::Result<PlainDeletion>,
    ) -> Answer<MoveInAnswer> {
        let (plain, bytes) = readable_plain_note(place, request)?;
        let title = plain
            .file_stem()
            .map(|stem| stem.to_string_lossy().into_owned())
            .unwrap_or_default();
        // An older folder put back may not be what the user thinks it is, so nothing moves in yet.
        let note_id = self.with_accepted_section(place, |section| {
            Ok(section.move_in(&NoteMovedIn {
                title: &title,
                folder: &request.into_folder,
                bytes: &bytes,
                now_ms: now_ms(),
            })?)
        })?;
        let is_plain_copy_kept = match delete_plain(&plain, &bytes) {
            Ok(PlainDeletion::Deleted) => false,
            Ok(PlainDeletion::Changed) => {
                // The protected copy would hold text the user no longer has, so the move is undone.
                return Err(self.undone_move_in(place, &note_id));
            }
            // Renamed or removed meanwhile, so its text may live on under another name.
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Err(self.undone_move_in(place, &note_id));
            }
            Err(_) => true,
        };
        Ok(MoveInAnswer {
            note_id,
            is_plain_copy_kept,
            is_index_copy_kept: false,
        })
    }

    /// Removes the protected copy of a move that cannot finish, and says why it stopped.
    fn undone_move_in(&self, place: &SectionPlace, note_id: &str) -> ProtectedCommandError {
        match self.with_section(place, |section| Ok(section.remove(note_id)?)) {
            Ok(()) => ProtectedCommandError::PlainNoteChanged,
            Err(_) => ProtectedCommandError::PlainNoteChangedCopyKept,
        }
    }

    /// Writes a protected note out as a new plain note, never over another, checks it reads back
    /// the same, and only then removes the protected note.
    fn move_out(&self, place: &SectionPlace, request: &ProtectedMoveOut) -> Answer<MoveOutAnswer> {
        self.move_out_writing(place, request, &write_plain_note)
    }

    fn move_out_writing(
        &self,
        place: &SectionPlace,
        request: &ProtectedMoveOut,
        write_plain: &PlainWriter<'_>,
    ) -> Answer<MoveOutAnswer> {
        if !request.confirmed {
            return Err(ProtectedCommandError::InvalidRequest);
        }
        let note_id = validated_note_id(&request.note_id)?;
        let root = NotesRoot::new(&place.notes_folder)?;
        let into = root.resolve_inside(Path::new(&request.into_folder))?;
        let taken = self.with_accepted_section(place, |section| Ok(section.take_out(note_id)?))?;
        let written = write_plain(&root, &into, &taken.title, &taken.bytes)?;
        // Compared and removed under one hold of the section, so no save can slip in between.
        let removal = self.with_accepted_section(place, |section| {
            if section.take_out(note_id)?.bytes != taken.bytes {
                return Err(ProtectedCommandError::ProtectedNoteChanged);
            }
            Ok(section.remove(note_id)?)
        });
        match removal {
            Err(ProtectedCommandError::ProtectedNoteChanged) => {
                Err(undone_move_out(&written, &taken.bytes))
            }
            removal => Ok(MoveOutAnswer {
                note: written,
                // Another window may have moved it out meanwhile; then nothing protected is left.
                is_protected_copy_kept: !matches!(
                    removal,
                    Ok(()) | Err(ProtectedCommandError::NotFound)
                ),
            }),
        }
    }
}

/// A plain Markdown note of the notes location without child notes, and its exact bytes.
fn readable_plain_note(
    place: &SectionPlace,
    request: &ProtectedMoveIn,
) -> Answer<(PathBuf, Zeroizing<Vec<u8>>)> {
    if !request.confirmed || request.into_folder.len() > MAX_FOLDER_BYTES {
        return Err(ProtectedCommandError::InvalidRequest);
    }
    let root = NotesRoot::new(&place.notes_folder)?;
    let plain = root.resolve_inside(Path::new(&request.note))?;
    let has_children = plain.with_extension("").is_dir();
    if !plain.is_file() || !is_markdown_path(&plain) || has_children {
        return Err(ProtectedCommandError::InvalidRequest);
    }
    let size = fs::metadata(&plain)
        .map_err(|_| ProtectedCommandError::NotFound)?
        .len();
    if size > MAX_NOTE_TEXT_BYTES as u64 {
        return Err(ProtectedCommandError::TooLarge);
    }
    let bytes = Zeroizing::new(fs::read(&plain).map_err(|_| ProtectedCommandError::Unavailable)?);
    Ok((plain, bytes))
}

/// A new plain note with these bytes, under the first free name; removed again unless it reads back
/// the same.
fn write_plain_note(
    root: &NotesRoot,
    into: &Path,
    title: &str,
    bytes: &[u8],
) -> Answer<DocumentLocation> {
    let created = plain_name_candidates(title)
        .into_iter()
        .find_map(|name| match create_note(root, into, &name) {
            Err(DocumentError::NameTaken | DocumentError::InvalidName) => None,
            other => Some(other),
        })
        .ok_or(ProtectedCommandError::InvalidRequest)??;
    let path = PathBuf::from(&created.display_path);
    let is_written = write_bytes_atomically(&path, bytes).is_ok()
        && fs::read(&path).is_ok_and(|read| read == bytes);
    if !is_written {
        let _ = fs::remove_file(&path);
        return Err(ProtectedCommandError::Unavailable);
    }
    Ok(created)
}

fn plain_name_candidates(title: &str) -> Vec<String> {
    let mut names: Vec<String> = std::iter::once(title.to_owned())
        .chain((2..=MAX_NAME_ATTEMPTS).map(|number| format!("{title} {number}")))
        .collect();
    names.push(FALLBACK_NOTE_NAME.to_owned());
    names.extend((2..=MAX_NAME_ATTEMPTS).map(|number| format!("{FALLBACK_NOTE_NAME} {number}")));
    names
}

/// Moves a plain note into the section after the user confirmed that it is deleted for good; it is
/// deleted once its protected copy opens.
#[tauri::command]
pub async fn protected_move_in(
    location: String,
    request: ProtectedMoveIn,
    window: WebviewWindow,
) -> Answer<MoveInAnswer> {
    let place = writable_section_place(&window, &location)?;
    let windows = window.state::<Arc<OpenWindows>>();
    if windows.is_open_in_another(&canonical_key_of(&request.note), window.label()) {
        return Err(ProtectedCommandError::NoteOpenElsewhere);
    }
    let state = state_of(&window);
    let indexes = Arc::clone(&window.state::<Arc<NotesIndexes>>());
    run_blocking(move || move_in_and_erase(&state, &place, &request, &indexes)).await?
}

/// Moves a plain note in and, once its file is gone, erases it from the location's search index.
fn move_in_and_erase(
    state: &ProtectedNotes,
    place: &SectionPlace,
    request: &ProtectedMoveIn,
    indexes: &NotesIndexes,
) -> Answer<MoveInAnswer> {
    let note_path = path_inside_location(place, &request.note);
    let location_ids = indexes.shown_at(&place.notes_folder);
    let mut answer = state.move_in(place, request, &delete_if_unchanged)?;
    if !answer.is_plain_copy_kept {
        // With no shown index there is nothing to rewrite, so an older index file may keep it.
        answer.is_index_copy_kept = location_ids.is_empty()
            || note_path.is_none_or(|path| indexes.erase_note(&location_ids, &path).is_err());
    }
    Ok(answer)
}

/// The note's path as the search index keeps it: inside the location, with forward slashes.
fn path_inside_location(place: &SectionPlace, note: &str) -> Option<String> {
    let root = dunce::canonicalize(&place.notes_folder).ok()?;
    let plain = dunce::canonicalize(note).ok()?;
    let inside = plain.strip_prefix(root).ok()?;
    Some(inside.to_string_lossy().replace('\\', "/"))
}

/// Writes a protected note out as a plain note after the user confirmed it will not be protected,
/// then removes it from the section.
#[tauri::command]
pub async fn protected_move_out(
    location: String,
    request: ProtectedMoveOut,
    window: WebviewWindow,
) -> Answer<MoveOutAnswer> {
    let place = writable_section_place(&window, &location)?;
    let state = state_of(&window);
    run_blocking(move || state.move_out(&place, &request)).await?
}

/// The section of a notes location this window shows, which plain notes may be written in.
fn writable_section_place(window: &WebviewWindow, location: &str) -> Answer<SectionPlace> {
    let place = section_place(window, location)?;
    let access = window.state::<Arc<DocumentAccessList>>();
    if access.is_read_only(&locate_document(&place.notes_folder)?) {
        return Err(ProtectedCommandError::AccessDenied);
    }
    Ok(place)
}

/// Whether this notes location has a protected section, and whether it is unlocked.
#[tauri::command]
pub async fn protected_status(location: String, window: WebviewWindow) -> Answer<ProtectedStatus> {
    let place = section_place(&window, &location)?;
    let state = state_of(&window);
    run_blocking(move || state.status(&place))
        .await
        .map_err(ProtectedCommandError::from)
}

/// Sets up a protected section with a password of at least 10 characters; returns the recovery key to
/// show once. The section is unlocked afterwards.
#[tauri::command]
pub async fn protected_set_up(
    location: String,
    password: Zeroizing<String>,
    window: WebviewWindow,
) -> Answer<SetUpAnswer> {
    let password = new_password_of(password)?;
    let place = section_place(&window, &location)?;
    let state = state_of(&window);
    let answer =
        run_blocking(move || state.set_up(&place, &password, calibrated_parameters())).await?;
    watching_for_idle(&window, answer)
}

/// Unlocks with the password; with `remember`, this PC opens the section without it from then on.
#[tauri::command]
pub async fn protected_unlock(
    location: String,
    password: Zeroizing<String>,
    remember: bool,
    window: WebviewWindow,
) -> Answer<UnlockAnswer> {
    let password = password_of(password)?;
    let place = section_place(&window, &location)?;
    let state = state_of(&window);
    let answer = run_blocking(move || state.unlock(&place, &password, remember)).await?;
    watching_for_idle(&window, answer)
}

/// The recovery key, typed by the user, and the new password it requires.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecoveryUnlock {
    recovery_key: Zeroizing<String>,
    new_password: Zeroizing<String>,
}

/// Unlocks with the recovery key and replaces the password, so the old one no longer opens the section.
#[tauri::command]
pub async fn protected_unlock_with_recovery(
    location: String,
    recovery: RecoveryUnlock,
    window: WebviewWindow,
) -> Answer<UnlockAnswer> {
    let recovery = RecoveryUnlock {
        new_password: new_password_of(recovery.new_password)?,
        recovery_key: recovery.recovery_key,
    };
    if recovery.recovery_key.len() > MAX_RECOVERY_KEY_BYTES {
        return Err(ProtectedCommandError::InvalidRequest);
    }
    let place = section_place(&window, &location)?;
    let state = state_of(&window);
    let answer = run_blocking(move || {
        state.unlock_with_recovery(&place, &recovery, calibrated_parameters())
    })
    .await?;
    watching_for_idle(&window, answer)
}

/// Changes the password after the current one is confirmed. Other PCs need the new password; with
/// `reencrypt`, every note is sealed again with a new key and a new recovery key is returned.
#[tauri::command]
pub async fn protected_change_password(
    location: String,
    change: PasswordChange,
    window: WebviewWindow,
) -> Answer<PasswordChangeAnswer> {
    let change = PasswordChange {
        current_password: password_of(change.current_password)?,
        new_password: new_password_of(change.new_password)?,
        reencrypt: change.reencrypt,
    };
    let place = section_place(&window, &location)?;
    let state = state_of(&window);
    run_blocking(move || state.change_password(&place, &change, calibrated_parameters())).await?
}

/// Seals the next few files again with the new key; called until none remain, also after a
/// restart.
#[tauri::command]
pub async fn protected_continue_reencryption(
    location: String,
    window: WebviewWindow,
) -> Answer<ReencryptionProgress> {
    let place = section_place(&window, &location)?;
    let state = state_of(&window);
    run_blocking(move || state.continue_reencryption(&place)).await?
}

/// Ends a re-encryption that holds files back, after the password is confirmed and given the number
/// of files it leaves unreadable, as the last step reported; they no longer open.
#[tauri::command]
pub async fn protected_finish_reencryption(
    location: String,
    password: Zeroizing<String>,
    finish: FinishReencryption,
    window: WebviewWindow,
) -> Answer<()> {
    let password = password_of(password)?;
    let place = section_place(&window, &location)?;
    let state = state_of(&window);
    let finish = ReencryptionFinish {
        discard_count: finish.discard_count,
        is_unverifiable_acknowledged: finish.acknowledge_unverifiable,
    };
    run_blocking(move || state.finish_reencryption(&place, &password, finish)).await?
}

/// A new recovery key in place of the old one, after the password is confirmed; shown once.
#[tauri::command]
pub async fn protected_new_recovery_key(
    location: String,
    password: Zeroizing<String>,
    window: WebviewWindow,
) -> Answer<SetUpAnswer> {
    let password = password_of(password)?;
    let place = section_place(&window, &location)?;
    let state = state_of(&window);
    run_blocking(move || state.new_recovery_key(&place, &password)).await?
}

/// Locks every section, as on sleep, a Windows session lock or quit.
#[tauri::command]
pub async fn protected_lock_all(window: WebviewWindow) -> Answer<()> {
    lock_every_section(window.app_handle(), SAVE_BEFORE_LOCK_TIMEOUT).await;
    Ok(())
}

/// Unlocks with the key this PC remembers.
#[tauri::command]
pub async fn protected_unlock_on_this_pc(
    location: String,
    window: WebviewWindow,
) -> Answer<UnlockAnswer> {
    let place = section_place(&window, &location)?;
    let state = state_of(&window);
    let answer = run_blocking(move || state.unlock_on_this_pc(&place)).await?;
    watching_for_idle(&window, answer)
}

/// Once a section is unlocked, it locks again after a time with no input in the app. A command can
/// fail on a later step with its section already unlocked, so the watch starts whatever the answer.
fn watching_for_idle<T>(window: &WebviewWindow, answer: Answer<T>) -> Answer<T> {
    watch_for_idle(window.app_handle());
    answer
}

/// Input in a window puts off the idle lock; it never unlocks a section.
#[tauri::command]
pub async fn protected_note_input(window: WebviewWindow) {
    window
        .state::<Arc<ProtectedIdleLock>>()
        .note_input(Instant::now());
}

/// The idle time the user chose for every window: whole minutes from 1 to 120, or `None` for never.
#[tauri::command]
pub async fn protected_set_idle_lock_time(
    minutes: Option<u32>,
    window: WebviewWindow,
) -> Answer<()> {
    let idle_lock_time =
        idle_lock_time_from_minutes(minutes).map_err(|_| ProtectedCommandError::InvalidRequest)?;
    use_idle_lock_time(window.app_handle(), idle_lock_time);
    Ok(())
}

/// The user keeps the folder as it is after a folder warning; this PC remembers it as seen.
#[tauri::command]
pub async fn protected_accept_folder(location: String, window: WebviewWindow) -> Answer<()> {
    let place = section_place(&window, &location)?;
    let state = state_of(&window);
    run_blocking(move || state.accept_folder(&place)).await?
}

/// Forgets this PC: the password or the recovery key is needed again.
#[tauri::command]
pub async fn protected_forget_this_pc(location: String, window: WebviewWindow) -> Answer<()> {
    let place = section_place(&window, &location)?;
    let state = state_of(&window);
    run_blocking(move || state.forget_this_pc(&place)).await?
}

/// Locks the section, which wipes its keys.
#[tauri::command]
pub async fn protected_lock(location: String, window: WebviewWindow) -> Answer<()> {
    let target = lockable_section_place(&window, &location)?;
    if let Some(generation) = state_of(&window).lock(&target) {
        let locked = LockedSections {
            location_keys: vec![target.location_key],
            generation,
        };
        broadcast_from(window.app_handle(), &locked);
    }
    Ok(())
}

#[tauri::command]
pub async fn protected_list(
    location: String,
    window: WebviewWindow,
) -> Answer<Vec<ProtectedNoteSummary>> {
    let place = section_place(&window, &location)?;
    let state = state_of(&window);
    run_blocking(move || state.list(&place)).await?
}

#[tauri::command]
pub async fn protected_create(
    location: String,
    note: NewProtectedNote,
    window: WebviewWindow,
) -> Answer<String> {
    let place = section_place(&window, &location)?;
    let state = state_of(&window);
    run_blocking(move || state.create(&place, &note, now_ms())).await?
}

#[tauri::command]
pub async fn protected_open(
    location: String,
    note_id: String,
    window: WebviewWindow,
) -> Answer<ProtectedNoteText> {
    let place = section_place(&window, &location)?;
    let state = state_of(&window);
    run_blocking(move || state.open(&place, &note_id)).await?
}

/// Saves a note's text in its own encoding, encrypted; returns its new revision.
#[tauri::command]
pub async fn protected_save(
    location: String,
    note: ProtectedNoteEdit,
    window: WebviewWindow,
) -> Answer<u64> {
    let place = section_place(&window, &location)?;
    let state = state_of(&window);
    run_blocking(move || state.save(&place, &note, now_ms())).await?
}

pub mod attachments;
#[cfg(test)]
mod leak_scan;
mod plain_deletion;
pub mod section_backups;

#[cfg(test)]
mod tests {
    use super::leak_scan::{assert_no_file_name_or_content_has, files_under};
    use super::*;
    use crate::protected_notes::{
        FORMAT_VERSION, HEADER_BYTES, NONCE_BYTES, PLAIN_CHUNK_BYTES, TAG_BYTES,
    };
    use crate::secrets::InMemoryDeviceSecrets;

    const PASSWORD: &str = "correct horse battery";
    const QUICK: KdfParameters = KdfParameters::FLOOR;

    fn start() -> (tempfile::TempDir, ProtectedNotes, SectionPlace) {
        let notes_folder = tempfile::tempdir().unwrap();
        let place = section_place_of(notes_folder.path());
        // In the app the records sit in its own data folder; a test keeps them in its temporary folder.
        let records = notes_folder.path().join("app-data-protected-sections.json");
        (
            notes_folder,
            ProtectedNotes::new(Box::new(InMemoryDeviceSecrets::default()), records),
            place,
        )
    }

    fn edit(note_id: &str, text: &str) -> ProtectedNoteEdit {
        ProtectedNoteEdit {
            note_id: note_id.to_owned(),
            text: text.to_owned(),
            encoding: "utf-8".to_owned(),
            has_byte_order_mark: true,
        }
    }

    fn new_note(title: &str) -> NewProtectedNote {
        NewProtectedNote {
            title: title.to_owned(),
            folder: String::new(),
        }
    }

    #[test]
    fn set_up_unlocks_and_a_saved_note_opens_with_its_exact_text() {
        let (_folder, notes, place) = start();

        let answer = notes.set_up(&place, PASSWORD, QUICK).unwrap();
        let note_id = notes.create(&place, &new_note("Bank details"), 1).unwrap();
        notes
            .save(&place, &edit(&note_id, "PIN 4821\r\n"), 2)
            .unwrap();
        let opened = notes.open(&place, &note_id).unwrap();

        assert_eq!(answer.recovery_key.split('-').count(), 14);
        assert!(notes.status(&place).is_unlocked);
        assert_eq!(opened.text, "PIN 4821\r\n");
        assert!(opened.has_byte_order_mark);
        assert_eq!(notes.list(&place).unwrap()[0].title, "Bank details");
    }

    #[test]
    fn lock_wipes_the_keys_and_the_password_opens_again_but_a_wrong_one_does_not() {
        let (_folder, notes, place) = start();
        notes.set_up(&place, PASSWORD, QUICK).unwrap();
        let note_id = notes.create(&place, &new_note("Note"), 1).unwrap();

        let _ = notes.lock(&place.lock_target());

        assert_eq!(
            notes.open(&place, &note_id).map(|_| ()),
            Err(ProtectedCommandError::Locked)
        );
        assert_eq!(
            notes.unlock(&place, "wrong password", false),
            Err(ProtectedCommandError::WrongPassword)
        );
        assert!(!notes.status(&place).is_unlocked);
        notes.unlock(&place, PASSWORD, false).unwrap();
        assert!(notes.open(&place, &note_id).is_ok());
    }

    #[test]
    fn the_recovery_key_unlocks_with_a_new_password() {
        let (_folder, notes, place) = start();
        let recovery_key = notes.set_up(&place, PASSWORD, QUICK).unwrap().recovery_key;
        let _ = notes.lock(&place.lock_target());

        let recovery = RecoveryUnlock {
            recovery_key: Zeroizing::new(recovery_key.to_lowercase()),
            new_password: Zeroizing::new("another long passphrase".to_owned()),
        };
        notes
            .unlock_with_recovery(&place, &recovery, QUICK)
            .unwrap();
        let _ = notes.lock(&place.lock_target());

        assert_eq!(
            notes.unlock(&place, PASSWORD, false),
            Err(ProtectedCommandError::WrongPassword)
        );
        assert!(
            notes
                .unlock(&place, "another long passphrase", false)
                .is_ok()
        );
    }

    fn section_file(folder: &tempfile::TempDir, name: &str) -> PathBuf {
        folder.path().join(".mdx-notes/protected").join(name)
    }

    #[test]
    fn an_older_copy_of_the_whole_folder_is_named_on_unlock_until_accepted() {
        let (folder, notes, place) = start();
        notes.set_up(&place, PASSWORD, QUICK).unwrap();
        let note_id = notes.create(&place, &new_note("Note"), 1).unwrap();
        let older_manifest = std::fs::read(section_file(&folder, "manifest.mdxp")).unwrap();
        notes.save(&place, &edit(&note_id, "second"), 2).unwrap();
        let _ = notes.lock(&place.lock_target());
        std::fs::write(section_file(&folder, "manifest.mdxp"), older_manifest).unwrap();

        let answer = notes.unlock(&place, PASSWORD, false).unwrap();
        let _ = notes.lock(&place.lock_target());
        let again = notes.unlock(&place, PASSWORD, false).unwrap();
        notes.accept_folder(&place).unwrap();
        let _ = notes.lock(&place.lock_target());
        let accepted = notes.unlock(&place, PASSWORD, false).unwrap();
        assert_eq!(
            notes.accept_folder(&place),
            Err(ProtectedCommandError::InvalidRequest)
        );

        assert_eq!(answer.folder_warning, Some(FolderWarning::OlderNotes));
        assert_eq!(again.folder_warning, Some(FolderWarning::OlderNotes));
        assert_eq!(accepted.folder_warning, None);
    }

    #[test]
    fn an_older_vault_file_is_named_on_unlock_and_a_new_pc_sees_no_warning() {
        let (folder, notes, place) = start();
        let recovery_key = notes.set_up(&place, PASSWORD, QUICK).unwrap().recovery_key;
        let older_vault = std::fs::read(section_file(&folder, "vault.json")).unwrap();
        let recovery = RecoveryUnlock {
            recovery_key,
            new_password: Zeroizing::new("a new long passphrase".to_owned()),
        };
        notes
            .unlock_with_recovery(&place, &recovery, QUICK)
            .unwrap();
        let _ = notes.lock(&place.lock_target());
        std::fs::write(section_file(&folder, "vault.json"), older_vault).unwrap();

        let answer = notes.unlock(&place, PASSWORD, false).unwrap();
        let other_pc = ProtectedNotes::new(
            Box::new(InMemoryDeviceSecrets::default()),
            folder.path().join("another-pc-records.json"),
        );

        assert_eq!(answer.folder_warning, Some(FolderWarning::ChangedVault));
        assert_eq!(
            other_pc
                .unlock(&place, PASSWORD, false)
                .unwrap()
                .folder_warning,
            None
        );
    }

    #[test]
    fn forgetting_this_pc_in_an_older_copy_of_the_vault_is_not_a_warning() {
        let (folder, notes, place) = start();
        notes.set_up(&place, PASSWORD, QUICK).unwrap();
        let without_device_slot = std::fs::read(section_file(&folder, "vault.json")).unwrap();
        notes.unlock(&place, PASSWORD, true).unwrap();
        let _ = notes.lock(&place.lock_target());
        std::fs::write(section_file(&folder, "vault.json"), without_device_slot).unwrap();

        assert_eq!(
            notes
                .unlock(&place, PASSWORD, false)
                .unwrap()
                .folder_warning,
            None
        );
    }

    #[test]
    fn remembering_this_pc_unlocks_without_a_password_until_forgotten() {
        let (_folder, notes, place) = start();
        notes.set_up(&place, PASSWORD, QUICK).unwrap();
        let _ = notes.lock(&place.lock_target());
        assert_eq!(
            notes.unlock_on_this_pc(&place),
            Err(ProtectedCommandError::NotRemembered)
        );

        notes.unlock(&place, PASSWORD, true).unwrap();
        let _ = notes.lock(&place.lock_target());
        assert!(notes.status(&place).can_unlock_on_this_pc);
        notes.unlock_on_this_pc(&place).unwrap();
        notes.forget_this_pc(&place).unwrap();
        let _ = notes.lock(&place.lock_target());

        assert!(!notes.status(&place).can_unlock_on_this_pc);
        assert_eq!(
            notes.unlock_on_this_pc(&place),
            Err(ProtectedCommandError::NotRemembered)
        );
    }

    #[test]
    fn invalid_ids_short_and_oversized_passwords_and_bad_notes_are_refused() {
        let (_folder, notes, place) = start();
        notes.set_up(&place, PASSWORD, QUICK).unwrap();

        for note_id in ["", "../vault", &"A".repeat(32), &"0".repeat(33)] {
            assert_eq!(
                notes.open(&place, note_id).map(|_| ()),
                Err(ProtectedCommandError::InvalidRequest)
            );
        }
        assert_eq!(
            notes.open(&place, &"0".repeat(32)).map(|_| ()),
            Err(ProtectedCommandError::NotFound)
        );
        assert_eq!(
            password_of(Zeroizing::new("x".repeat(MAX_PASSWORD_BYTES + 1))).map(|_| ()),
            Err(ProtectedCommandError::InvalidRequest)
        );
        assert_eq!(
            new_password_of(Zeroizing::new("short pass".chars().take(9).collect())).map(|_| ()),
            Err(ProtectedCommandError::PasswordTooShort)
        );
        assert!(new_password_of(Zeroizing::new("ten chars!".to_owned())).is_ok());
        assert_eq!(
            notes.create(&place, &new_note("  "), 1),
            Err(ProtectedCommandError::InvalidRequest)
        );
        assert_eq!(
            notes.set_up(&place, PASSWORD, QUICK).map(|_| ()),
            Err(ProtectedCommandError::AlreadySetUp)
        );
    }

    #[test]
    fn no_error_carries_text_titles_or_keys() {
        for error in [
            ProtectedCommandError::WrongPassword,
            ProtectedCommandError::Tampered,
            ProtectedCommandError::NotFound,
            ProtectedCommandError::Unavailable,
        ] {
            let json = serde_json::to_value(error).unwrap();
            assert_eq!(
                json.as_object().map(serde_json::Map::len),
                Some(1),
                "{json}"
            );
        }
        let (folder, notes, place) = start();
        notes.set_up(&place, PASSWORD, QUICK).unwrap();
        let note_id = notes.create(&place, &new_note("Bank details"), 1).unwrap();
        let note_file = folder
            .path()
            .join(".mdx-notes/protected/notes")
            .join(format!("{note_id}.mdxp"));
        let mut bytes = std::fs::read(&note_file).unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 1;
        std::fs::write(&note_file, bytes).unwrap();

        let error = notes.open(&place, &note_id).map(|_| ()).unwrap_err();

        assert_eq!(
            serde_json::to_string(&error).unwrap(),
            r#"{"code":"tampered"}"#
        );
    }

    fn unlocked_section_with_a_saved_note(
        text: &str,
    ) -> (tempfile::TempDir, ProtectedNotes, SectionPlace, String) {
        let (folder, notes, place) = start();
        notes.set_up(&place, PASSWORD, QUICK).unwrap();
        let note_id = notes.create(&place, &new_note("Bank details"), 1).unwrap();
        notes.save(&place, &edit(&note_id, text), 2).unwrap();
        (folder, notes, place, note_id)
    }

    fn note_file(folder: &tempfile::TempDir, note_id: &str) -> PathBuf {
        section_file(folder, &format!("notes/{note_id}.mdxp"))
    }

    #[test]
    fn one_byte_changed_in_the_sealed_middle_of_a_note_file_stops_it_opening_as_tampered() {
        let (folder, notes, place, note_id) = unlocked_section_with_a_saved_note("PIN 4821");
        let mut bytes = std::fs::read(note_file(&folder, &note_id)).unwrap();
        let middle = bytes.len() / 2;
        bytes[middle] ^= 0x20;
        std::fs::write(note_file(&folder, &note_id), bytes).unwrap();

        let error = notes.open(&place, &note_id).map(|_| ()).unwrap_err();

        assert!(
            matches!(error, ProtectedCommandError::Tampered),
            "{error:?}"
        );
    }

    const VERSION_BYTE: usize = 4;

    #[test]
    fn one_bit_flipped_in_any_header_byte_or_the_sealed_body_stops_the_note_opening_as_tampered() {
        let (folder, notes, place, note_id) = unlocked_section_with_a_saved_note("PIN 4821");
        let whole = std::fs::read(note_file(&folder, &note_id)).unwrap();
        let body_samples = [
            HEADER_BYTES,
            HEADER_BYTES + NONCE_BYTES,
            whole.len() - TAG_BYTES,
            whole.len() - 1,
        ];

        for position in (0..HEADER_BYTES).chain(body_samples) {
            let mut changed = whole.clone();
            changed[position] ^= 0x01;
            std::fs::write(note_file(&folder, &note_id), changed).unwrap();

            let error = notes.open(&place, &note_id).map(|_| ()).unwrap_err();

            assert!(
                matches!(error, ProtectedCommandError::Tampered),
                "{position}: {error:?}"
            );
        }
    }

    #[test]
    fn a_note_file_from_a_later_format_version_is_refused_as_unsupported() {
        let (folder, notes, place, note_id) = unlocked_section_with_a_saved_note("PIN 4821");
        let mut bytes = std::fs::read(note_file(&folder, &note_id)).unwrap();
        bytes[VERSION_BYTE] = FORMAT_VERSION + 1;
        std::fs::write(note_file(&folder, &note_id), bytes).unwrap();

        let error = notes.open(&place, &note_id).map(|_| ()).unwrap_err();

        assert!(
            matches!(error, ProtectedCommandError::UnsupportedVersion),
            "{error:?}"
        );
    }

    #[test]
    fn no_plain_title_on_disk_while_unlocked_or_after_lock() {
        let (folder, notes, place) = start();
        notes.set_up(&place, PASSWORD, QUICK).unwrap();
        let note_id = notes.create(&place, &new_note("Bank details"), 1).unwrap();
        notes.save(&place, &edit(&note_id, "PIN 4821"), 2).unwrap();
        let written = files_under(folder.path());
        assert!(written.contains(&note_file(&folder, &note_id)));
        assert!(written.contains(&folder.path().join("app-data-protected-sections.json")));

        assert_no_file_name_or_content_has(folder.path(), &["Bank details", "PIN 4821"]);
        assert!(notes.lock(&place.lock_target()).is_some());
        assert_no_file_name_or_content_has(folder.path(), &["Bank details", "PIN 4821"]);
    }

    #[test]
    fn no_plain_title_on_disk_for_a_note_in_a_named_folder() {
        let (folder, notes, place) = start();
        notes.set_up(&place, PASSWORD, QUICK).unwrap();
        let in_folder = NewProtectedNote {
            title: "Bank details".to_owned(),
            folder: "Money matters".to_owned(),
        };
        let note_id = notes.create(&place, &in_folder, 1).unwrap();
        notes.save(&place, &edit(&note_id, "PIN 4821"), 2).unwrap();
        let secrets = ["Bank details", "Money matters", "PIN 4821", PASSWORD];

        assert_eq!(notes.list(&place).unwrap()[0].folder, "Money matters");
        assert_no_file_name_or_content_has(folder.path(), &secrets);
        assert!(notes.lock(&place.lock_target()).is_some());
        assert_no_file_name_or_content_has(folder.path(), &secrets);
    }

    #[test]
    fn file_truncated_at_any_length_stops_the_note_opening_as_tampered() {
        let (folder, notes, place, note_id) = unlocked_section_with_a_saved_note("PIN 4821");
        let whole = std::fs::read(note_file(&folder, &note_id)).unwrap();

        let lengths = [0, 1, HEADER_BYTES, whole.len() / 2, whole.len() - 1];
        for length in lengths {
            std::fs::write(note_file(&folder, &note_id), &whole[..length]).unwrap();

            let error = notes.open(&place, &note_id).map(|_| ()).unwrap_err();

            assert!(
                matches!(error, ProtectedCommandError::Tampered),
                "{length}: {error:?}"
            );
        }
    }

    #[test]
    fn file_truncated_where_a_long_note_s_last_chunk_starts_stops_it_opening_as_tampered() {
        let long_text = "PIN 4821 ".repeat(PLAIN_CHUNK_BYTES / 4);
        let (folder, notes, place, note_id) = unlocked_section_with_a_saved_note(&long_text);
        let whole = std::fs::read(note_file(&folder, &note_id)).unwrap();
        let sealed_chunk_bytes = NONCE_BYTES + PLAIN_CHUNK_BYTES + TAG_BYTES;
        let whole_chunks_before_the_last = (whole.len() - HEADER_BYTES - 1) / sealed_chunk_bytes;
        let last_chunk_start = HEADER_BYTES + whole_chunks_before_the_last * sealed_chunk_bytes;
        assert!(whole_chunks_before_the_last >= 1);
        std::fs::write(note_file(&folder, &note_id), &whole[..last_chunk_start]).unwrap();

        let error = notes.open(&place, &note_id).map(|_| ()).unwrap_err();

        assert!(
            matches!(error, ProtectedCommandError::Tampered),
            "{error:?}"
        );
    }

    #[test]
    fn restored_old_file_opens_with_its_own_text_flagged_as_an_older_copy() {
        let (folder, notes, place, note_id) = unlocked_section_with_a_saved_note("PIN 4821");
        let first_version = std::fs::read(note_file(&folder, &note_id)).unwrap();
        notes.save(&place, &edit(&note_id, "PIN 7350"), 3).unwrap();
        std::fs::write(note_file(&folder, &note_id), first_version).unwrap();

        let opened = notes.open(&place, &note_id).unwrap();

        assert!(opened.is_older_copy);
        assert_eq!(opened.text, "PIN 4821");
    }

    #[derive(Default)]
    struct RecordingEmitter(std::sync::Mutex<Vec<(String, LockedSections)>>);

    impl WindowEmitter for RecordingEmitter {
        fn emit_to_window(&self, label: &str, locked: &LockedSections) {
            self.0
                .lock()
                .unwrap()
                .push((label.to_owned(), locked.clone()));
        }
    }

    fn granted_notes_folder(with_marker: bool) -> (tempfile::TempDir, DocumentAccessList, String) {
        let folder = tempfile::tempdir().unwrap();
        if with_marker {
            crate::notes_location::mark_location(folder.path(), "location-1", 0).unwrap();
        }
        let access = DocumentAccessList::default();
        access.grant_folder(folder.path()).unwrap();
        let location = folder.path().to_string_lossy().into_owned();
        (folder, access, location)
    }

    #[test]
    fn the_registry_names_the_shown_notes_folder_only_where_a_grant_could_cover_it() {
        let (folder, access, _) = granted_notes_folder(true);
        let notes_folder = locate_document(folder.path()).unwrap().path();
        let on_share = Path::new(r"\\unknown-host.invalid\share\Notes");

        assert!(names_the_notes_folder(
            folder.path(),
            &notes_folder,
            &access
        ));
        assert!(!names_the_notes_folder(on_share, &notes_folder, &access));
    }

    #[test]
    fn locking_a_section_the_window_no_longer_shows_is_allowed() {
        let (_folder, access, location) = granted_notes_folder(true);

        assert!(section_place_where(&location, &access, |_| true).is_ok());
    }

    #[test]
    fn the_core_refuses_a_location_the_window_does_not_show() {
        let (_folder, access, location) = granted_notes_folder(true);

        assert_eq!(
            section_place_where(&location, &access, |_| false).err(),
            Some(ProtectedCommandError::AccessDenied)
        );
    }

    #[test]
    fn locking_a_location_that_is_not_an_allowed_notes_location_is_refused() {
        let (_folder, _access, location) = granted_notes_folder(true);
        let other_access = DocumentAccessList::default();

        assert_eq!(
            section_place_where(&location, &other_access, |_| true).err(),
            Some(ProtectedCommandError::AccessDenied)
        );
    }

    #[test]
    fn locking_a_location_without_the_marker_is_refused() {
        let (_folder, access, location) = granted_notes_folder(false);

        assert_eq!(
            section_place_where(&location, &access, |_| true).err(),
            Some(ProtectedCommandError::AccessDenied)
        );
    }

    #[test]
    fn a_lock_event_reaches_every_open_window_and_names_only_locations() {
        let emitter = RecordingEmitter::default();
        let windows = [
            "main".to_owned(),
            "window-2".to_owned(),
            "window-3".to_owned(),
        ];

        let locked = LockedSections {
            location_keys: vec!["c:\\notes".to_owned()],
            generation: 7,
        };
        let none = LockedSections {
            location_keys: Vec::new(),
            generation: 8,
        };
        broadcast_locked(&emitter, &windows, &locked);
        broadcast_locked(&emitter, &windows, &none);

        let sent = emitter.0.lock().unwrap();
        assert_eq!(
            sent.iter()
                .map(|(label, _)| label.as_str())
                .collect::<Vec<_>>(),
            ["main", "window-2", "window-3"]
        );
        assert_eq!(
            serde_json::to_string(&sent[0].1).unwrap(),
            r#"{"locationKeys":["c:\\notes"],"generation":7}"#
        );
    }

    #[test]
    fn locking_every_section_names_the_locations_that_were_open() {
        let (_folder, notes, place) = start();
        notes.set_up(&place, PASSWORD, QUICK).unwrap();

        assert_eq!(
            notes.lock_all().location_keys,
            std::slice::from_ref(&place.location_key)
        );
        assert!(!notes.status(&place).is_unlocked);
    }

    #[test]
    fn locking_every_section_keeps_no_section_folder_warning_or_new_password() {
        let (_folder, notes, place) = start();
        notes.set_up(&place, PASSWORD, QUICK).unwrap();
        notes
            .awaiting()
            .insert(place.location_key.clone(), FolderWarning::OlderNotes);
        notes.pending_recovery_passwords().insert(
            place.location_key.clone(),
            (Zeroizing::new("staple tuna lighthouse".to_owned()), QUICK),
        );

        notes.lock_all();

        assert!(notes.unlocked_location_keys().is_empty());
        assert!(notes.awaiting().is_empty());
        assert!(notes.pending_recovery_passwords().is_empty());
    }

    #[test]
    fn no_unlock_can_slip_in_between_accepting_a_folder_and_taking_its_new_password() {
        let (_folder, notes, place) = start();
        notes.set_up(&place, PASSWORD, QUICK).unwrap();
        notes
            .awaiting()
            .insert(place.location_key.clone(), FolderWarning::ChangedVault);
        let mut pending = notes.pending_recovery_passwords();
        pending.insert(
            place.location_key.clone(),
            (Zeroizing::new("staple tuna lighthouse".to_owned()), QUICK),
        );

        let could_slip_in = std::thread::scope(|scope| {
            let accepting = scope.spawn(|| notes.accept_folder(&place));
            let deadline = Instant::now() + Duration::from_millis(500);
            let mut could_slip_in = false;
            while !could_slip_in && Instant::now() < deadline {
                let is_folder_accepted = !notes.awaiting().contains_key(&place.location_key);
                could_slip_in = is_folder_accepted && notes.sections.try_lock().is_ok();
                std::thread::yield_now();
            }
            drop(pending);
            accepting.join().unwrap().unwrap();
            could_slip_in
        });

        assert!(!could_slip_in);
    }

    #[test]
    fn a_new_password_that_cannot_be_added_leaves_the_folder_warning_and_the_password_waiting() {
        let (_folder, notes, place) = start();
        notes.set_up(&place, PASSWORD, QUICK).unwrap();
        notes
            .awaiting()
            .insert(place.location_key.clone(), FolderWarning::ChangedVault);
        let below_the_floor = KdfParameters {
            memory_kib: 1,
            iterations: 1,
            parallelism: 1,
        };
        notes.pending_recovery_passwords().insert(
            place.location_key.clone(),
            (
                Zeroizing::new("staple tuna lighthouse".to_owned()),
                below_the_floor,
            ),
        );

        let accepted = notes.accept_folder(&place);

        assert!(accepted.is_err());
        assert!(notes.awaiting().contains_key(&place.location_key));
        assert!(
            notes
                .pending_recovery_passwords()
                .contains_key(&place.location_key)
        );
    }

    #[test]
    fn an_unlock_that_began_before_every_section_locked_keeps_its_section_locked() {
        let (_folder, notes, place) = start();
        notes.set_up(&place, PASSWORD, QUICK).unwrap();
        notes.lock_all();
        let unlock_start = notes.unlock_start();
        let section = UnlockedSection::unlock_with_password(&place.folder, PASSWORD).unwrap();

        notes.lock_all();
        let error = notes
            .keep_unlocked(&place, section, &unlock_start)
            .map(|_| ())
            .unwrap_err();

        assert!(matches!(error, ProtectedCommandError::Locked), "{error:?}");
        assert!(!notes.status(&place).is_unlocked);
    }

    #[test]
    fn an_unlock_with_no_lock_while_it_ran_keeps_its_section_unlocked() {
        let (_folder, notes, place) = start();
        notes.set_up(&place, PASSWORD, QUICK).unwrap();
        notes.lock_all();
        let unlock_start = notes.unlock_start();
        let section = UnlockedSection::unlock_with_password(&place.folder, PASSWORD).unwrap();

        notes.keep_unlocked(&place, section, &unlock_start).unwrap();

        assert!(notes.status(&place).is_unlocked);
    }

    #[test]
    fn a_new_password_from_a_recovery_unlock_is_dropped_when_every_section_locked_since() {
        let (_folder, notes, place) = start();
        let unlock_start = notes.unlock_start();
        let new_password = (Zeroizing::new("staple tuna lighthouse".to_owned()), QUICK);

        notes.lock_all();
        let kept = notes.keep_password_until_folder_accepted(&place, new_password, &unlock_start);

        assert!(
            matches!(kept, Err(ProtectedCommandError::Locked)),
            "{kept:?}"
        );
        assert!(notes.pending_recovery_passwords().is_empty());
    }

    #[test]
    fn a_new_password_from_a_recovery_unlock_waits_when_no_lock_ran_since() {
        let (_folder, notes, place) = start();
        let unlock_start = notes.unlock_start();
        let new_password = (Zeroizing::new("staple tuna lighthouse".to_owned()), QUICK);

        notes
            .keep_password_until_folder_accepted(&place, new_password, &unlock_start)
            .unwrap();

        assert!(
            notes
                .pending_recovery_passwords()
                .contains_key(&place.location_key)
        );
    }

    #[test]
    fn a_section_set_up_while_every_section_locked_stays_set_up_and_locked() {
        let (_folder, notes, place) = start();
        let set_up_start = notes.unlock_start();
        let (section, _recovery_key) = place.folder.set_up(PASSWORD, QUICK).unwrap();

        notes.lock_all();
        let kept = notes.keep_set_up_section(&place, section, &set_up_start);

        let status = notes.status(&place);
        assert!(kept.is_ok());
        assert!(status.is_set_up);
        assert!(!status.is_unlocked);
        notes.unlock(&place, PASSWORD, false).unwrap();
        assert!(notes.status(&place).is_unlocked);
    }
}

#[cfg(test)]
mod key_change_tests;

#[cfg(test)]
mod move_tests;

#[cfg(test)]
mod generation_tests;

#[cfg(test)]
mod folder_warning_tests;
