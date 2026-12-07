use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::documents::DocumentAccessList;
use crate::open_requests::restore_saved_paths;
use crate::remote_documents::RemoteCache;
use crate::storage::{AppStateError, AppStateStore, WorkspaceDatabase, saved_document_paths};

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "camelCase")]
pub enum AppStateCommandError {
    InvalidState,
    StorageUnavailable,
}

impl From<AppStateError> for AppStateCommandError {
    fn from(error: AppStateError) -> Self {
        match error {
            AppStateError::InvalidJson | AppStateError::TooLarge => Self::InvalidState,
            AppStateError::Storage(_) => Self::StorageUnavailable,
        }
    }
}

#[tauri::command]
pub fn load_app_state(
    store: State<'_, AppStateStore>,
) -> Result<Option<String>, AppStateCommandError> {
    Ok(store.load()?)
}

#[tauri::command]
pub fn save_app_state(
    state_json: String,
    store: State<'_, AppStateStore>,
) -> Result<(), AppStateCommandError> {
    Ok(store.save(&state_json)?)
}

/// Used only while the earlier state file stands in for the workspace database.
#[tauri::command]
pub fn grant_app_state_access(
    store: State<'_, AppStateStore>,
    database: State<'_, WorkspaceDatabase>,
    access: State<'_, Arc<DocumentAccessList>>,
) -> Result<(), AppStateCommandError> {
    grant_saved_app_state_paths(&store, &database, &access)
}

/// Without the database no place counts as granted before, so nothing is granted.
fn grant_saved_app_state_paths(
    store: &AppStateStore,
    database: &WorkspaceDatabase,
    access: &DocumentAccessList,
) -> Result<(), AppStateCommandError> {
    remember_places_of_earlier_version(store, database);
    if let Some(saved) = store.load()? {
        let granted_before = database.granted_places().unwrap_or_default();
        restore_saved_paths(&saved, &granted_before, access);
    }
    Ok(())
}

/// Every start granted the paths a version without granted places saved, so they count as the user's
/// grants, once: after that, or once this version saved the file, it is not read here again.
pub fn remember_places_of_earlier_version(store: &AppStateStore, database: &WorkspaceDatabase) {
    if let Ok(Some(saved)) = store.load_as_an_earlier_version_left_it() {
        let places = saved_document_paths(&saved).granted_places();
        if database.remember_granted_places(&places).is_ok() {
            let _ = store.stop_trusting_the_earlier_state();
        }
    }
}

/// Runs off the main thread, as removing many offline copies can take a while.
#[tauri::command]
pub async fn remove_app_state_backups(app: AppHandle) -> Result<(), AppStateCommandError> {
    tauri::async_runtime::spawn_blocking(move || {
        remove_backups_and_upgrade_copies(
            &app.state::<AppStateStore>(),
            &app.state::<WorkspaceDatabase>(),
            &app.state::<Arc<RemoteCache>>(),
        )
    })
    .await
    .map_err(|_| AppStateCommandError::StorageUnavailable)?
}

