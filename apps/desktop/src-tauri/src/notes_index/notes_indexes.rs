use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;

use rusqlite::{Connection, OpenFlags};
use serde::Serialize;

use super::excluded_paths::ExcludedPaths;
use super::index_build::{BuildProgress, DiskNoteFolder, NoteChange, reconcile_index};
use super::index_store::{
    IndexError, IndexOpening, NotesIndex, erase_note, index_file_path, remove_index_files_in,
};
use crate::notes_vectors::remove_vector_caches_in;

use super::link_updates::{LinkUpdatePlan, NoteMove, plan_link_updates};
use super::note_links::{
    Backlink, NoteHeading, NoteSuggestion, TagCount, backlinks_of, headings_of_link_target,
    suggest_notes, tag_counts,
};
use super::note_search::{NoteSearchResults, parse_query, search_notes};
use crate::live_reload::NotesFolderWatcher;

/// How far the shown workspace's index is, for the search view.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexStatus {
    pub location_id: String,
    pub indexed: usize,
    pub to_index: usize,
    pub is_building: bool,
    /// The index file was from another version or unreadable, so it was built again.
    pub was_rebuilt: bool,
    /// False when the location reports no changes, so the window asks for a reconcile on focus.
    pub is_watched: bool,
}

impl IndexStatus {
    fn building(location_id: &str, opening: IndexOpening, is_watched: bool) -> Self {
        Self {
            location_id: location_id.to_owned(),
            is_building: true,
            was_rebuilt: matches!(opening, IndexOpening::Rebuilt(_)),
            is_watched,
            ..Self::default()
        }
    }
}

/// What the index tells the window: how far it is, and which notes changed in a reconcile.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IndexEvent {
    Status(IndexStatus),
    Changes {
        location_id: String,
        changes: Vec<NoteChange>,
    },
}

/// A Notes location to show: its folder, the id of its index and the paths its index never reads.
pub struct NotesLocationToShow {
    pub root: PathBuf,
    pub location_id: String,
    pub excluded: ExcludedPaths,
}

/// The windows showing a location; its events go to them only.
type ShowingWindows = Arc<Mutex<BTreeSet<String>>>;

struct ShownLocation {
    windows: ShowingWindows,
    root: PathBuf,
    excluded: ExcludedPaths,
    stop: Arc<AtomicBool>,
    reconcile_requests: Sender<()>,
    _watcher: NotesFolderWatcher,
    thread: thread::JoinHandle<()>,
}

/// The notes index of each Notes location a window shows: opened when a window shows it, reconciled
/// in the background whenever its notes change, and stopped when no window shows it any more.
pub struct NotesIndexes {
    index_folder: PathBuf,
    shown: Mutex<HashMap<String, ShownLocation>>,
}

impl NotesIndexes {
    pub fn new(index_folder: PathBuf) -> Self {
        Self {
            index_folder,
            shown: Mutex::new(HashMap::new()),
        }
    }

    /// Opens the location's index for the window, reconciles it with the folder and keeps it in step on
    /// a thread of its own. The window stops showing any other location; windows already showing this
    /// one keep it and hear the new reconcile too.
    pub fn show(
        &self,
        window_label: &str,
        location: NotesLocationToShow,
        report: impl Fn(IndexEvent, &[String]) + Send + 'static,
    ) -> Result<(), IndexError> {
        let mut shown = self.lock_shown();
        let windows = shown
            .remove(&location.location_id)
            .map(|earlier| {
                earlier.stop.store(true, Ordering::Relaxed);
                Arc::clone(&earlier.windows)
            })
            .unwrap_or_default();
        stop_unshown(&mut shown, window_label);
        let location_id = location.location_id.clone();
        let started = start_location(&self.index_folder, location, Arc::clone(&windows), report)?;
        lock(&windows).insert(window_label.to_owned());
        shown.insert(location_id, started);
        Ok(())
    }

