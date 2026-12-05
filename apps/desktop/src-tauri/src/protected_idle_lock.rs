//! Every protected section locks after a time with no input in the app, ten minutes unless the user
//! chose another, once each window has saved what it could of their notes. The windows report input;
//! one thread waits while a section is unlocked and ends at its next check after every section has
//! locked or the user chose never to lock on idle.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};

use crate::commands::protected_lock_requests::SAVE_BEFORE_LOCK_TIMEOUT;
use crate::commands::protected_notes::{ProtectedNotes, lock_every_section};

const DEFAULT_IDLE_LOCK_TIME: Duration = Duration::from_secs(10 * 60);
const IDLE_LOCK_MINUTES: std::ops::RangeInclusive<u32> = 1..=120;
/// The longest the waiting thread sleeps, so a shorter idle time or a lock another way is seen soon.
const LONGEST_CHECK_INTERVAL: Duration = Duration::from_secs(60);

/// When the app last had input, and whether a thread waits to lock the sections once it is idle.
pub struct ProtectedIdleLock {
    watch: Mutex<IdleWatch>,
}

struct IdleWatch {
    last_input: Instant,
    /// `None` when the user chose never to lock on idle.
    idle_lock_time: Option<Duration>,
    is_waiting: bool,
}

#[derive(Debug, PartialEq, Eq)]
enum IdleStep {
    LockNow,
    CheckAgainIn(Duration),
    NeverLock,
}

/// An idle time outside 1 to 120 minutes.
#[derive(Debug, PartialEq, Eq)]
pub struct IdleLockTimeOutOfRange;

/// The idle time the user chose: whole minutes from 1 to 120, or `None` for never.
pub fn idle_lock_time_from_minutes(
    minutes: Option<u32>,
) -> Result<Option<Duration>, IdleLockTimeOutOfRange> {
    match minutes {
        None => Ok(None),
        Some(minutes) if IDLE_LOCK_MINUTES.contains(&minutes) => {
            Ok(Some(Duration::from_secs(u64::from(minutes) * 60)))
        }
        Some(_) => Err(IdleLockTimeOutOfRange),
    }
}

impl ProtectedIdleLock {
    pub fn new(now: Instant) -> Self {
        Self {
            watch: Mutex::new(IdleWatch {
                last_input: now,
                idle_lock_time: Some(DEFAULT_IDLE_LOCK_TIME),
                is_waiting: false,
            }),
        }
    }

    /// Input in any window puts off the lock; it never unlocks anything.
    pub fn note_input(&self, now: Instant) {
        let mut watch = self.watch();
        watch.last_input = watch.last_input.max(now);
    }

    /// A new idle time counts from the last input, so a shorter one can lock at the next check. Says
    /// whether a thread must start waiting.
    fn change_idle_lock_time(
        &self,
        idle_lock_time: Option<Duration>,
        is_any_section_unlocked: impl FnOnce() -> bool,
    ) -> bool {
        let mut watch = self.watch();
        watch.idle_lock_time = idle_lock_time;
        watch.claim_waiting(is_any_section_unlocked)
    }

    fn next_step(&self, now: Instant) -> IdleStep {
        let watch = self.watch();
        let Some(idle_lock_time) = watch.idle_lock_time else {
            return IdleStep::NeverLock;
        };
        let idle_for = now.saturating_duration_since(watch.last_input);
        match idle_lock_time.checked_sub(idle_for) {
            Some(time_left) if !time_left.is_zero() => {
                IdleStep::CheckAgainIn(time_left.min(LONGEST_CHECK_INTERVAL))
            }
            _ => IdleStep::LockNow,
        }
    }

    /// Counts an unlock as input, and says whether a thread must start waiting. An unlock that failed
    /// on a later step can still have kept its section unlocked, so only the sections decide.
    fn begin_waiting(&self, now: Instant, is_any_section_unlocked: impl FnOnce() -> bool) -> bool {
        let mut watch = self.watch();
        watch.last_input = watch.last_input.max(now);
        watch.claim_waiting(is_any_section_unlocked)
    }

