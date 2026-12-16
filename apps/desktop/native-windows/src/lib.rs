//! The Windows calls MDX - Markdown Explorer makes that need `unsafe` code, each behind a safe
//! function that reports failures as `std::io::Error` and never panics. The app crate itself
//! forbids `unsafe` code.

#[cfg(windows)]
mod clipboard;
#[cfg(windows)]
mod com_error;
#[cfg(windows)]
mod file_links;
#[cfg(windows)]
mod jump_list;
#[cfg(windows)]
mod private_clipboard;
#[cfg(windows)]
mod recycle_bin;
#[cfg(windows)]
mod registry;
#[cfg(windows)]
mod session_events;
#[cfg(windows)]
mod volumes;
#[cfg(windows)]
mod webview_settings;

#[cfg(windows)]
pub use clipboard::read_clipboard_text;
#[cfg(windows)]
pub use file_links::{delete_open_file, link_count_of};
#[cfg(windows)]
pub use jump_list::{JumpListEntry, JumpListOutcome, JumpListUpdate, show_jump_list_category};
#[cfg(windows)]
pub use private_clipboard::{ClipboardCopy, clear_clipboard_if_still, copy_text_outside_history};
#[cfg(windows)]
pub use recycle_bin::move_to_recycle_bin;
#[cfg(windows)]
pub use registry::{RegistryRoot, count_registry_values, read_registry_number, read_registry_text};
#[cfg(windows)]
pub use session_events::{ShellEvent, ShellEventWatcher, watch_shell_events};
#[cfg(windows)]
pub use volumes::{is_network_drive, volume_name_of};
#[cfg(windows)]
pub use webview_settings::{MemoryUsageTarget, set_memory_usage_target, turn_off_browser_keys};
