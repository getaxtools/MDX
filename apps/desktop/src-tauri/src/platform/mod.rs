mod jump_list;
mod recycle_bin;
#[cfg(windows)]
mod windows;

pub use jump_list::{JumpListLink, JumpListResult, show_jump_list_category};
pub use recycle_bin::{RecycleBin, SystemRecycleBin};
#[cfg(windows)]
pub use windows::{
    ClipboardCopy, CredentialManagerSecrets, clear_clipboard_if_still, copy_text_outside_history,
    is_cloud_only, is_locked_error_code, is_network_drive, is_network_error_code,
    read_clipboard_text,
};

/// Drive letters exist on Windows only.
#[cfg(not(windows))]
pub fn is_network_drive(_letter: u8) -> bool {
    false
}

/// The clipboard's text is read natively on Windows only so far.
#[cfg(not(windows))]
pub fn read_clipboard_text(_max_units: usize) -> std::io::Result<Option<String>> {
    Err(std::io::Error::from(std::io::ErrorKind::Unsupported))
}

/// Copying outside clipboard history is native on Windows only so far.
#[cfg(not(windows))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClipboardCopy;

#[cfg(not(windows))]
pub fn copy_text_outside_history(_text: &str) -> std::io::Result<ClipboardCopy> {
    Err(std::io::Error::from(std::io::ErrorKind::Unsupported))
}

#[cfg(not(windows))]
pub fn clear_clipboard_if_still(_copy: &ClipboardCopy) -> std::io::Result<bool> {
    Ok(false)
}

#[cfg(not(windows))]
pub fn is_network_error_code(_code: i32) -> bool {
    false
}

#[cfg(not(windows))]
pub fn is_locked_error_code(_code: i32) -> bool {
    false
}

#[cfg(not(windows))]
pub fn is_cloud_only(_metadata: &std::fs::Metadata) -> bool {
    false
}
