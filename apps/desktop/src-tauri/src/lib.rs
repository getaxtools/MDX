mod app_setup;
mod app_windows;
mod attachments;
#[cfg(windows)]
mod background_memory;
#[cfg(windows)]
mod browser_keys;
mod commands;
mod document_images;
mod documents;
mod live_reload;
mod main_window;
mod menu;
mod notes;
mod notes_index;
mod notes_location;
mod notes_transfer;
#[cfg_attr(
    not(test),
    expect(dead_code, reason = "the engine that fills it comes next")
)]
mod notes_vectors;
mod open_requests;
mod organisation_policies;
mod platform;
#[cfg(windows)]
mod protected_auto_lock;
mod protected_clipboard;
mod protected_idle_lock;
/// Public so a fuzz target outside the app can feed its parsers.
pub mod protected_notes;
mod remote_documents;
pub mod secrets;
mod spec_projects;
#[cfg(dev)]
mod startup_page;
mod storage;
pub mod ui_test_identity;
mod webview_arguments;

use std::sync::Arc;

use commands::remote_documents::OfflineCopies;
use documents::DocumentAccessList;
use remote_documents::RemoteRequests;
use storage::WorkspaceDatabase;
use tauri::{AppHandle, Builder, Manager, RunEvent, Wry};

pub fn run() {
    let context = tauri::generate_context!();
    // Before any plugin and any window: the single-instance plugin hands this copy's arguments to a
    // running copy with the same identifier, which would be the user's own.
    if let Err(refusal) = ui_test_identity::check_start(&context.config().identifier) {
        eprintln!("MDX could not start: {refusal}");
        std::process::exit(1);
    }
    let builder = with_plugins(Builder::default(), &context.config().identifier)
        .setup(|app| {
            main_window::create_main_window(app)?;
            app_setup::initialize(app)?;
            app_windows::restore_windows(app, &std::env::args().collect::<Vec<_>>());
            menu::install_main_menu(app)?;
            Ok(())
        })
        .on_menu_event(|app, event| menu::handle_menu_event(app, &event))
        .on_window_event(|window, event| {
            open_requests::handle_window_event(window, event);
            app_windows::handle_window_event(window, event);
        });

    let result =
        with_commands(with_startup_page_protocol(with_image_protocol(builder))).build(context);

    match result {
        Ok(app) => app.run(|app, event| {
            if matches!(event, RunEvent::Exit) {
                close_on_exit(app);
            }
        }),
        Err(error) => {
            eprintln!("MDX could not start: {error}");
            std::process::exit(1);
        }
    }
}

fn close_on_exit(app: &AppHandle) {
    commands::protected_notes::lock_every_section_on_quit(app);
    if let Some(database) = app.try_state::<WorkspaceDatabase>() {
        let _ = database.close();
    }
}

fn with_plugins(builder: Builder<Wry>, identifier: &str) -> Builder<Wry> {
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(
            |app, arguments, working_folder| {
                open_requests::forward_second_instance(app, &arguments, &working_folder);
            },
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init());
    #[cfg(windows)]
    let builder = builder
        .plugin(browser_keys::plugin())
        .plugin(background_memory::plugin());
    with_ui_test_driver(builder, identifier)
}

fn with_image_protocol(builder: Builder<Wry>) -> Builder<Wry> {
    builder.register_asynchronous_uri_scheme_protocol(
        document_images::IMAGE_PROTOCOL,
        |context, request, responder| {
            let Some(picture) = document_images::image_request_in(&request) else {
                responder.respond(document_images::refused_picture());
                return;
            };
            let app = context.app_handle().clone();
            let window = context.webview_label().to_owned();
            if document_images::web_key_of(&picture.document).is_some() {
                let offline = app.state::<OfflineCopies>();
                let access = document_images::WebImageAccess {
                    cache: Arc::clone(&offline.cache),
                    requests: Arc::clone(&app.state::<Arc<RemoteRequests>>()),
                    are_remote_images_blocked: offline.are_remote_images_blocked,
                };
                tauri::async_runtime::spawn(async move {
                    let answer = document_images::serve_web_image(
                        &picture.document,
                        &picture.source,
                        &window,
                        &access,
                    )
                    .await;
                    responder.respond(answer);
                });
                return;
            }
            let access = Arc::clone(&app.state::<Arc<DocumentAccessList>>());
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(document_images::serve_image(&picture, &access));
            });
        },
    )
}

