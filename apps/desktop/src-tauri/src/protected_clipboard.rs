//! Text copied from a protected note goes on the clipboard marked to stay out of clipboard history
//! and the cloud clipboard, and is cleared when its section locks, unless something else has been
//! copied since.

use std::io;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use tauri::{AppHandle, Manager, WebviewWindow};
use zeroize::Zeroizing;

use crate::commands::documents::run_blocking;
use crate::commands::protected_notes::{
    ProtectedCommandError, ProtectedNotes, location_key_of_shown_section,
};
use crate::platform;

/// Far more than any selection a person copies, so a request cannot make the app copy without end.
pub const MAX_PROTECTED_COPY_BYTES: usize = 32 * 1024 * 1024;

/// The system clipboard, or a fake of it in tests.
pub trait PrivateClipboard {
    /// What names one copy, so it can be told apart from anything copied after it.
    type Copy;
    fn copy_outside_history(&self, text: &str) -> io::Result<Self::Copy>;
    /// Empties the clipboard only while it still holds `copy`; true when it did.
    fn clear_if_still(&self, copy: &Self::Copy) -> io::Result<bool>;
}

/// The Windows clipboard, through the native helper.
pub struct SystemClipboard;

impl PrivateClipboard for SystemClipboard {
    type Copy = platform::ClipboardCopy;

    fn copy_outside_history(&self, text: &str) -> io::Result<Self::Copy> {
        platform::copy_text_outside_history(text)
    }

    fn clear_if_still(&self, copy: &Self::Copy) -> io::Result<bool> {
        platform::clear_clipboard_if_still(copy)
    }
}

/// The last copy from a protected note and the section it came from.
pub struct ProtectedClipboard<C: PrivateClipboard> {
    clipboard: C,
    last_copy: Mutex<Option<SectionCopy<C::Copy>>>,
}

struct SectionCopy<Copy> {
    location_key: String,
    copy: Copy,
}

#[derive(Debug, PartialEq, Eq)]
pub enum CopyRefused {
    Section(ProtectedCommandError),
    TooLarge,
    ClipboardUnavailable,
}

impl<C: PrivateClipboard> ProtectedClipboard<C> {
    pub fn new(clipboard: C) -> Self {
        Self {
            clipboard,
            last_copy: Mutex::new(None),
        }
    }

    fn last_copy(&self) -> MutexGuard<'_, Option<SectionCopy<C::Copy>>> {
        self.last_copy
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// Copies text from the section's notes while the section allows it. The check and the copy
    /// happen under one guard that clearing takes as well, so a lock in between cannot leave the
    /// copy behind.
    pub fn copy(
        &self,
        location_key: &str,
        text: &str,
        may_copy_from: impl FnOnce(&str) -> Result<(), ProtectedCommandError>,
    ) -> Result<(), CopyRefused> {
        if text.len() > MAX_PROTECTED_COPY_BYTES {
            return Err(CopyRefused::TooLarge);
        }
        let mut last_copy = self.last_copy();
        may_copy_from(location_key).map_err(CopyRefused::Section)?;
        let copy = self
            .clipboard
            .copy_outside_history(text)
            .map_err(|_| CopyRefused::ClipboardUnavailable)?;
        *last_copy = Some(SectionCopy {
            location_key: location_key.to_owned(),
            copy,
        });
        Ok(())
    }

    /// Clears the clipboard when the last copy came from one of these sections and is still on
    /// it. Called after the sections have locked, so no new copy from them can follow.
    pub fn clear_after_lock(&self, locked_location_keys: &[String]) {
        let mut last_copy = self.last_copy();
        let came_from_locked_section = last_copy
            .as_ref()
            .is_some_and(|last| locked_location_keys.contains(&last.location_key));
        if !came_from_locked_section {
            return;
        }
        if let Some(last) = last_copy.take() {
            // A clipboard busy past the helper's retries keeps the copy: a later lock would be for
            // another section, so there is nothing better to try.
            let _ = self.clipboard.clear_if_still(&last.copy);
        }
    }
}

/// Clears the clipboard of a copy from any of these sections, which have just locked.
pub fn clear_clipboard_after_lock(app: &AppHandle, locked_location_keys: &[String]) {
    if let Some(clipboard) = app.try_state::<Arc<ProtectedClipboard<SystemClipboard>>>() {
        clipboard.clear_after_lock(locked_location_keys);
    }
}

