use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};

use super::lock;

/// Other programs often write in several steps; wait for them to finish before reporting.
const QUIET_PERIOD: Duration = Duration::from_millis(300);
/// A folder that never goes quiet, such as one holding a growing log, still gets its changes reported.
const MAX_BATCH_AGE: Duration = Duration::from_secs(2);

/// How a watcher looks at its folders.
#[derive(Debug, Clone, Copy)]
pub struct WatchMode {
    recursive_mode: RecursiveMode,
    /// A watcher error, such as a lost queue of events, is reported as an empty path: anything may have changed.
    reports_errors: bool,
}

/// Only the entries directly inside each folder.
pub const DIRECT_CONTENTS: WatchMode = WatchMode {
    recursive_mode: RecursiveMode::NonRecursive,
    reports_errors: false,
};

/// Every folder below, with watcher errors reported, for a notes index that must not miss a change.
pub const WHOLE_TREE: WatchMode = WatchMode {
    recursive_mode: RecursiveMode::Recursive,
    reports_errors: true,
};

/// Shared by successive runs: a run that is ending may finish a delivery while the next one starts.
type ChangedPathsHandler = Arc<Mutex<dyn Fn(Vec<PathBuf>) + Send>>;

/// Watches a set of folders and reports the changed paths in batches. The system watcher and the
/// delivery thread run only while at least one folder is watched.
pub struct DebouncedWatcher {
    running: Mutex<Option<RunningWatcher>>,
    watched_folders: Mutex<BTreeSet<PathBuf>>,
    mode: WatchMode,
    is_relevant: fn(&EventKind) -> bool,
    on_changed_paths: ChangedPathsHandler,
    delivery_threads: Arc<AtomicUsize>,
}

/// One run from the first watched folder to the last. Dropping it stops the system watcher, whose
/// sender then ends the delivery thread; the thread is never joined, because a delivery may be waiting
/// for a lock held by whoever stops the watcher.
struct RunningWatcher {
    watcher: RecommendedWatcher,
    is_current: Arc<AtomicBool>,
}

impl Drop for RunningWatcher {
    fn drop(&mut self) {
        self.is_current.store(false, Ordering::Release);
    }
}

impl DebouncedWatcher {
    pub fn start(
        is_relevant: fn(&EventKind) -> bool,
        on_changed_paths: impl Fn(Vec<PathBuf>) + Send + 'static,
    ) -> Self {
        Self::start_in_mode(DIRECT_CONTENTS, is_relevant, on_changed_paths)
    }

    pub fn start_in_mode(
        mode: WatchMode,
        is_relevant: fn(&EventKind) -> bool,
        on_changed_paths: impl Fn(Vec<PathBuf>) + Send + 'static,
    ) -> Self {
        Self {
            running: Mutex::new(None),
            watched_folders: Mutex::new(BTreeSet::new()),
            mode,
            is_relevant,
            on_changed_paths: Arc::new(Mutex::new(on_changed_paths)),
            delivery_threads: Arc::new(AtomicUsize::new(0)),
        }
    }

    /// False when the folder could not be watched, for example on a share that reports no changes.
    pub fn is_watching(&self, folder: &Path) -> bool {
        lock(&self.watched_folders).contains(folder)
    }

    /// Replaces the watched folders; a folder that cannot be watched now is tried again next time.
    pub fn watch_folders(&self, folders: &BTreeSet<PathBuf>) {
        let mut running = lock(&self.running);
        let mut watched_folders = lock(&self.watched_folders);
        if running.is_none() && !folders.is_empty() {
            *running = self.run();
        }
        let Some(active) = running.as_mut() else {
            return;
        };
        for folder in watched_folders.difference(folders) {
            let _ = active.watcher.unwatch(folder);
        }
        let mut now_watched: BTreeSet<PathBuf> =
            watched_folders.intersection(folders).cloned().collect();
        for folder in folders.difference(&watched_folders) {
            if active
                .watcher
                .watch(folder, self.mode.recursive_mode)
                .is_ok()
            {
                now_watched.insert(folder.clone());
            }
        }
        *watched_folders = now_watched;
        if watched_folders.is_empty() {
            *running = None;
        }
    }

