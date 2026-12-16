use std::error::Error;
use std::fs;
use std::path::PathBuf;

use mdx_desktop::ui_test_identity::UI_TEST_IDENTIFIER;

fn config(file_name: &str) -> Result<serde_json::Value, Box<dyn Error>> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(file_name);
    Ok(serde_json::from_str(&fs::read_to_string(path)?)?)
}

#[test]
fn the_ui_test_config_carries_the_identifier_the_app_checks_for() {
    let ui_test = config("tauri.ui-test.conf.json").unwrap();

    assert_eq!(ui_test["identifier"], UI_TEST_IDENTIFIER);
    assert_eq!(ui_test["mainBinaryName"], "mdx-ui-test");
}

#[test]
fn the_shipped_config_is_not_the_ui_test_identity() {
    let shipped = config("tauri.conf.json").unwrap();

    assert_ne!(shipped["identifier"], UI_TEST_IDENTIFIER);
    assert!(
        shipped
            .get("mainBinaryName")
            .is_none_or(|name| name != "mdx-ui-test")
    );
}
