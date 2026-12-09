//! The arguments the webview's browser starts with. Given at all, they replace the ones the webview
//! library passes by default, so they repeat those first. WebView2 joins the arguments of its
//! `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` variable to these, so tests can add their own.

use tauri::utils::config::WindowConfig;

/// The webview library's defaults: no mini menu, no PDF menu, no SmartScreen check, and media that
/// may play without a gesture.
const LIBRARY_DISABLED_FEATURES: [&str; 3] = ["msWebOOUI", "msPdfOOUI", "msSmartScreenProtection"];
const LIBRARY_OTHER_ARGUMENTS: [&str; 1] = ["--autoplay-policy=no-user-gesture-required"];

/// Without these the browser looks up the Windows account and signs it in to Microsoft services a
/// few seconds after every start, though the app never signs anyone in.
const PRIVACY_DISABLED_FEATURES: [&str; 2] = ["msOneAuthWAM", "msForceOneAuthWAM"];

/// Without this the browser downloads Microsoft's experiment settings while starting.
const PRIVACY_OTHER_ARGUMENTS: [&str; 1] = ["--disable-variations-seed-fetch"];

pub fn webview_browser_arguments() -> String {
    let disabled_features = LIBRARY_DISABLED_FEATURES
        .iter()
        .chain(PRIVACY_DISABLED_FEATURES.iter())
        .copied()
        .collect::<Vec<_>>()
        .join(",");
    std::iter::once(format!("--disable-features={disabled_features}"))
        .chain(
            LIBRARY_OTHER_ARGUMENTS
                .iter()
                .chain(PRIVACY_OTHER_ARGUMENTS.iter())
                .map(|argument| (*argument).to_owned()),
        )
        .collect::<Vec<_>>()
        .join(" ")
}

/// Every window's webview shares one browser, which WebView2 starts only with the same arguments for each.
pub fn with_webview_browser_arguments(mut window_config: WindowConfig) -> WindowConfig {
    window_config.additional_browser_args = Some(webview_browser_arguments());
    window_config
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_webview_starts_with_the_library_defaults_and_without_microsoft_start_up_requests() {
        assert_eq!(
            webview_browser_arguments(),
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,\
             msOneAuthWAM,msForceOneAuthWAM \
             --autoplay-policy=no-user-gesture-required --disable-variations-seed-fetch"
        );
    }

    #[test]
    fn the_arguments_set_the_feature_list_once_and_leave_script_flags_alone() {
        let arguments = webview_browser_arguments();

        assert_eq!(arguments.matches("--disable-features=").count(), 1);
        assert!(!arguments.contains("--js-flags"));
    }

    #[test]
    fn every_window_starts_its_webview_with_the_same_arguments() {
        let first = with_webview_browser_arguments(WindowConfig::default());
        let other = with_webview_browser_arguments(WindowConfig {
            label: "window-2".to_owned(),
            ..WindowConfig::default()
        });

        assert_eq!(
            first.additional_browser_args.as_deref(),
            Some(webview_browser_arguments().as_str())
        );
        assert_eq!(first.additional_browser_args, other.additional_browser_args);
    }

    #[test]
    fn no_configured_window_sets_a_proxy_that_the_argument_list_would_drop() {
        let windows: Vec<serde_json::Value> = [
            include_str!("../tauri.conf.json"),
            include_str!("../tauri.ui-test.conf.json"),
        ]
        .into_iter()
        .map(|config| serde_json::from_str::<serde_json::Value>(config).unwrap())
        .flat_map(|config| {
            config["app"]["windows"]
                .as_array()
                .cloned()
                .unwrap_or_default()
        })
        .collect();

        assert!(!windows.is_empty());
        for window in windows {
            assert!(window.get("proxyUrl").is_none(), "{window}");
        }
    }
}