    /// Asked under the watch, so an unlock or a new idle time that follows always finds a thread
    /// waiting or starts one.
    fn stop_waiting_unless(&self, is_any_section_unlocked: impl FnOnce() -> bool) -> bool {
        let mut watch = self.watch();
        if watch.idle_lock_time.is_some() && is_any_section_unlocked() {
            return false;
        }
        watch.is_waiting = false;
        true
    }

    fn watch(&self) -> MutexGuard<'_, IdleWatch> {
        self.watch.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl IdleWatch {
    fn claim_waiting(&mut self, is_any_section_unlocked: impl FnOnce() -> bool) -> bool {
        if self.is_waiting || self.idle_lock_time.is_none() || !is_any_section_unlocked() {
            return false;
        }
        self.is_waiting = true;
        true
    }
}

/// What the waiting thread needs from the app, so tests can drive it with a fake clock.
trait IdleLockApp {
    fn now(&self) -> Instant;
    fn sleep(&self, time: Duration);
    fn lock_every_section(&self);
    fn is_any_section_unlocked(&self) -> bool;
}

struct TauriIdleLockApp {
    app: AppHandle,
    notes: Arc<ProtectedNotes>,
}

impl IdleLockApp for TauriIdleLockApp {
    fn now(&self) -> Instant {
        Instant::now()
    }

    fn sleep(&self, time: Duration) {
        std::thread::sleep(time);
    }

    fn lock_every_section(&self) {
        tauri::async_runtime::block_on(lock_every_section(&self.app, SAVE_BEFORE_LOCK_TIMEOUT));
    }