#[cfg(dev)]
fn with_startup_page_protocol(builder: Builder<Wry>) -> Builder<Wry> {
    builder
        .register_uri_scheme_protocol(startup_page::STARTUP_PAGE_PROTOCOL, |_context, request| {
            startup_page::serve_startup_page(&request)
        })
}

#[cfg(not(dev))]
fn with_startup_page_protocol(builder: Builder<Wry>) -> Builder<Wry> {
    builder
}

#[expect(
    clippy::too_many_lines,
    reason = "one line per command, and Tauri takes them all in one list"
)]
fn with_commands(builder: Builder<Wry>) -> Builder<Wry> {
    builder.invoke_handler(tauri::generate_handler![
        commands::attachments::save_attachment,
        commands::attachments::add_picture_files,
        commands::clipboard::read_clipboard_text,
        commands::documents::open_document,
        commands::documents::pick_documents,
        commands::documents::check_path_statuses,
        commands::documents::read_modified_time,
        commands::documents::take_startup_documents,
        commands::documents::save_document_as,
        commands::document_saving::save_document,
        commands::document_export::export_document,
        commands::favourites_file::export_favourites,
        commands::favourites_file::import_favourites,
        commands::app_state::load_app_state,
        commands::app_state::save_app_state,
        commands::app_state::remove_app_state_backups,
        commands::app_state::grant_app_state_access,
        commands::workspaces::import_legacy_state,
        commands::workspaces::clear_workspaces,
        commands::jump_list::show_jump_list_workspaces,
        commands::workspaces::grant_workspace_access,
        commands::workspace_file::pick_workspace_export_place,
        commands::workspace_file::write_workspace_export,
        commands::workspace_file::open_workspace_file,
        commands::workspace_file::take_startup_workspace_file,
        commands::notes_location::known_folders,
        commands::notes_location::prepare_notes_location,
        commands::notes_location::check_notes_location,
        commands::notes_location::inspect_notes_folder,
        commands::notes_location::locate_notes_location,
        commands::notes_move::plan_notes_move,
        commands::notes_move::run_notes_move,
        commands::notes_move::stop_notes_move,
        commands::notes_move::cancel_notes_move,
        commands::notes_move::switch_notes_move,
        commands::notes_move::finish_notes_move_switch,
        commands::notes_move::unfinished_notes_moves,
        commands::notes_move::keep_old_notes_copy,
        commands::notes_move::remove_old_notes_copy,
        commands::notes_move::clear_notes_moves,
        commands::notes::create_note,
        commands::notes::create_note_in_folder,
        commands::notes::rename_note,
        commands::notes::move_note,
        commands::notes::delete_note,
        commands::notes::list_note_trash,
        commands::notes::restore_note,
        commands::notes::empty_note_trash,
        commands::notes::apply_note_link_updates,
        commands::notes_transfer::pick_notes_import_folder,
        commands::notes_transfer::import_notes_folder,
        commands::notes_transfer::cancel_notes_import,
        commands::notes_transfer::pick_notes_export_folder,
        commands::notes_transfer::export_notes_to_folder,
        commands::notes_index::show_notes_index,
        commands::notes_index::hide_notes_index,
        commands::notes_index::refresh_notes_index,
        commands::notes_index::clear_notes_indexes,
        commands::notes_index::search_notes,
        commands::notes_index::note_backlinks,
        commands::notes_index::note_tags,
        commands::notes_index::note_suggestions,
        commands::notes_index::note_headings,
        commands::notes_index::plan_note_link_updates,
        commands::protected_notes::protected_status,
        commands::protected_notes::protected_set_up,
        commands::protected_notes::protected_unlock,
        commands::protected_notes::protected_unlock_with_recovery,
        commands::protected_notes::protected_unlock_on_this_pc,
        commands::protected_notes::protected_forget_this_pc,
        commands::protected_notes::protected_lock,
        commands::protected_notes::protected_accept_folder,
        commands::protected_notes::protected_lock_all,
        commands::protected_notes::protected_note_input,
        commands::protected_notes::protected_set_idle_lock_time,
        protected_clipboard::protected_copy_text,
        commands::protected_lock_requests::protected_save_before_lock,
        commands::protected_lock_requests::protected_answer_lock_request,
        commands::protected_notes::protected_list,
        commands::protected_notes::protected_create,
        commands::protected_notes::protected_open,
        commands::protected_notes::protected_save,
        commands::protected_notes::protected_change_password,
        commands::protected_notes::protected_continue_reencryption,
        commands::protected_notes::protected_finish_reencryption,
        commands::protected_notes::protected_new_recovery_key,
        commands::protected_notes::protected_move_in,
        commands::protected_notes::protected_move_out,
        commands::protected_notes::attachments::protected_add_attachment,
        commands::protected_notes::attachments::protected_open_attachment,
        commands::protected_notes::section_backups::protected_back_up,
        commands::protected_notes::section_backups::protected_restore,
        commands::spec_projects::scan_spec_project,
        commands::spec_projects::read_spec_project_file,
        commands::spec_project_link::follow_spec_project_link,
        commands::spec_projects::watch_spec_projects,
        commands::spec_projects::search_spec_project_documents,
        commands::workspaces::load_workspace_registry,
        commands::app_windows::open_new_window,
        commands::app_windows::report_window_state,
        commands::app_windows::focus_window_showing,
        commands::app_windows::window_startup_workspace,
        commands::app_windows::take_startup_workspace_notice,
        commands::app_windows::close_cancelled,
        commands::app_windows::route_documents,
        commands::workspaces::load_workspace,
        commands::workspaces::save_workspace,
        commands::workspaces::delete_workspace,
        commands::workspaces::save_workspace_list,
        commands::workspaces::save_window_session,
        commands::workspaces::load_app_values,
        commands::workspaces::save_app_value,
        commands::app_info::get_app_info,
        commands::live_reload::watch_documents,
        commands::live_reload::watch_folders,
        commands::links::resolve_document_link,
        commands::links::inspect_document_link,
        commands::links::open_external_link,
        commands::remote_documents::fetch_remote_document,
        commands::remote_documents::cancel_remote_request,
        commands::remote_documents::take_startup_addresses,
        commands::remote_documents::are_web_documents_turned_off,
        commands::remote_cache::open_cached_remote_document,
        commands::remote_cache::remote_cache_size,
        commands::remote_cache::clear_remote_cache,
        commands::remote_cache::set_remote_cache_limit,
        commands::remote_cache::allow_remote_images,
        commands::remote_cache::save_remote_document_copy,
        commands::folders::pick_folder,
        commands::folders::list_folder_contents,
        commands::document_search::find_folder_documents,
        commands::folder_text_search::search_folder_documents,
        commands::file_manager::reveal_in_file_manager,
        commands::file_manager::open_language_settings,
        commands::window::toggle_full_screen,
        commands::window::set_window_title,
        commands::window::set_window_excluded_from_capture,
        menu::update_view_menu,
        menu::update_menu_language,
        menu::update_menu_shortcuts,
        menu::recent_files_menu::update_recent_menu,
    ])
}

/// The driver can remote-control the window, so it exists only in a build made for UI tests and named so.
#[cfg(feature = "webdriver")]
fn with_ui_test_driver(builder: Builder<Wry>, identifier: &str) -> Builder<Wry> {
    if ui_test_identity::is_ui_test_identity(identifier) {
        builder.plugin(tauri_plugin_wdio_webdriver::init())
    } else {
        builder
    }
}

#[cfg(not(feature = "webdriver"))]
fn with_ui_test_driver(builder: Builder<Wry>, _identifier: &str) -> Builder<Wry> {
    builder
}