    /// None when the system watcher cannot start; the next request tries again.
    fn run(&self) -> Option<RunningWatcher> {
        let (sender, receiver) = mpsc::channel::<PathBuf>();
        let mode = self.mode;
        let is_relevant = self.is_relevant;
        let watcher = notify::recommended_watcher(move |result: notify::Result<Event>| {
            let event = match result {
                Ok(event) => event,
                Err(_) if mode.reports_errors => {
                    let _ = sender.send(PathBuf::new());
                    return;
                }
                Err(_) => return,
            };
            if !is_relevant(&event.kind) {
                return;
            }
            for path in event.paths {
                let _ = sender.send(path);
            }
        })
        .ok()?;
        let is_current = Arc::new(AtomicBool::new(true));
        let delivery_is_current = Arc::clone(&is_current);
        let on_changed_paths = Arc::clone(&self.on_changed_paths);
        let delivery_threads = Arc::clone(&self.delivery_threads);
        delivery_threads.fetch_add(1, Ordering::AcqRel);
        thread::spawn(move || {
            deliver_in_batches(&receiver, &|changed_paths| {
                let on_changed_paths = lock(&on_changed_paths);
                if delivery_is_current.load(Ordering::Acquire) {
                    on_changed_paths(changed_paths);
                }
            });
            delivery_threads.fetch_sub(1, Ordering::AcqRel);
        });
        Some(RunningWatcher {
            watcher,
            is_current,
        })
    }

    #[cfg(test)]
    fn is_running(&self) -> bool {
        lock(&self.running).is_some()
    }

    #[cfg(test)]
    fn delivery_threads(&self) -> usize {
        self.delivery_threads.load(Ordering::Acquire)
    }
}