    fn is_any_section_unlocked(&self) -> bool {
        !self.notes.unlocked_location_keys().is_empty()
    }
}

/// Starts waiting for the app to go idle while a section is unlocked, unless a thread already waits or
/// the user chose never to lock on idle.
pub fn watch_for_idle(app: &AppHandle) {
    let (idle_lock, waiting_app) = idle_lock_parts(app);
    if idle_lock.begin_waiting(Instant::now(), || waiting_app.is_any_section_unlocked()) {
        start_waiting_thread(idle_lock, waiting_app);
    }
}

/// Uses the idle time the user chose, `None` for never, and starts waiting if a section is unlocked.
/// Choosing it is not input, so the idle time already spent still counts.
pub fn use_idle_lock_time(app: &AppHandle, idle_lock_time: Option<Duration>) {
    let (idle_lock, waiting_app) = idle_lock_parts(app);
    if idle_lock.change_idle_lock_time(idle_lock_time, || waiting_app.is_any_section_unlocked()) {
        start_waiting_thread(idle_lock, waiting_app);
    }
}

fn idle_lock_parts(app: &AppHandle) -> (Arc<ProtectedIdleLock>, TauriIdleLockApp) {
    let waiting_app = TauriIdleLockApp {
        app: app.clone(),
        notes: Arc::clone(&app.state::<Arc<ProtectedNotes>>()),
    };
    (
        Arc::clone(&app.state::<Arc<ProtectedIdleLock>>()),
        waiting_app,
    )
}

fn start_waiting_thread(idle_lock: Arc<ProtectedIdleLock>, waiting_app: TauriIdleLockApp) {
    let waiting_lock = Arc::clone(&idle_lock);
    let started = std::thread::Builder::new()
        .name("protected-idle-lock".to_owned())
        .spawn(move || wait_while_unlocked(&waiting_lock, &waiting_app));
    if let Err(error) = started {
        idle_lock.stop_waiting_unless(|| false);
        eprintln!("MDX could not start the idle lock of protected notes: {error}");
    }
}

fn wait_while_unlocked(idle_lock: &ProtectedIdleLock, app: &impl IdleLockApp) {
    loop {
        match idle_lock.next_step(app.now()) {
            IdleStep::CheckAgainIn(time_left) => app.sleep(time_left),
            IdleStep::NeverLock => {}
            IdleStep::LockNow => {
                app.lock_every_section();
                // A section unlocked after the round locked everything gets a whole idle time.
                idle_lock.note_input(app.now());
            }
        }
        if idle_lock.stop_waiting_unless(|| app.is_any_section_unlocked()) {
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};

    use super::*;

    const MINUTE: Duration = Duration::from_secs(60);

    fn idle_lock_with_idle_time(start: Instant, idle_lock_time: Duration) -> ProtectedIdleLock {
        let idle_lock = ProtectedIdleLock::new(start);
        idle_lock.change_idle_lock_time(Some(idle_lock_time), || false);
        idle_lock
    }

    #[test]
    fn idle_timeout_locks_after_the_idle_time_with_no_input() {
        let start = Instant::now();
        let idle_lock = idle_lock_with_idle_time(start, MINUTE);

        let step = idle_lock.next_step(start + MINUTE);

        assert_eq!(step, IdleStep::LockNow);
    }

    #[test]
    fn waits_for_the_rest_of_the_idle_time_before_it_locks() {
        let start = Instant::now();
        let idle_lock = idle_lock_with_idle_time(start, MINUTE);

        let step = idle_lock.next_step(start + Duration::from_secs(20));

        assert_eq!(step, IdleStep::CheckAgainIn(Duration::from_secs(40)));
    }

    #[test]
    fn input_starts_the_idle_time_again() {
        let start = Instant::now();
        let idle_lock = idle_lock_with_idle_time(start, MINUTE);
        idle_lock.note_input(start + Duration::from_secs(50));

        let step = idle_lock.next_step(start + MINUTE);

        assert_eq!(step, IdleStep::CheckAgainIn(Duration::from_secs(50)));
    }

    #[test]
    fn input_reported_late_never_moves_the_last_input_back() {
        let start = Instant::now();
        let idle_lock = idle_lock_with_idle_time(start, MINUTE);
        idle_lock.note_input(start + Duration::from_secs(50));

        idle_lock.note_input(start + Duration::from_secs(10));

        assert_eq!(
            idle_lock.next_step(start + MINUTE),
            IdleStep::CheckAgainIn(Duration::from_secs(50))
        );
    }

    #[test]
    fn the_app_locks_after_ten_minutes_with_no_input() {
        assert_eq!(DEFAULT_IDLE_LOCK_TIME, 10 * MINUTE);
    }

    #[test]
    fn the_idle_time_is_whole_minutes_from_1_to_120_or_never() {
        assert_eq!(idle_lock_time_from_minutes(Some(1)), Ok(Some(MINUTE)));
        assert_eq!(
            idle_lock_time_from_minutes(Some(120)),
            Ok(Some(120 * MINUTE))
        );
        assert_eq!(idle_lock_time_from_minutes(None), Ok(None));
    }

    #[test]
    fn an_idle_time_outside_1_to_120_minutes_is_refused() {
        assert_eq!(
            idle_lock_time_from_minutes(Some(0)),
            Err(IdleLockTimeOutOfRange)
        );
        assert_eq!(
            idle_lock_time_from_minutes(Some(121)),
            Err(IdleLockTimeOutOfRange)
        );
        assert_eq!(
            idle_lock_time_from_minutes(Some(u32::MAX)),
            Err(IdleLockTimeOutOfRange)
        );
    }

    #[test]
    fn the_waiting_thread_checks_at_least_once_a_minute() {
        let start = Instant::now();
        let idle_lock = ProtectedIdleLock::new(start);

        let step = idle_lock.next_step(start);

        assert_eq!(step, IdleStep::CheckAgainIn(MINUTE));
    }

    #[test]
    fn a_shorter_idle_time_counts_from_the_last_input() {
        let start = Instant::now();
        let idle_lock = ProtectedIdleLock::new(start);

        idle_lock.change_idle_lock_time(Some(2 * MINUTE), || true);

        assert_eq!(idle_lock.next_step(start + 3 * MINUTE), IdleStep::LockNow);
    }

    #[test]
    fn never_locks_on_idle_when_the_user_chose_never() {
        let start = Instant::now();
        let idle_lock = ProtectedIdleLock::new(start);

        idle_lock.change_idle_lock_time(None, || true);

        assert_eq!(
            idle_lock.next_step(start + 1000 * MINUTE),
            IdleStep::NeverLock
        );
    }

    #[test]
    fn an_unlock_starts_no_waiting_thread_while_the_user_chose_never() {
        let start = Instant::now();
        let idle_lock = ProtectedIdleLock::new(start);
        idle_lock.change_idle_lock_time(None, || true);

        let is_started = idle_lock.begin_waiting(start, || true);

        assert!(!is_started);
    }

    #[test]
    fn choosing_an_idle_time_while_a_section_is_unlocked_starts_a_waiting_thread() {
        let start = Instant::now();
        let idle_lock = ProtectedIdleLock::new(start);
        idle_lock.change_idle_lock_time(None, || true);

        let is_started = idle_lock.change_idle_lock_time(Some(5 * MINUTE), || true);

        assert!(is_started);
        assert!(!idle_lock.change_idle_lock_time(Some(MINUTE), || true));
    }

    #[test]
    fn choosing_an_idle_time_while_every_section_is_locked_starts_no_waiting_thread() {
        let start = Instant::now();
        let idle_lock = ProtectedIdleLock::new(start);

        let is_started = idle_lock.change_idle_lock_time(Some(5 * MINUTE), || false);

        assert!(!is_started);
    }

    #[test]
    fn an_unlock_counts_as_input() {
        let start = Instant::now();
        let idle_lock = idle_lock_with_idle_time(start, MINUTE);

        idle_lock.begin_waiting(start + Duration::from_secs(30), || true);

        assert_eq!(
            idle_lock.next_step(start + MINUTE),
            IdleStep::CheckAgainIn(Duration::from_secs(30))
        );
    }

    #[test]
    fn only_the_first_unlock_starts_a_waiting_thread() {
        let start = Instant::now();
        let idle_lock = ProtectedIdleLock::new(start);

        let first = idle_lock.begin_waiting(start, || true);
        let second = idle_lock.begin_waiting(start, || true);

        assert!(first);
        assert!(!second);
    }

    #[test]
    fn the_waiting_thread_goes_on_while_a_section_is_unlocked() {
        let start = Instant::now();
        let idle_lock = ProtectedIdleLock::new(start);
        idle_lock.begin_waiting(start, || true);

        let has_stopped = idle_lock.stop_waiting_unless(|| true);

        assert!(!has_stopped);
        assert!(!idle_lock.begin_waiting(start, || true));
    }

    #[test]
    fn an_unlock_after_every_section_locked_starts_a_new_waiting_thread() {
        let start = Instant::now();
        let idle_lock = ProtectedIdleLock::new(start);
        idle_lock.begin_waiting(start, || true);

        let has_stopped = idle_lock.stop_waiting_unless(|| false);

        assert!(has_stopped);
        assert!(idle_lock.begin_waiting(start, || true));
    }

    #[test]
    fn a_section_left_unlocked_by_a_failed_unlock_starts_a_waiting_thread() {
        let start = Instant::now();
        let idle_lock = ProtectedIdleLock::new(start);

        let is_started = idle_lock.begin_waiting(start, || true);

        assert!(is_started);
    }

    #[test]
    fn an_unlock_that_left_every_section_locked_starts_no_waiting_thread() {
        let start = Instant::now();
        let idle_lock = ProtectedIdleLock::new(start);

        let is_started = idle_lock.begin_waiting(start, || false);

        assert!(!is_started);
        assert!(idle_lock.begin_waiting(start, || true));
    }

    /// An app on a fake clock: sleeping moves the clock on and lets planned input and locks happen.
    struct FakeIdleLockApp<'a> {
        idle_lock: &'a ProtectedIdleLock,
        clock: Cell<Instant>,
        is_unlocked: Cell<bool>,
        input_at: Cell<Option<Instant>>,
        locked_another_way_at: Cell<Option<Instant>>,
        unlocks_after_first_round: Cell<bool>,
        lock_round_times: RefCell<Vec<Instant>>,
    }

    impl<'a> FakeIdleLockApp<'a> {
        fn unlocked_at(idle_lock: &'a ProtectedIdleLock, start: Instant) -> Self {
            Self {
                idle_lock,
                clock: Cell::new(start),
                is_unlocked: Cell::new(true),
                input_at: Cell::new(None),
                locked_another_way_at: Cell::new(None),
                unlocks_after_first_round: Cell::new(false),
                lock_round_times: RefCell::new(Vec::new()),
            }
        }
    }

    impl IdleLockApp for FakeIdleLockApp<'_> {
        fn now(&self) -> Instant {
            self.clock.get()
        }

        fn sleep(&self, time: Duration) {
            let woken_at = self.clock.get() + time;
            if let Some(input_at) = self.input_at.get().filter(|at| *at <= woken_at) {
                self.idle_lock.note_input(input_at);
                self.input_at.set(None);
            }
            if self
                .locked_another_way_at
                .get()
                .is_some_and(|at| at <= woken_at)
            {
                self.is_unlocked.set(false);
            }
            self.clock.set(woken_at);
        }

        fn lock_every_section(&self) {
            self.lock_round_times.borrow_mut().push(self.clock.get());
            self.is_unlocked
                .set(self.unlocks_after_first_round.replace(false));
        }

        fn is_any_section_unlocked(&self) -> bool {
            self.is_unlocked.get()
        }
    }