    /// The window shows no location any more; a location no window shows stops, and its thread ends
    /// once its current batch is written.
    pub fn hide(&self, window_label: &str) {
        stop_unshown(&mut self.lock_shown(), window_label);
    }

    /// Removes every notes index and the vector cache beside it, for Clear All Data; the notes
    /// themselves are never touched. The shown indexes are closed first, so their files can be
    /// deleted; the count of notes indexes removed is returned.
    pub fn clear_all(&self) -> Result<usize, IndexError> {
        let threads: Vec<_> = self
            .lock_shown()
            .drain()
            .map(|(_, location)| {
                location.stop.store(true, Ordering::Relaxed);
                location.thread
            })
            .collect();
        for thread in threads {
            let _ = thread.join();
        }
        let removed = remove_index_files_in(&self.index_folder)?;
        remove_vector_caches_in(&self.index_folder)?;
        Ok(removed)
    }

    /// The ids of the shown locations whose folder this is.
    pub fn shown_at(&self, root: &Path) -> Vec<String> {
        let root = dunce::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
        self.lock_shown()
            .iter()
            .filter(|(_, location)| location.root == root)
            .map(|(location_id, _)| location_id.clone())
            .collect()
    }

    /// Erases a note, by its path inside the location, from these locations' index files.
    pub fn erase_note(&self, location_ids: &[String], note_path: &str) -> Result<(), IndexError> {
        for location_id in location_ids {
            erase_note(&index_file_path(&self.index_folder, location_id), note_path)?;
        }
        Ok(())
    }

    /// Reconciles again, for a location that reports no changes, when the window gets the focus.
    pub fn refresh(&self, location_id: &str) {
        if let Some(location) = self.lock_shown().get(location_id) {
            let _ = location.reconcile_requests.send(());
        }
    }

    #[cfg(test)]
    /// The windows showing the location now.
    pub fn windows_showing(&self, location_id: &str) -> Vec<String> {
        self.lock_shown()
            .get(location_id)
            .map(|location| lock(&location.windows).iter().cloned().collect())
            .unwrap_or_default()
    }

    fn lock_shown(&self) -> std::sync::MutexGuard<'_, HashMap<String, ShownLocation>> {
        lock(&self.shown)
    }

    /// Searches the shown workspace's notes, beside a reconcile that may still run.
    pub fn search(
        &self,
        location_id: &str,
        query: &str,
    ) -> Result<Option<NoteSearchResults>, IndexError> {
        self.read(location_id, |connection, folder| {
            search_notes(connection, folder, &parse_query(query))
        })
    }

    pub fn backlinks(
        &self,
        location_id: &str,
        note_path: &str,
    ) -> Result<Option<Vec<Backlink>>, IndexError> {
        self.read(location_id, |connection, folder| {
            backlinks_of(connection, folder, note_path)
        })
    }

    pub fn tags(&self, location_id: &str) -> Result<Option<Vec<TagCount>>, IndexError> {
        self.read(location_id, |connection, _| tag_counts(connection))
    }

    pub fn suggestions(
        &self,
        location_id: &str,
        typed: &str,
        from_note: &str,
    ) -> Result<Option<Vec<NoteSuggestion>>, IndexError> {
        self.read(location_id, |connection, _| {
            suggest_notes(connection, typed, from_note)
        })
    }

    pub fn headings(
        &self,
        location_id: &str,
        target: &str,
        from_note: &str,
    ) -> Result<Option<Vec<NoteHeading>>, IndexError> {
        self.read(location_id, |connection, _| {
            headings_of_link_target(connection, target, from_note)
        })
    }

    /// The link edits a rename or move needs, planned after the note moved on disk.
    pub fn link_updates(
        &self,
        location_id: &str,
        moved: &NoteMove,
    ) -> Result<Option<LinkUpdatePlan>, IndexError> {
        self.read(location_id, |connection, folder| {
            plan_link_updates(connection, folder, moved)
        })
    }

    /// Reads the shown location's index through a connection of its own, so a reconcile never waits.
    fn read<Answer>(
        &self,
        location_id: &str,
        question: impl FnOnce(&Connection, &DiskNoteFolder) -> Result<Answer, IndexError>,
    ) -> Result<Option<Answer>, IndexError> {
        let Some(folder) = self.shown_folder(location_id) else {
            return Ok(None);
        };
        let connection = Connection::open_with_flags(
            index_file_path(&self.index_folder, location_id),
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        question(&connection, &folder).map(Some)
    }

    fn shown_folder(&self, location_id: &str) -> Option<DiskNoteFolder> {
        self.lock_shown()
            .get(location_id)
            .map(|location| DiskNoteFolder::new(location.root.clone(), location.excluded.clone()))
    }
}

