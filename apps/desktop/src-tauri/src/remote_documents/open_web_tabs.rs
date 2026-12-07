use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, PoisonError};

/// The most web tabs kept for one window; a window that reports more keeps the first ones.
pub const MAX_OPEN_WEB_TABS: usize = 200;

/// The web documents open in each window, so a new offline copy never pushes out the copy of a tab
/// that is open in any window.
#[derive(Default)]
pub struct OpenWebTabs {
    by_window: Mutex<HashMap<String, HashSet<String>>>,
}

impl OpenWebTabs {
    /// Replaces what the window reported before.
    pub fn report(&self, window: &str, keys: HashSet<String>) {
        self.by_window().insert(window.to_owned(), keys);
    }

    /// Adds a tab the window opened from its offline copy, while the window's set has room.
    pub fn add(&self, window: &str, key: &str) {
        let mut by_window = self.by_window();
        let keys = by_window.entry(window.to_owned()).or_default();
        if keys.len() < MAX_OPEN_WEB_TABS {
            keys.insert(key.to_owned());
        }
    }

    pub fn open_anywhere(&self) -> HashSet<String> {
        self.by_window().values().flatten().cloned().collect()
    }

    pub fn forget_window(&self, window: &str) {
        self.by_window().remove(window);
    }

    fn by_window(&self) -> std::sync::MutexGuard<'_, HashMap<String, HashSet<String>>> {
        self.by_window
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys(keys: &[&str]) -> HashSet<String> {
        keys.iter().map(|&key| key.to_owned()).collect()
    }

    #[test]
    fn answers_the_tabs_open_in_every_window() {
        let tabs = OpenWebTabs::default();
        tabs.report("main", keys(&["https://a.test/a.md"]));
        tabs.report("second", keys(&["https://b.test/b.md"]));

        let open = tabs.open_anywhere();

        assert_eq!(open, keys(&["https://a.test/a.md", "https://b.test/b.md"]));
    }

    #[test]
    fn a_new_report_replaces_the_window_s_last_one() {
        let tabs = OpenWebTabs::default();
        tabs.report("main", keys(&["https://a.test/a.md"]));

        tabs.report("main", keys(&["https://b.test/b.md"]));

        assert_eq!(tabs.open_anywhere(), keys(&["https://b.test/b.md"]));
    }

    #[test]
    fn a_closed_window_s_tabs_are_no_longer_kept() {
        let tabs = OpenWebTabs::default();
        tabs.report("second", keys(&["https://b.test/b.md"]));

        tabs.forget_window("second");

        assert_eq!(tabs.open_anywhere(), HashSet::new());
    }

    #[test]
    fn a_tab_opened_from_its_copy_is_added_until_the_window_is_full() {
        let tabs = OpenWebTabs::default();
        tabs.report("main", keys(&["https://a.test/a.md"]));
        tabs.add("main", "https://b.test/b.md");
        let full: HashSet<String> = (0..MAX_OPEN_WEB_TABS)
            .map(|number| format!("https://c.test/{number}.md"))
            .collect();
        tabs.report("second", full.clone());

        tabs.add("second", "https://d.test/d.md");

        let mut expected = full;
        expected.extend(keys(&["https://a.test/a.md", "https://b.test/b.md"]));
        assert_eq!(tabs.open_anywhere(), expected);
    }
}