    #[test]
    fn the_waiting_thread_locks_every_section_after_the_idle_time_and_ends() {
        let start = Instant::now();
        let idle_lock = ProtectedIdleLock::new(start);
        idle_lock.begin_waiting(start, || true);
        let app = FakeIdleLockApp::unlocked_at(&idle_lock, start);

        wait_while_unlocked(&idle_lock, &app);

        assert_eq!(*app.lock_round_times.borrow(), vec![start + 10 * MINUTE]);
        assert!(idle_lock.begin_waiting(start, || true));
    }

    #[test]
    fn input_while_the_thread_waits_puts_off_the_lock() {
        let start = Instant::now();
        let idle_lock = ProtectedIdleLock::new(start);
        idle_lock.begin_waiting(start, || true);
        let app = FakeIdleLockApp::unlocked_at(&idle_lock, start);
        app.input_at.set(Some(start + 4 * MINUTE));

        wait_while_unlocked(&idle_lock, &app);

        assert_eq!(*app.lock_round_times.borrow(), vec![start + 14 * MINUTE]);
    }

    #[test]
    fn a_section_unlocked_after_a_lock_round_gets_a_whole_idle_time() {
        let start = Instant::now();
        let idle_lock = ProtectedIdleLock::new(start);
        idle_lock.begin_waiting(start, || true);
        let app = FakeIdleLockApp::unlocked_at(&idle_lock, start);
        app.unlocks_after_first_round.set(true);

        wait_while_unlocked(&idle_lock, &app);

        assert_eq!(
            *app.lock_round_times.borrow(),
            vec![start + 10 * MINUTE, start + 20 * MINUTE]
        );
    }