fn deliver_in_batches(receiver: &Receiver<PathBuf>, on_changed_paths: &impl Fn(Vec<PathBuf>)) {
    while let Ok(first_path) = receiver.recv() {
        let started = Instant::now();
        let mut changed_paths = BTreeSet::from([first_path]);
        while started.elapsed() < MAX_BATCH_AGE {
            let Ok(path) = receiver.recv_timeout(QUIET_PERIOD) else {
                break;
            };
            changed_paths.insert(path);
        }
        on_changed_paths(changed_paths.into_iter().collect());
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::mpsc::RecvTimeoutError;
    use std::sync::{OnceLock, Weak};

    use super::*;

    #[test]
    fn reports_changes_even_while_events_keep_arriving() {
        let (paths, receiver) = mpsc::channel::<PathBuf>();
        let (batches, delivered) = mpsc::channel::<Vec<PathBuf>>();
        thread::spawn(move || {
            deliver_in_batches(&receiver, &|changed| {
                let _ = batches.send(changed);
            });
        });

        let sender = thread::spawn(move || {
            for _ in 0..40 {
                let _ = paths.send(PathBuf::from("busy.log"));
                thread::sleep(Duration::from_millis(100));
            }
        });

        let first_batch = delivered.recv_timeout(MAX_BATCH_AGE + Duration::from_secs(1));

        assert_eq!(first_batch, Ok(vec![PathBuf::from("busy.log")]));
        sender.join().unwrap();
    }

    const WAIT_FOR_CHANGE: Duration = Duration::from_secs(5);
    /// Longer than the quiet period, so a batch that was going to be reported would have arrived.
    const WAIT_FOR_SILENCE: Duration = Duration::from_secs(1);

    fn start_reporting() -> (DebouncedWatcher, Receiver<Vec<PathBuf>>) {
        let (sender, batches) = mpsc::channel();
        let watcher = DebouncedWatcher::start(
            |_| true,
            move |changed_paths| {
                let _ = sender.send(changed_paths);
            },
        );
        (watcher, batches)
    }

    fn canonical_folder() -> (tempfile::TempDir, PathBuf) {
        let folder = tempfile::tempdir().unwrap();
        let path = dunce::canonicalize(folder.path()).unwrap();
        (folder, path)
    }

    fn assert_reports(batches: &Receiver<Vec<PathBuf>>, folder: &Path) {
        let batch = batches.recv_timeout(WAIT_FOR_CHANGE).unwrap();
        assert!(
            batch.iter().any(|path| path.starts_with(folder)),
            "{batch:?}"
        );
    }

    fn wait_until(condition: impl Fn() -> bool) -> bool {
        let started = Instant::now();
        while started.elapsed() < WAIT_FOR_CHANGE {
            if condition() {
                return true;
            }
            thread::sleep(Duration::from_millis(20));
        }
        condition()
    }

    #[test]
    fn a_watcher_with_nothing_watched_is_not_running() {
        let (watcher, _batches) = start_reporting();
        let (_folder, path) = canonical_folder();

        assert!(!watcher.is_running());
        watcher.watch_folders(&BTreeSet::from([path]));
        assert!(watcher.is_running());
        watcher.watch_folders(&BTreeSet::new());
        assert!(!watcher.is_running());
    }

    #[test]
    fn a_folder_that_cannot_be_watched_leaves_the_watcher_stopped() {
        let (watcher, _batches) = start_reporting();
        let missing = std::env::temp_dir().join("mdx-no-such-folder-to-watch");

        watcher.watch_folders(&BTreeSet::from([missing.clone()]));

        assert!(!watcher.is_watching(&missing));
        assert!(!watcher.is_running());
    }

    #[test]
    fn watching_again_after_stopping_reports_changes() {
        let (watcher, batches) = start_reporting();
        let (_folder, path) = canonical_folder();
        let folders = BTreeSet::from([path.clone()]);
        watcher.watch_folders(&folders);
        watcher.watch_folders(&BTreeSet::new());

        watcher.watch_folders(&folders);
        fs::write(path.join("again.md"), "# Again").unwrap();

        assert_reports(&batches, &path);
    }

    #[test]
    fn adding_a_folder_keeps_reporting_the_folders_already_watched() {
        let (watcher, batches) = start_reporting();
        let (_first, first_path) = canonical_folder();
        let (_second, second_path) = canonical_folder();
        watcher.watch_folders(&BTreeSet::from([first_path.clone()]));

        watcher.watch_folders(&BTreeSet::from([first_path.clone(), second_path]));
        fs::write(first_path.join("kept.md"), "# Kept").unwrap();

        assert_reports(&batches, &first_path);
    }

    #[test]
    fn a_change_waiting_for_its_batch_is_not_reported_after_unwatching() {
        let (watcher, batches) = start_reporting();
        let (_folder, path) = canonical_folder();
        watcher.watch_folders(&BTreeSet::from([path.clone()]));

        fs::write(path.join("late.md"), "# Late").unwrap();
        // Long enough for the event to arrive, well inside the quiet period.
        std::thread::sleep(std::time::Duration::from_millis(100));
        watcher.watch_folders(&BTreeSet::new());

        assert_eq!(
            batches.recv_timeout(WAIT_FOR_SILENCE),
            Err(RecvTimeoutError::Timeout)
        );
    }

    #[test]
    fn stopping_ends_the_delivery_thread() {
        let (watcher, _batches) = start_reporting();
        let (_folder, path) = canonical_folder();
        watcher.watch_folders(&BTreeSet::from([path]));
        assert_eq!(watcher.delivery_threads(), 1);

        watcher.watch_folders(&BTreeSet::new());

        assert!(wait_until(|| watcher.delivery_threads() == 0));
    }

    /// The app's delivery takes the window watch sets' lock, which a window holds while it changes
    /// what is watched.
    #[test]
    fn stopping_while_a_delivery_waits_for_the_window_state_does_not_deadlock() {
        let window_state = Arc::new(Mutex::new(()));
        let (entered, delivery_entered) = mpsc::channel();
        let delivery_state = Arc::clone(&window_state);
        let watcher = Arc::new(DebouncedWatcher::start(
            |_| true,
            move |_| {
                let _ = entered.send(());
                drop(lock(&delivery_state));
            },
        ));
        let (_folder, path) = canonical_folder();
        let held_state = lock(&window_state);
        watcher.watch_folders(&BTreeSet::from([path.clone()]));
        fs::write(path.join("busy.md"), "# Busy").unwrap();
        delivery_entered.recv_timeout(WAIT_FOR_CHANGE).unwrap();

        let (stopped, stop_finished) = mpsc::channel();
        let stopping_watcher = Arc::clone(&watcher);
        thread::spawn(move || {
            stopping_watcher.watch_folders(&BTreeSet::new());
            let _ = stopped.send(());
        });

        assert_eq!(stop_finished.recv_timeout(WAIT_FOR_CHANGE), Ok(()));
        drop(held_state);
        assert!(wait_until(|| watcher.delivery_threads() == 0));
    }

    #[test]
    fn a_delivery_that_unwatches_everything_does_not_deadlock() {
        let watcher_slot: Arc<OnceLock<Weak<DebouncedWatcher>>> = Arc::new(OnceLock::new());
        let (unwatched, delivery_unwatched) = mpsc::channel();
        let delivery_slot = Arc::clone(&watcher_slot);
        let watcher = Arc::new(DebouncedWatcher::start(
            |_| true,
            move |_| {
                if let Some(watcher) = delivery_slot.get().and_then(Weak::upgrade) {
                    watcher.watch_folders(&BTreeSet::new());
                }
                let _ = unwatched.send(());
            },
        ));
        watcher_slot.set(Arc::downgrade(&watcher)).unwrap();
        let (_folder, path) = canonical_folder();
        watcher.watch_folders(&BTreeSet::from([path.clone()]));

        fs::write(path.join("closing.md"), "# Closing").unwrap();

        assert_eq!(delivery_unwatched.recv_timeout(WAIT_FOR_CHANGE), Ok(()));
        assert!(!watcher.is_running());
        assert!(wait_until(|| watcher.delivery_threads() == 0));
    }
}
