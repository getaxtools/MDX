use std::collections::HashMap;

const ENGLISH_CATALOG: &str = include_str!("../../../../../packages/i18n/locales/en.json");
/// The catalog keys the native menu shows. A translation the window sends for any other key is dropped,
/// so the window cannot reword text the app shows elsewhere, such as its own questions.
const MENU_KEY_PREFIXES: [&str; 5] = ["menu.", "workspaces.", "tabs.", "encoding.", "recentFiles."];
/// Menu items named by keys of their feature, listed one by one so the rest of it stays out.
const OTHER_MENU_KEYS: [&str; 2] = [
    "promptInjection.command.check",
    "promptInjection.hiddenCharacters.toggle",
];

pub struct MenuLabels(HashMap<String, String>);

impl MenuLabels {
    pub fn english() -> Self {
        Self(serde_json::from_str(ENGLISH_CATALOG).unwrap_or_default())
    }

    /// English labels replaced by the given translations of menu keys; other keys, and keys English
    /// does not have, are ignored.
    pub fn with_translations(translations: HashMap<String, String>) -> Self {
        let mut labels = Self::english();
        for (key, label) in translations {
            let is_menu_key = MENU_KEY_PREFIXES
                .iter()
                .any(|prefix| key.starts_with(prefix))
                || OTHER_MENU_KEYS.contains(&key.as_str());
            if is_menu_key
                && !label.is_empty()
                && let Some(english) = labels.0.get_mut(&key)
            {
                *english = label;
            }
        }
        labels
    }

    pub fn label(&self, key: &str) -> String {
        self.0.get(key).cloned().unwrap_or_else(|| key.to_owned())
    }

    /// Shows the shortcut in the menu without registering a native accelerator, which would
    /// fire the command a second time next to the window's own keyboard handling.
    pub fn label_with_shortcut(&self, key: &str, shortcut: &str) -> String {
        let label = self.label(key);
        if cfg!(windows) {
            format!("{label}\t{}", without_access_keys(shortcut))
        } else {
            label
        }
    }

    /// Labels set directly, for tests of text the app words from the catalog.
    #[cfg(test)]
    pub fn with_catalog_entries(entries: &[(&str, &str)]) -> Self {
        let mut labels = Self::english();
        for (key, label) in entries {
            labels.0.insert((*key).to_owned(), (*label).to_owned());
        }
        labels
    }

    #[cfg(test)]
    pub fn has(&self, key: &str) -> bool {
        self.0.contains_key(key)
    }
}

/// Windows menus treat `&` as an access-key marker, so a literal one is doubled.
pub(super) fn without_access_keys(text: &str) -> String {
    text.replace('&', "&&")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_labels_from_the_english_catalog() {
        let labels = MenuLabels::english();

        assert_eq!(labels.label("menu.file"), "File");
    }

    #[test]
    fn uses_translations_and_keeps_english_for_missing_or_empty_ones() {
        let labels = MenuLabels::with_translations(HashMap::from([
            ("menu.file".to_owned(), "फ़ाइल".to_owned()),
            ("menu.edit".to_owned(), String::new()),
            ("menu.invented".to_owned(), "Invented".to_owned()),
        ]));

        assert_eq!(labels.label("menu.file"), "फ़ाइल");
        assert_eq!(labels.label("menu.edit"), "Edit");
        assert!(!labels.has("menu.invented"));
    }

    #[test]
    fn keeps_english_for_keys_the_menu_does_not_show() {
        let labels = MenuLabels::with_translations(HashMap::from([
            (
                "specViewer.link.question.follow".to_owned(),
                "Cancel".to_owned(),
            ),
            ("encoding.reopen".to_owned(), "Rouvrir".to_owned()),
        ]));

        assert_eq!(
            labels.label("specViewer.link.question.follow"),
            "Follow the Link"
        );
        assert_eq!(labels.label("encoding.reopen"), "Rouvrir");
    }

    #[test]
    fn translates_the_prompt_injection_menu_items_but_not_other_prompt_injection_text() {
        let translations = HashMap::from([
            (
                "promptInjection.command.check".to_owned(),
                "Pruefen".to_owned(),
            ),
            (
                "promptInjection.hiddenCharacters.toggle".to_owned(),
                "Zeichen".to_owned(),
            ),
            (
                "promptInjection.severity.high".to_owned(),
                "Hoch".to_owned(),
            ),
        ]);

        let labels = MenuLabels::with_translations(translations);

        assert_eq!(labels.label("promptInjection.command.check"), "Pruefen");
        assert_eq!(
            labels.label("promptInjection.hiddenCharacters.toggle"),
            "Zeichen"
        );
        assert_eq!(labels.label("promptInjection.severity.high"), "High");
    }

    #[test]
    fn falls_back_to_the_key_for_an_unknown_label() {
        assert_eq!(MenuLabels::english().label("menu.unknown"), "menu.unknown");
    }

    #[cfg(windows)]
    #[test]
    fn shows_the_shortcut_after_a_tab_on_windows() {
        let label = MenuLabels::english().label_with_shortcut("menu.file.closeTab", "Ctrl+W");

        assert_eq!(label, "Close Tab\tCtrl+W");
    }

    #[cfg(windows)]
    #[test]
    fn shows_an_ampersand_in_the_shortcut_as_a_key_on_windows() {
        let label = MenuLabels::english().label_with_shortcut("menu.file.closeTab", "Ctrl+Shift+&");

        assert_eq!(label, "Close Tab\tCtrl+Shift+&&");
    }
}