/// Copies text from a note of the protected section this window shows, refused while it is locked
/// or its folder warning waits.
#[tauri::command]
pub async fn protected_copy_text(
    location: String,
    text: Zeroizing<String>,
    window: WebviewWindow,
) -> Result<(), ProtectedCommandError> {
    let location_key = location_key_of_shown_section(&window, &location)?;
    let notes = Arc::clone(&window.state::<Arc<ProtectedNotes>>());
    let clipboard = Arc::clone(&window.state::<Arc<ProtectedClipboard<SystemClipboard>>>());
    run_blocking(move || {
        clipboard
            .copy(&location_key, &text, |key| notes.may_copy_from(key))
            .map_err(|refused| match refused {
                CopyRefused::Section(refusal) => refusal,
                CopyRefused::TooLarge => ProtectedCommandError::TooLarge,
                CopyRefused::ClipboardUnavailable => ProtectedCommandError::Unavailable,
            })
    })
    .await?
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};

    use super::*;

    const JOURNAL: &str = "d:\\notes\\journal";
    const WORK: &str = "d:\\notes\\work";

    /// A clipboard whose every change gets the next number, as Windows numbers them.
    #[derive(Default)]
    struct FakeClipboard {
        text: RefCell<Option<String>>,
        changes: Cell<u32>,
        is_busy: Cell<bool>,
    }

    impl FakeClipboard {
        fn copy_as_another_program(&self, text: &str) {
            self.changes.set(self.changes.get() + 1);
            *self.text.borrow_mut() = Some(text.to_owned());
        }

        fn text(&self) -> Option<String> {
            self.text.borrow().clone()
        }
    }

    impl PrivateClipboard for FakeClipboard {
        type Copy = u32;

        fn copy_outside_history(&self, text: &str) -> io::Result<u32> {
            if self.is_busy.get() {
                return Err(io::Error::from(io::ErrorKind::ResourceBusy));
            }
            self.copy_as_another_program(text);
            Ok(self.changes.get())
        }

        fn clear_if_still(&self, copy: &u32) -> io::Result<bool> {
            if self.is_busy.get() {
                return Err(io::Error::from(io::ErrorKind::ResourceBusy));
            }
            if self.changes.get() != *copy {
                return Ok(false);
            }
            self.changes.set(self.changes.get() + 1);
            *self.text.borrow_mut() = None;
            Ok(true)
        }
    }

    fn unlocked(_location_key: &str) -> Result<(), ProtectedCommandError> {
        Ok(())
    }

    fn locked(_location_key: &str) -> Result<(), ProtectedCommandError> {
        Err(ProtectedCommandError::Locked)
    }

    fn waiting_for_a_folder_warning(_location_key: &str) -> Result<(), ProtectedCommandError> {
        Err(ProtectedCommandError::FolderWarningPending)
    }

    #[test]
    fn cleared_on_lock() {
        let clipboard = ProtectedClipboard::new(FakeClipboard::default());
        clipboard.copy(JOURNAL, "PIN 4821", unlocked).unwrap();

        clipboard.clear_after_lock(&[JOURNAL.to_owned()]);

        assert_eq!(clipboard.clipboard.text(), None);
    }

    #[test]
    fn the_clipboard_is_cleared_only_if_it_still_holds_our_copy() {
        let clipboard = ProtectedClipboard::new(FakeClipboard::default());
        clipboard.copy(JOURNAL, "PIN 4821", unlocked).unwrap();
        clipboard.clipboard.copy_as_another_program("shopping list");

        clipboard.clear_after_lock(&[JOURNAL.to_owned()]);

        assert_eq!(clipboard.clipboard.text().as_deref(), Some("shopping list"));
    }

    #[test]
    fn a_copy_from_a_section_still_unlocked_stays_on_the_clipboard() {
        let clipboard = ProtectedClipboard::new(FakeClipboard::default());
        clipboard.copy(WORK, "salary 4200", unlocked).unwrap();

        clipboard.clear_after_lock(&[JOURNAL.to_owned()]);

        assert_eq!(clipboard.clipboard.text().as_deref(), Some("salary 4200"));
    }

    #[test]
    fn a_newer_copy_from_another_section_is_the_one_remembered() {
        let clipboard = ProtectedClipboard::new(FakeClipboard::default());
        clipboard.copy(JOURNAL, "PIN 4821", unlocked).unwrap();
        clipboard.copy(WORK, "salary 4200", unlocked).unwrap();

        clipboard.clear_after_lock(&[JOURNAL.to_owned()]);
        let after_journal_locks = clipboard.clipboard.text();
        clipboard.clear_after_lock(&[WORK.to_owned()]);

        assert_eq!(after_journal_locks.as_deref(), Some("salary 4200"));
        assert_eq!(clipboard.clipboard.text(), None);
    }

    #[test]
    fn nothing_is_copied_from_a_locked_section() {
        let clipboard = ProtectedClipboard::new(FakeClipboard::default());
        clipboard.clipboard.copy_as_another_program("shopping list");

        let copied = clipboard.copy(JOURNAL, "PIN 4821", locked);

        assert_eq!(
            copied,
            Err(CopyRefused::Section(ProtectedCommandError::Locked))
        );
        assert_eq!(clipboard.clipboard.text().as_deref(), Some("shopping list"));
    }

    #[test]
    fn nothing_is_copied_while_the_sections_folder_warning_waits() {
        let clipboard = ProtectedClipboard::new(FakeClipboard::default());
        clipboard.clipboard.copy_as_another_program("shopping list");

        let copied = clipboard.copy(JOURNAL, "PIN 4821", waiting_for_a_folder_warning);

        assert_eq!(
            copied,
            Err(CopyRefused::Section(
                ProtectedCommandError::FolderWarningPending
            ))
        );
        assert_eq!(clipboard.clipboard.text().as_deref(), Some("shopping list"));
    }

    #[test]
    fn text_over_the_limit_is_not_copied() {
        let clipboard = ProtectedClipboard::new(FakeClipboard::default());
        let text = "a".repeat(MAX_PROTECTED_COPY_BYTES + 1);

        let copied = clipboard.copy(JOURNAL, &text, unlocked);

        assert_eq!(copied, Err(CopyRefused::TooLarge));
        assert_eq!(clipboard.clipboard.text(), None);
    }

    #[test]
    fn a_busy_clipboard_refuses_the_copy() {
        let clipboard = ProtectedClipboard::new(FakeClipboard::default());
        clipboard.clipboard.is_busy.set(true);

        let copied = clipboard.copy(JOURNAL, "PIN 4821", unlocked);

        assert_eq!(copied, Err(CopyRefused::ClipboardUnavailable));
    }

    #[test]
    fn a_clipboard_busy_at_lock_keeps_the_copy() {
        let clipboard = ProtectedClipboard::new(FakeClipboard::default());
        clipboard.copy(JOURNAL, "PIN 4821", unlocked).unwrap();
        clipboard.clipboard.is_busy.set(true);

        clipboard.clear_after_lock(&[JOURNAL.to_owned()]);

        assert_eq!(clipboard.clipboard.text().as_deref(), Some("PIN 4821"));
    }
}