    #[test]
    fn the_waiting_thread_ends_at_its_next_check_once_every_section_locked_another_way() {
        let start = Instant::now();
        let idle_lock = ProtectedIdleLock::new(start);
        idle_lock.begin_waiting(start, || true);
        let app = FakeIdleLockApp::unlocked_at(&idle_lock, start);
        app.locked_another_way_at.set(Some(start + 3 * MINUTE));

        wait_while_unlocked(&idle_lock, &app);

        assert!(app.lock_round_times.borrow().is_empty());
        assert_eq!(app.now(), start + 3 * MINUTE);
        assert!(idle_lock.begin_waiting(start, || true));
    }

    #[test]
    fn a_shorter_idle_time_than_the_app_was_idle_locks_at_the_next_check() {
        let start = Instant::now();
        let idle_lock = ProtectedIdleLock::new(start);
        idle_lock.begin_waiting(start, || true);
        let app = FakeIdleLockApp::unlocked_at(&idle_lock, start);
        app.sleep(4 * MINUTE + Duration::from_secs(30));
        idle_lock.change_idle_lock_time(Some(2 * MINUTE), || true);

        wait_while_unlocked(&idle_lock, &app);

        assert_eq!(
            *app.lock_round_times.borrow(),
            vec![start + 4 * MINUTE + Duration::from_secs(30)]
        );
    }

    #[test]
    fn the_waiting_thread_ends_without_locking_once_the_user_chose_never() {
        let start = Instant::now();
        let idle_lock = ProtectedIdleLock::new(start);
        idle_lock.begin_waiting(start, || true);
        let app = FakeIdleLockApp::unlocked_at(&idle_lock, start);
        idle_lock.change_idle_lock_time(None, || true);

        wait_while_unlocked(&idle_lock, &app);

        assert!(app.lock_round_times.borrow().is_empty());
        assert_eq!(app.now(), start);
        assert!(!idle_lock.begin_waiting(start, || true));
        assert!(idle_lock.change_idle_lock_time(Some(MINUTE), || true));
    }
}