fn lock<Value>(mutex: &Mutex<Value>) -> std::sync::MutexGuard<'_, Value> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Takes the window off every location and stops the locations no window shows any more.
fn stop_unshown(shown: &mut HashMap<String, ShownLocation>, window_label: &str) {
    shown.retain(|_, location| {
        let mut windows = lock(&location.windows);
        windows.remove(window_label);
        let is_shown = !windows.is_empty();
        if !is_shown {
            location.stop.store(true, Ordering::Relaxed);
        }
        is_shown
    });
}

fn start_location(
    index_folder: &Path,
    location: NotesLocationToShow,
    windows: ShowingWindows,
    report: impl Fn(IndexEvent, &[String]) + Send + 'static,
) -> Result<ShownLocation, IndexError> {
    let NotesLocationToShow {
        root,
        location_id,
        excluded,
    } = location;
    let root = dunce::canonicalize(&root).unwrap_or(root);
    let (index, opening) = NotesIndex::open(&index_file_path(index_folder, &location_id))?;
    let (reconcile_requests, requests) = mpsc::channel();
    let watcher_requests = reconcile_requests.clone();
    let watcher = NotesFolderWatcher::start(root.clone(), move || {
        let _ = watcher_requests.send(());
    });
    let stop = Arc::new(AtomicBool::new(false));
    let job = IndexJob {
        index,
        folder: DiskNoteFolder::new(root.clone(), excluded.clone()),
        stop: Arc::clone(&stop),
        status: IndexStatus::building(&location_id, opening, watcher.is_watching()),
    };
    let reporting_windows = Arc::clone(&windows);
    let thread = thread::Builder::new()
        .name("notes-index".to_owned())
        .spawn(move || {
            let report_to_windows = |event: IndexEvent| {
                let labels: Vec<String> = lock(&reporting_windows).iter().cloned().collect();
                report(event, &labels);
            };
            keep_in_step(job, &requests, &report_to_windows);
        })?;
    Ok(ShownLocation {
        windows,
        root,
        excluded,
        stop,
        reconcile_requests,
        _watcher: watcher,
        thread,
    })
}

/// The index of one shown location: the index it owns, the folder it reads and when to stop.
struct IndexJob {
    index: NotesIndex,
    folder: DiskNoteFolder,
    stop: Arc<AtomicBool>,
    status: IndexStatus,
}

/// Reconciles at once, then again after each batch of changes, until another workspace is shown.
fn keep_in_step(mut job: IndexJob, requests: &Receiver<()>, report: &dyn Fn(IndexEvent)) {
    loop {
        reconcile_once(&mut job, report);
        if job.stop.load(Ordering::Relaxed) || requests.recv().is_err() {
            return;
        }
        while requests.try_recv().is_ok() {}
        if job.stop.load(Ordering::Relaxed) {
            return;
        }
    }
}

