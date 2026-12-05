use std::error::Error;
use std::fs;
use std::path::PathBuf;

use tauri::utils::config::WindowConfig;

fn configured_windows() -> Result<Vec<WindowConfig>, Box<dyn Error>> {
    let config_path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tauri.conf.json");
    let config: serde_json::Value = serde_json::from_str(&fs::read_to_string(config_path)?)?;
    let windows = config
        .pointer("/app/windows")
        .ok_or("tauri.conf.json lists no windows")?;
    Ok(serde_json::from_value(windows.clone())?)
}

#[test]
fn every_window_keeps_form_autofill_off() {
    let windows = configured_windows().unwrap();

    assert!(!windows.is_empty());
    assert!(
        windows
            .iter()
            .all(|window| !window.general_autofill_enabled)
    );
}
