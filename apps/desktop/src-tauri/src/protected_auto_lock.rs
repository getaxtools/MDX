//! Every protected section locks when Windows locks the session, the PC goes to sleep or Windows
//! ends the session to shut down, restart or sign out, once each window has saved what it could of
//! their notes. Unlocking Windows or waking the PC unlocks nothing.

use std::time::Duration;

use mdx_native_windows::{ShellEvent, ShellEventWatcher, watch_shell_events};
use tauri::AppHandle;

use crate::commands::protected_lock_requests::SAVE_BEFORE_LOCK_TIMEOUT;
use crate::commands::protected_notes::lock_every_section;

/// Windows gives an app about two seconds to handle a suspend, so the windows get less time to
/// save before sleep than before a session lock.
const SAVE_BEFORE_SLEEP_TIMEOUT: Duration = Duration::from_secs(1);

/// Watches the Windows session, the power state and the session ending for as long as the app
/// keeps it.
pub struct ProtectedAutoLock {
    _watcher: Option<ShellEventWatcher>,
}

#[derive(Debug, PartialEq, Eq)]
enum LockResponse {
    LockInBackground,
    LockBeforeSleeping,
    LockBeforeTheSessionEnds,
    Nothing,
}

impl LockResponse {
    /// How long the windows get to save before the sections lock, or nothing when none lock.
    fn save_timeout(&self) -> Option<Duration> {
        match self {
            // Windows waits about five seconds before it lists the apps holding up the shutdown
            // for the user to end, so a session that is ending gets the same round as a lock
            // rather than the shorter one a suspend allows.
            Self::LockInBackground | Self::LockBeforeTheSessionEnds => {
                Some(SAVE_BEFORE_LOCK_TIMEOUT)
            }
            Self::LockBeforeSleeping => Some(SAVE_BEFORE_SLEEP_TIMEOUT),
            Self::Nothing => None,
        }
    }
}

/// Starts locking every protected section on a session lock, sleep or the session ending.
pub fn start(app: &AppHandle) -> ProtectedAutoLock {
    let locking_app = app.clone();
    let watcher = watch_shell_events(move |event| {
        let response = lock_response_to(event);
        let Some(save_timeout) = response.save_timeout() else {
            return;
        };
        if response == LockResponse::LockInBackground {
            let app = locking_app.clone();
            tauri::async_runtime::spawn(async move {
                lock_every_section(&app, save_timeout).await;
            });
            return;
        }
        // Windows suspends or ends the session once this returns, and it asks no window to close,
        // so the keys must be gone and the saving done before it does.
        tauri::async_runtime::block_on(lock_every_section(&locking_app, save_timeout));
    });
    if let Err(error) = &watcher {
        eprintln!("MDX could not watch for Windows session locks, sleep and shutdown: {error}");
    }
    ProtectedAutoLock {
        _watcher: watcher.ok(),
    }
}

fn lock_response_to(event: ShellEvent) -> LockResponse {
    match event {
        ShellEvent::SessionLocked => LockResponse::LockInBackground,
        ShellEvent::Suspending => LockResponse::LockBeforeSleeping,
        ShellEvent::SessionEnding => LockResponse::LockBeforeTheSessionEnds,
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
    fn windows_ending_the_session_saves_and_locks_before_it_ends() {
        assert_eq!(
            lock_response_to(ShellEvent::SessionEnding),
            LockResponse::LockBeforeTheSessionEnds
        );
    }

    #[test]
    fn a_session_that_is_ending_gets_as_long_to_save_as_a_lock() {
        // Windows waits about five seconds before it lists the apps holding up the shutdown, so
        // the windows get the full round rather than the shorter one sleep allows.
        assert_eq!(
            lock_response_to(ShellEvent::SessionEnding).save_timeout(),
            Some(SAVE_BEFORE_LOCK_TIMEOUT)
        );
        assert_eq!(
            lock_response_to(ShellEvent::Suspending).save_timeout(),
            Some(SAVE_BEFORE_SLEEP_TIMEOUT)
        );
        assert_eq!(
            lock_response_to(ShellEvent::SessionLocked).save_timeout(),
            Some(SAVE_BEFORE_LOCK_TIMEOUT)
        );
        assert_eq!(lock_response_to(ShellEvent::Resumed).save_timeout(), None);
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
