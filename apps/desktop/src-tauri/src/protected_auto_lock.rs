//! Every protected section locks when Windows locks the session or the PC goes to sleep, once each
//! window has saved what it could of their notes. Unlocking Windows or waking the PC unlocks
//! nothing.

use std::time::Duration;

use mdx_native_windows::{ShellEvent, ShellEventWatcher, watch_shell_events};
use tauri::AppHandle;

use crate::commands::protected_lock_requests::SAVE_BEFORE_LOCK_TIMEOUT;
use crate::commands::protected_notes::lock_every_section;

/// Windows gives an app about two seconds to handle a suspend, so the windows get less time to
/// save before sleep than before a session lock.
const SAVE_BEFORE_SLEEP_TIMEOUT: Duration = Duration::from_secs(1);

/// Watches the Windows session and the power state for as long as the app keeps it.
pub struct ProtectedAutoLock {
    _watcher: Option<ShellEventWatcher>,
}

#[derive(Debug, PartialEq, Eq)]
enum LockResponse {
    LockInBackground,
    LockBeforeSleeping,
    Nothing,
}

/// Starts locking every protected section on a session lock or sleep.
pub fn start(app: &AppHandle) -> ProtectedAutoLock {
    let locking_app = app.clone();
    let watcher = watch_shell_events(move |event| match lock_response_to(event) {
        LockResponse::LockInBackground => {
            let app = locking_app.clone();
            tauri::async_runtime::spawn(async move {
                lock_every_section(&app, SAVE_BEFORE_LOCK_TIMEOUT).await;
            });
        }
        // Windows suspends once this returns, so the keys must be gone before it does.
        LockResponse::LockBeforeSleeping => tauri::async_runtime::block_on(lock_every_section(
            &locking_app,
            SAVE_BEFORE_SLEEP_TIMEOUT,
        )),
        LockResponse::Nothing => {}
    });
    if let Err(error) = &watcher {
        eprintln!("MDX could not watch for Windows session locks and sleep: {error}");
    }
    ProtectedAutoLock {
        _watcher: watcher.ok(),
    }
}

fn lock_response_to(event: ShellEvent) -> LockResponse {
    match event {
        ShellEvent::SessionLocked => LockResponse::LockInBackground,
        ShellEvent::Suspending => LockResponse::LockBeforeSleeping,
        ShellEvent::SessionUnlocked | ShellEvent::Resumed => LockResponse::Nothing,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_session_locks_lock_every_section() {
        assert_eq!(
            lock_response_to(ShellEvent::SessionLocked),
            LockResponse::LockInBackground
        );
    }

    #[test]
    fn the_pc_going_to_sleep_locks_every_section_before_it_sleeps() {
        assert_eq!(
            lock_response_to(ShellEvent::Suspending),
            LockResponse::LockBeforeSleeping
        );
    }

    #[test]
    fn the_windows_save_for_less_time_before_sleep_than_windows_allows() {
        assert!(SAVE_BEFORE_SLEEP_TIMEOUT < Duration::from_secs(2));
        assert!(SAVE_BEFORE_SLEEP_TIMEOUT < SAVE_BEFORE_LOCK_TIMEOUT);
    }

    #[test]
    fn unlocking_windows_or_waking_the_pc_locks_and_unlocks_nothing() {
        assert_eq!(
            lock_response_to(ShellEvent::SessionUnlocked),
            LockResponse::Nothing
        );
        assert_eq!(lock_response_to(ShellEvent::Resumed), LockResponse::Nothing);
    }
}