/// Clear All Data reaches this even when the workspace database cannot open, so the copies kept
/// before its upgrades and the offline copies of web documents are removed here, whether or not
/// every backup could be removed.
fn remove_backups_and_upgrade_copies(
    store: &AppStateStore,
    database: &WorkspaceDatabase,
    remote_cache: &RemoteCache,
) -> Result<(), AppStateCommandError> {
    let distrusted = store
        .stop_trusting_the_earlier_state()
        .map_err(AppStateCommandError::from);
    let backups_removed = store.remove_backups().map_err(AppStateCommandError::from);
    let copies_removed = database
        .remove_upgrade_copies()
        .map_err(|_| AppStateCommandError::StorageUnavailable);
    let web_copies_removed = remote_cache
        .clear()
        .map(drop)
        .map_err(|_| AppStateCommandError::StorageUnavailable);
    distrusted
        .and(backups_removed)
        .and(copies_removed)
        .and(web_copies_removed)
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;
    use crate::documents::{GrantedPlace, decode_document_bytes, locate_document};
    use crate::remote_documents::{
        CacheLimit, CacheRules, CopyToStore, FetchedDocument, RemoteCacheError, Validators,
    };

    #[test]
    fn a_path_this_version_saved_in_the_state_file_is_not_granted_unless_granted_before() {
        let (data, elsewhere) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let store = AppStateStore::new(data.path());
        let saved = serde_json::json!({
            "schemaVersion": 1,
            "explorerFolders": [{ "displayPath": elsewhere.path() }]
        });
        store.save(&saved.to_string()).unwrap();
        let access = DocumentAccessList::default();

        grant_saved_app_state_paths(&store, &WorkspaceDatabase::new(data.path()), &access).unwrap();

        let folder = locate_document(elsewhere.path()).unwrap();
        assert!(!access.is_folder_allowed(&folder));
    }

    #[test]
    fn the_state_file_an_earlier_version_left_is_granted_again() {
        let (data, specs) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let saved = serde_json::json!({
            "schemaVersion": 1,
            "explorerFolders": [{ "displayPath": specs.path() }]
        });
        std::fs::write(data.path().join("app-state.json"), saved.to_string()).unwrap();
        let access = DocumentAccessList::default();

        grant_saved_app_state_paths(
            &AppStateStore::new(data.path()),
            &WorkspaceDatabase::new(data.path()),
            &access,
        )
        .unwrap();

        let folder = locate_document(specs.path()).unwrap();
        assert!(access.is_folder_allowed(&folder));
    }

    #[test]
    fn the_earlier_state_is_trusted_once_and_never_after_clear_all_data() {
        let [once, cleared] = [(); 2].map(|()| tempfile::tempdir().unwrap());
        for data in [&once, &cleared] {
            std::fs::write(data.path().join("app-state.json"), r#"{"schemaVersion":1}"#).unwrap();
        }
        let once_store = AppStateStore::new(once.path());
        let cleared_store = AppStateStore::new(cleared.path());

        remember_places_of_earlier_version(&once_store, &WorkspaceDatabase::new(once.path()));
        remove_backups_and_upgrade_copies(
            &cleared_store,
            &WorkspaceDatabase::new(cleared.path()),
            &RemoteCache::new(&cleared.path().join("remote")),
        )
        .unwrap();

        assert_eq!(once_store.load_as_an_earlier_version_left_it(), Ok(None));
        assert_eq!(cleared_store.load_as_an_earlier_version_left_it(), Ok(None));
    }

    #[test]
    fn the_folders_of_a_0_8_1_data_folder_count_as_granted_before() {
        let profile = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../tests/fixtures/profiles/0.8.1/app-state.json");
        let data = tempfile::tempdir().unwrap();
        std::fs::copy(profile, data.path().join("app-state.json")).unwrap();
        let database = WorkspaceDatabase::new(data.path());

        remember_places_of_earlier_version(&AppStateStore::new(data.path()), &database);

        let mut places = database.granted_places().unwrap();
        places.sort_by(|first, second| first.path.cmp(&second.path));
        let documents = std::path::Path::new(r"C:\Users\tester\Documents");
        assert_eq!(
            places,
            [
                GrantedPlace::folder(&documents.join("Guides")),
                GrantedPlace::folder(&documents.join("Projects"))
            ]
        );
    }

    #[test]
    fn reports_invalid_or_oversized_state_as_invalid() {
        assert_eq!(
            AppStateCommandError::from(AppStateError::InvalidJson),
            AppStateCommandError::InvalidState
        );
        assert_eq!(
            AppStateCommandError::from(AppStateError::TooLarge),
            AppStateCommandError::InvalidState
        );
    }

    #[test]
    fn reports_file_system_failures_as_storage_unavailable() {
        let error = AppStateError::Storage("disk full".to_owned());

        assert_eq!(
            AppStateCommandError::from(error),
            AppStateCommandError::StorageUnavailable
        );
    }

    #[test]
    fn upgrade_copies_are_removed_when_a_backup_cannot_be_removed() {
        let folder = tempfile::tempdir().unwrap();
        let copy_path = folder.path().join("mdx.before-0.1.0-schema-1.db");
        std::fs::write(&copy_path, "copy").unwrap();
        std::fs::create_dir(folder.path().join("app-state.corrupt.json")).unwrap();

        let result = remove_backups_and_upgrade_copies(
            &AppStateStore::new(folder.path()),
            &WorkspaceDatabase::new(folder.path()),
            &RemoteCache::new(&folder.path().join("remote")),
        );

        assert_eq!(result, Err(AppStateCommandError::StorageUnavailable));
        assert!(!copy_path.exists());
    }

    fn store_a_web_copy(cache: &RemoteCache, name: &str) {
        let bytes = format!("# {name}\n").into_bytes();
        let address = format!("https://example.org/{name}.md");
        let document = FetchedDocument {
            final_address: address.clone(),
            decoded: decode_document_bytes(&bytes),
            bytes,
            validators: Validators::default(),
        };
        let copy = CopyToStore {
            key: &address,
            document: &document,
            fetched_at_ms: 0,
            clear_count_at_fetch: 0,
        };
        let rules = CacheRules {
            limit: CacheLimit::default(),
            open_tab_keys: &HashSet::new(),
        };
        cache.store(&copy, &rules).unwrap();
    }

    #[test]
    fn clear_all_data_removing_every_entry_of_the_offline_copies() {
        let data = tempfile::tempdir().unwrap();
        let cache_folder = data.path().join("Cache").join("remote");
        let cache = RemoteCache::new(&cache_folder);
        for name in ["first", "second", "third"] {
            store_a_web_copy(&cache, name);
        }

        remove_backups_and_upgrade_copies(
            &AppStateStore::new(data.path()),
            &WorkspaceDatabase::new(data.path()),
            &cache,
        )
        .unwrap();

        assert!(!cache_folder.exists());
        let restarted = RemoteCache::new(&cache_folder);
        assert_eq!(restarted.size().unwrap().copies, 0);
        assert_eq!(
            restarted.open("https://example.org/first.md"),
            Err(RemoteCacheError::NotStored)
        );
    }

    #[test]
    fn clear_all_data_removes_the_offline_copies_when_a_backup_cannot_be_removed() {
        let data = tempfile::tempdir().unwrap();
        std::fs::create_dir(data.path().join("app-state.corrupt.json")).unwrap();
        let cache = RemoteCache::new(&data.path().join("Cache").join("remote"));
        store_a_web_copy(&cache, "first");

        let result = remove_backups_and_upgrade_copies(
            &AppStateStore::new(data.path()),
            &WorkspaceDatabase::new(data.path()),
            &cache,
        );

        assert_eq!(result, Err(AppStateCommandError::StorageUnavailable));
        assert_eq!(cache.size().unwrap().copies, 0);
    }
}