fn reconcile_once(job: &mut IndexJob, report: &dyn Fn(IndexEvent)) {
    let status = IndexStatus {
        is_building: true,
        ..job.status.clone()
    };
    report(IndexEvent::Status(status.clone()));
    let mut on_progress = |progress: BuildProgress| {
        report(IndexEvent::Status(IndexStatus {
            indexed: progress.indexed,
            to_index: progress.to_index,
            ..status.clone()
        }));
    };
    let stop = Arc::clone(&job.stop);
    let outcome = reconcile_index(
        &mut job.index,
        &job.folder,
        &|| stop.load(Ordering::Relaxed),
        &mut on_progress,
    )
    .unwrap_or_default();
    if job.stop.load(Ordering::Relaxed) {
        return;
    }
    if !outcome.changes.is_empty() {
        report(IndexEvent::Changes {
            location_id: status.location_id.clone(),
            changes: outcome.changes,
        });
    }
    report(IndexEvent::Status(IndexStatus {
        indexed: outcome.indexed,
        to_index: outcome.indexed,
        is_building: false,
        ..status
    }));
    job.status.was_rebuilt = false;
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::mpsc::RecvTimeoutError;
    use std::time::Duration;

    use super::*;

    const WAIT: Duration = Duration::from_secs(10);

    fn show(indexes: &NotesIndexes, location: &std::path::Path) -> Receiver<IndexEvent> {
        show_excluding(indexes, location, &[])
    }

    fn show_excluding(
        indexes: &NotesIndexes,
        location: &std::path::Path,
        excluded: &[&str],
    ) -> Receiver<IndexEvent> {
        let (sender, receiver) = mpsc::channel();
        let excluded: Vec<String> = excluded.iter().map(|path| (*path).to_owned()).collect();
        let location = NotesLocationToShow {
            root: location.to_path_buf(),
            location_id: "location-1".to_owned(),
            excluded: ExcludedPaths::new(&excluded).unwrap(),
        };
        indexes
            .show("main", location, move |event, _| {
                let _ = sender.send(event);
            })
            .unwrap();
        receiver
    }

    fn location_with_a_private_note() -> tempfile::TempDir {
        let location = tempfile::tempdir().unwrap();
        fs::create_dir(location.path().join("Private")).unwrap();
        fs::write(
            location.path().join("Private").join("Review.md"),
            "# Review\n\nThe salary #pay\n",
        )
        .unwrap();
        fs::write(
            location.path().join("Plan.md"),
            "# Plan\n\nSee [[Review]].\n",
        )
        .unwrap();
        location
    }

    #[test]
    fn notes_under_an_excluded_path_never_reach_search_tags_links_or_suggestions() {
        let location = location_with_a_private_note();
        let index_folder = tempfile::tempdir().unwrap();
        let indexes = NotesIndexes::new(index_folder.path().to_path_buf());

        let finished = wait_until_built(&show_excluding(&indexes, location.path(), &["private"]));

        assert_eq!(finished.indexed, 1);
        assert!(
            indexes
                .search("location-1", "salary")
                .unwrap()
                .unwrap()
                .hits
                .is_empty()
        );
        assert!(indexes.tags("location-1").unwrap().unwrap().is_empty());
        assert!(
            indexes
                .suggestions("location-1", "rev", "Plan.md")
                .unwrap()
                .unwrap()
                .is_empty()
        );
    }

    fn location_with_a_protected_note() -> tempfile::TempDir {
        let location = tempfile::tempdir().unwrap();
        let section = location
            .path()
            .join(".mdx-notes")
            .join("protected")
            .join("notes");
        fs::create_dir_all(&section).unwrap();
        fs::write(
            section.join("Bank details.md"),
            "# Bank details\n\nAccount 4821 #bank, see [[Plan]].\n",
        )
        .unwrap();
        fs::write(
            location.path().join("Plan.md"),
            "# Plan\n\nBook the venue.\n",
        )
        .unwrap();
        location
    }

    #[test]
    fn notes_in_the_protected_section_never_reach_search_tags_or_backlinks() {
        let location = location_with_a_protected_note();
        let index_folder = tempfile::tempdir().unwrap();
        let indexes = NotesIndexes::new(index_folder.path().to_path_buf());

        let finished = wait_until_built(&show(&indexes, location.path()));

        assert_eq!(finished.indexed, 1);
        assert!(
            indexes
                .search("location-1", "4821")
                .unwrap()
                .unwrap()
                .hits
                .is_empty()
        );
        assert!(indexes.tags("location-1").unwrap().unwrap().is_empty());
        assert!(
            indexes
                .backlinks("location-1", "Plan.md")
                .unwrap()
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn no_link_suggestion_names_a_protected_note() {
        let location = location_with_a_protected_note();
        let index_folder = tempfile::tempdir().unwrap();
        let indexes = NotesIndexes::new(index_folder.path().to_path_buf());

        wait_until_built(&show(&indexes, location.path()));

        assert!(
            indexes
                .suggestions("location-1", "bank", "Plan.md")
                .unwrap()
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn a_newly_excluded_note_leaves_the_index() {
        let location = location_with_a_private_note();
        let index_folder = tempfile::tempdir().unwrap();
        let indexes = NotesIndexes::new(index_folder.path().to_path_buf());
        wait_until_built(&show(&indexes, location.path()));
        assert_eq!(
            indexes
                .search("location-1", "salary")
                .unwrap()
                .unwrap()
                .hits
                .len(),
            1
        );

        wait_until_built(&show_excluding(&indexes, location.path(), &["Private"]));

        assert!(
            indexes
                .search("location-1", "salary")
                .unwrap()
                .unwrap()
                .hits
                .is_empty()
        );
    }

    fn wait_until_built(events: &Receiver<IndexEvent>) -> IndexStatus {
        loop {
            match events.recv_timeout(WAIT).unwrap() {
                IndexEvent::Status(status) if !status.is_building => return status,
                _ => {}
            }
        }
    }

    #[test]
    fn showing_a_location_builds_its_index_and_search_finds_its_notes() {
        let location = tempfile::tempdir().unwrap();
        fs::write(
            location.path().join("Plan.md"),
            "# Plan\n\nBook the venue.\n",
        )
        .unwrap();
        let index_folder = tempfile::tempdir().unwrap();
        let indexes = NotesIndexes::new(index_folder.path().to_path_buf());

        let finished = wait_until_built(&show(&indexes, location.path()));
        let results = indexes.search("location-1", "venue").unwrap().unwrap();

        assert_eq!(finished.indexed, 1);
        assert!(finished.is_watched);
        assert_eq!(results.hits.len(), 1);
    }

    #[test]
    fn a_note_written_by_another_program_is_indexed_and_reported() {
        let location = tempfile::tempdir().unwrap();
        let index_folder = tempfile::tempdir().unwrap();
        let indexes = NotesIndexes::new(index_folder.path().to_path_buf());
        let events = show(&indexes, location.path());
        wait_until_built(&events);

        fs::write(
            location.path().join("Later.md"),
            "# Later\n\nWritten outside.\n",
        )
        .unwrap();

        let changes = loop {
            if let IndexEvent::Changes { changes, .. } = events.recv_timeout(WAIT).unwrap() {
                break changes;
            }
        };
        assert_eq!(
            changes.first().map(|change| change.path.as_str()),
            Some("Later.md")
        );
        wait_until_built(&events);
        assert_eq!(
            indexes
                .search("location-1", "outside")
                .unwrap()
                .unwrap()
                .hits
                .len(),
            1
        );
    }

    #[test]
    fn refresh_reconciles_again() {
        let location = tempfile::tempdir().unwrap();
        let index_folder = tempfile::tempdir().unwrap();
        let indexes = NotesIndexes::new(index_folder.path().to_path_buf());
        let events = show(&indexes, location.path());
        wait_until_built(&events);

        indexes.refresh("location-1");

        assert!(!wait_until_built(&events).is_building);
    }

    #[test]
    fn another_location_is_not_searched() {
        let location = tempfile::tempdir().unwrap();
        let index_folder = tempfile::tempdir().unwrap();
        let indexes = NotesIndexes::new(index_folder.path().to_path_buf());
        let _events = show(&indexes, location.path());

        assert_eq!(indexes.search("location-2", "venue").unwrap(), None);
        indexes.hide("main");
        assert_eq!(indexes.search("location-1", "venue").unwrap(), None);
    }

    fn show_in_window(
        indexes: &NotesIndexes,
        window_label: &str,
        location_id: &str,
        root: &Path,
    ) -> Receiver<Vec<String>> {
        let (sender, receiver) = mpsc::channel();
        let location = NotesLocationToShow {
            root: root.to_path_buf(),
            location_id: location_id.to_owned(),
            excluded: ExcludedPaths::new(&[]).unwrap(),
        };
        indexes
            .show(window_label, location, move |event, windows| {
                if matches!(event, IndexEvent::Status(ref status) if !status.is_building) {
                    let _ = sender.send(windows.to_vec());
                }
            })
            .unwrap();
        receiver
    }

    #[test]
    fn two_windows_on_different_notes_workspaces_keep_their_own_indexes() {
        let journal = tempfile::tempdir().unwrap();
        let handbook = tempfile::tempdir().unwrap();
        fs::write(journal.path().join("Day.md"), "# Day\n\nRain all day.\n").unwrap();
        fs::write(handbook.path().join("Rules.md"), "# Rules\n\nBe kind.\n").unwrap();
        let index_folder = tempfile::tempdir().unwrap();
        let indexes = NotesIndexes::new(index_folder.path().to_path_buf());

        let journal_events = show_in_window(&indexes, "main", "journal", journal.path());
        let handbook_events = show_in_window(&indexes, "window-2", "handbook", handbook.path());

        assert_eq!(journal_events.recv_timeout(WAIT).unwrap(), vec!["main"]);
        assert_eq!(
            handbook_events.recv_timeout(WAIT).unwrap(),
            vec!["window-2"]
        );
        assert_eq!(
            indexes
                .search("journal", "rain")
                .unwrap()
                .unwrap()
                .hits
                .len(),
            1
        );
        assert_eq!(
            indexes
                .search("handbook", "kind")
                .unwrap()
                .unwrap()
                .hits
                .len(),
            1
        );
        indexes.hide("window-2");
        assert_eq!(indexes.search("handbook", "kind").unwrap(), None);
        assert_eq!(indexes.windows_showing("journal"), vec!["main"]);
    }

    #[test]
    fn a_location_shown_in_two_windows_stays_until_both_hide_it() {
        let location = tempfile::tempdir().unwrap();
        let index_folder = tempfile::tempdir().unwrap();
        let indexes = NotesIndexes::new(index_folder.path().to_path_buf());
        let _first = show_in_window(&indexes, "main", "journal", location.path());
        let second = show_in_window(&indexes, "window-2", "journal", location.path());

        assert_eq!(second.recv_timeout(WAIT).unwrap(), vec!["main", "window-2"]);
        indexes.hide("main");
        assert_eq!(indexes.windows_showing("journal"), vec!["window-2"]);
        indexes.hide("window-2");
        assert!(indexes.windows_showing("journal").is_empty());
    }

    #[test]
    fn clearing_data_removes_the_cache_only() {
        let location = tempfile::tempdir().unwrap();
        fs::write(location.path().join("Plan.md"), "# Plan\n").unwrap();
        let index_folder = tempfile::tempdir().unwrap();
        fs::write(
            index_folder.path().join("other-location.notes-index"),
            b"old index",
        )
        .unwrap();
        fs::write(index_folder.path().join("readme.txt"), b"not an index").unwrap();
        let indexes = NotesIndexes::new(index_folder.path().to_path_buf());
        wait_until_built(&show(&indexes, location.path()));

        let removed = indexes.clear_all().unwrap();

        assert_eq!(removed, 2);
        assert!(index_folder.path().join("readme.txt").exists());
        assert!(!index_folder.path().join("location-1.notes-index").exists());
        assert_eq!(
            fs::read_to_string(location.path().join("Plan.md")).unwrap(),
            "# Plan\n"
        );
        assert_eq!(indexes.search("location-1", "plan").unwrap(), None);
    }

    #[test]
    fn clearing_data_removes_the_vector_caches_with_their_logs() {
        let location = tempfile::tempdir().unwrap();
        fs::write(location.path().join("Plan.md"), "# Plan\n").unwrap();
        let index_folder = tempfile::tempdir().unwrap();
        let vector_files = [
            "location-1.notes-vectors",
            "location-1.notes-vectors-wal",
            "location-1.notes-vectors-shm",
        ];
        for name in vector_files {
            fs::write(index_folder.path().join(name), b"vectors").unwrap();
        }
        let indexes = NotesIndexes::new(index_folder.path().to_path_buf());
        wait_until_built(&show(&indexes, location.path()));

        indexes.clear_all().unwrap();

        for name in vector_files {
            assert!(!index_folder.path().join(name).exists(), "{name}");
        }
        assert_eq!(
            fs::read_to_string(location.path().join("Plan.md")).unwrap(),
            "# Plan\n"
        );
    }

    #[test]
    fn clearing_data_reports_an_index_folder_that_cannot_be_listed() {
        let parent = tempfile::tempdir().unwrap();
        let not_a_folder = parent.path().join("notes-indexes");
        fs::write(&not_a_folder, b"a file, not a folder").unwrap();
        let indexes = NotesIndexes::new(not_a_folder);

        let result = indexes.clear_all();

        assert!(result.is_err());
    }

    #[test]
    fn clearing_data_before_any_index_was_built_succeeds() {
        let parent = tempfile::tempdir().unwrap();
        let indexes = NotesIndexes::new(parent.path().join("never-created"));

        let removed = indexes.clear_all().unwrap();

        assert_eq!(removed, 0);
    }

    /// The thread owns the only other end of the events channel, and the index with it, so the
    /// channel reporting disconnected is the thread having ended and dropped its connection. Waiting
    /// on the channel also needs no polling.
    fn wait_until_the_reporting_thread_ends(events: &Receiver<IndexEvent>) {
        loop {
            match events.recv_timeout(WAIT) {
                Ok(_) => {}
                Err(RecvTimeoutError::Disconnected) => return,
                Err(RecvTimeoutError::Timeout) => {
                    panic!("the index thread was still running after {WAIT:?}")
                }
            }
        }
    }

    #[test]
    fn stopping_the_notes_kind_ends_its_threads_and_closes_its_connections() {
        let location = tempfile::tempdir().unwrap();
        fs::write(
            location.path().join("Plan.md"),
            "# Plan\n\nBook the hall.\n",
        )
        .unwrap();
        let index_folder = tempfile::tempdir().unwrap();
        let indexes = NotesIndexes::new(index_folder.path().to_path_buf());
        let events = show(&indexes, location.path());
        wait_until_built(&events);

        indexes.hide("main");

        wait_until_the_reporting_thread_ends(&events);
        assert!(indexes.search("location-1", "hall").unwrap().is_none());
    }

    #[test]
    fn a_location_can_be_shown_again_after_it_was_hidden() {
        let location = tempfile::tempdir().unwrap();
        fs::write(
            location.path().join("Plan.md"),
            "# Plan\n\nBook the hall.\n",
        )
        .unwrap();
        let index_folder = tempfile::tempdir().unwrap();
        let indexes = NotesIndexes::new(index_folder.path().to_path_buf());
        let events = show(&indexes, location.path());
        wait_until_built(&events);
        indexes.hide("main");
        wait_until_the_reporting_thread_ends(&events);

        wait_until_built(&show(&indexes, location.path()));

        let found = indexes.search("location-1", "hall").unwrap().unwrap();
        assert_eq!(found.hits.len(), 1);
    }
}
