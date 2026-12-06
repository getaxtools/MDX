use serde::Serialize;
use tauri::{AppHandle, State};

use crate::storage::AppStateStore;
use crate::ui_test_identity::is_ui_test_identity;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub data_folder: String,
    pub allows_planned_kind_preview: bool,
}

#[tauri::command]
pub fn get_app_info(app: AppHandle, store: State<'_, AppStateStore>) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        data_folder: store.folder().display().to_string(),
        allows_planned_kind_preview: allows_planned_kind_preview(&app.config().identifier),
    }
}

/// Only the UI test app lets planned workspace kinds be chosen, so their switching can be tested.
fn allows_planned_kind_preview(identifier: &str) -> bool {
    cfg!(feature = "webdriver") && is_ui_test_identity(identifier)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ui_test_identity::UI_TEST_IDENTIFIER;

    #[test]
    fn the_preview_is_off_for_any_identity_but_the_ui_test_one() {
        assert!(!allows_planned_kind_preview("io.github.getaxtools.mdx"));
        assert_eq!(
            allows_planned_kind_preview(UI_TEST_IDENTIFIER),
            cfg!(feature = "webdriver")
        );
    }
}
