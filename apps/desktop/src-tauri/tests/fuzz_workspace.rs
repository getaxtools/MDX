use std::fs;
use std::path::PathBuf;

fn tauri_project_folder() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read_text(relative_path: &str) -> std::io::Result<String> {
    fs::read_to_string(tauri_project_folder().join(relative_path))
}

fn fuzz_target_names(fuzz_manifest: &str) -> Vec<String> {
    fuzz_manifest
        .split("[[bin]]")
        .skip(1)
        .filter_map(|section| {
            section
                .lines()
                .find_map(|line| line.trim().strip_prefix("name = \""))
                .and_then(|name| name.strip_suffix('"'))
                .map(str::to_owned)
        })
        .collect()
}

#[test]
fn the_fuzz_targets_live_in_a_workspace_of_their_own() {
    let app_manifest = read_text("Cargo.toml").unwrap();
    let fuzz_manifest = read_text("fuzz/Cargo.toml").unwrap();

    assert!(!app_manifest.contains("[workspace]"));
    assert!(fuzz_manifest.contains("[workspace]\nmembers = [\".\"]"));
    assert!(fuzz_manifest.contains("publish = false"));
}

#[test]
fn the_app_lock_holds_no_fuzzing_crate() {
    let app_lock = read_text("Cargo.lock").unwrap();

    for fuzzing_crate in ["libfuzzer-sys", "arbitrary", "mdx-desktop-fuzz"] {
        assert!(
            !app_lock.contains(&format!("name = \"{fuzzing_crate}\"")),
            "{fuzzing_crate}"
        );
    }
}

#[test]
fn only_the_fuzz_workspace_allows_the_libfuzzer_licence() {
    let app_policy = read_text("../../../deny.toml").unwrap();
    let fuzz_policy = read_text("fuzz/deny.toml").unwrap();

    assert!(!app_policy.contains("NCSA"));
    let ncsa_lines: Vec<&str> = fuzz_policy
        .lines()
        .filter(|line| line.contains("\"NCSA\""))
        .collect();
    assert_eq!(
        ncsa_lines,
        [r#"    { crate = "libfuzzer-sys@0.4.13", allow = ["NCSA"] },"#]
    );
}

#[test]
fn every_fuzz_target_has_seed_inputs() {
    let targets = fuzz_target_names(&read_text("fuzz/Cargo.toml").unwrap());

    assert!(!targets.is_empty());
    for target in targets {
        let seeds = fs::read_dir(tauri_project_folder().join("fuzz/corpus").join(&target));
        assert!(
            seeds.is_ok_and(|mut seeds| seeds.next().is_some()),
            "{target}"
        );
    }
}
