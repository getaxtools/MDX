use std::io;

use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL, ICoreWebView2_19, ICoreWebView2Controller,
    ICoreWebView2Settings3,
};
use windows::core::Interface;

use crate::com_error::io_error_of;

/// How much memory a webview should aim to keep.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MemoryUsageTarget {
    /// The webview's usual use, for a window the user can see.
    Normal,
    /// As little as it can, for a window nobody can see; scripts keep running.
    Low,
}

const fn level_of(target: MemoryUsageTarget) -> COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL {
    match target {
        MemoryUsageTarget::Normal => COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        MemoryUsageTarget::Low => COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
    }
}

/// Asks the webview to aim for `target`; the webview works towards it after the call returns. A
/// WebView2 runtime too old to know the setting is left as it is, without an error.
pub fn set_memory_usage_target(
    controller: &ICoreWebView2Controller,
    target: MemoryUsageTarget,
) -> io::Result<()> {
    // SAFETY: `controller` is a live COM interface the caller holds for the call; the webview it
    // returns is a new reference the `windows` wrapper releases when dropped.
    let webview = unsafe { controller.CoreWebView2() }.map_err(|error| io_error_of(&error))?;
    let Ok(webview) = webview.cast::<ICoreWebView2_19>() else {
        return Ok(());
    };
    // SAFETY: `webview` is a live interface for the call; the setter takes a plain enum value.
    unsafe { webview.SetMemoryUsageTargetLevel(level_of(target)) }
        .map_err(|error| io_error_of(&error))
}

/// Turns off the webview's own keys, such as printing, reload, find, zoom and the developer tools,
/// so only the app's shortcuts act; the page still receives every key.
pub fn turn_off_browser_keys(controller: &ICoreWebView2Controller) -> io::Result<()> {
    // SAFETY: `controller` is a live COM interface the caller holds for the call; each call
    // returns a new reference the `windows` wrappers release when dropped.
    let settings = unsafe {
        controller
            .CoreWebView2()
            .and_then(|webview| webview.Settings())
    }
    .map_err(|error| io_error_of(&error))?;
    let settings = settings
        .cast::<ICoreWebView2Settings3>()
        .map_err(|error| io_error_of(&error))?;
    // SAFETY: `settings` is a live interface for the call; the setter takes a plain flag.
    unsafe { settings.SetAreBrowserAcceleratorKeysEnabled(false) }
        .map_err(|error| io_error_of(&error))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_memory_usage_target_names_the_webview_level_of_the_same_meaning() {
        assert_eq!(
            level_of(MemoryUsageTarget::Normal),
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
        );
        assert_eq!(
            level_of(MemoryUsageTarget::Low),
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
        );
    }
}
