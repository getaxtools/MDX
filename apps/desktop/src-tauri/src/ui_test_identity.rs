//! The folders and answers a UI test supplies, honoured only by the app that is built and named for
//! UI tests, so no other build, release or debug, can be pointed away from or at the user's folders.

use std::ffi::{OsStr, OsString};
use std::fmt;
use std::path::{Component, Path, PathBuf};

pub const UI_TEST_IDENTIFIER: &str = "io.github.getaxtools.mdx.uitest";

pub const DATA_FOLDER_VARIABLE: &str = "MDX_DATA_DIR";
pub const DOCUMENTS_FOLDER_VARIABLE: &str = "MDX_DOCUMENTS_DIR";
pub const PICKED_FOLDER_VARIABLE: &str = "MDX_PICKED_FOLDER";
pub const PICKED_FOLDERS_VARIABLE: &str = "MDX_UI_TEST_PICKED_FOLDERS";
pub const SAVED_FILE_VARIABLE: &str = "MDX_UI_TEST_SAVED_FILE";
/// Only ever stricter than the computer's policies, so it is not an override that must be honoured.
pub const TURN_OFF_WEB_DOCUMENTS_VARIABLE: &str = "MDX_UI_TEST_TURN_OFF_WEB_DOCUMENTS";
const OVERRIDE_VARIABLES: [&str; 5] = [
    DATA_FOLDER_VARIABLE,
    DOCUMENTS_FOLDER_VARIABLE,
    PICKED_FOLDER_VARIABLE,
    PICKED_FOLDERS_VARIABLE,
    SAVED_FILE_VARIABLE,
];

/// Test-only code is left out of the shipped app, which has neither debug assertions nor the driver.
pub const OVERRIDES_COMPILED_IN: bool = cfg!(any(debug_assertions, feature = "webdriver"));

pub fn is_ui_test_identity(identifier: &str) -> bool {
    identifier == UI_TEST_IDENTIFIER
}

/// The value of a test-only variable, or nothing outside the UI test app.
pub fn ui_test_variable(identifier: &str, variable: &str) -> Option<OsString> {
    if OVERRIDES_COMPILED_IN && is_ui_test_identity(identifier) {
        std::env::var_os(variable)
    } else {
        None
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum StartRefusal {
    OverrideNotHonoured(&'static str),
    DriverNeedsUiTestIdentity,
}

impl fmt::Display for StartRefusal {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::OverrideNotHonoured(variable) => write!(
                formatter,
                "{variable} is set, but only the UI test app honours it, so MDX will not start"
            ),
            Self::DriverNeedsUiTestIdentity => formatter
                .write_str("a build with the UI test driver must carry the UI test identifier"),
        }
    }
}

impl std::error::Error for StartRefusal {}

/// A build that could take a test override, or a driver, must not run under another identifier: the
/// override would be dropped silently and the real folders opened.
pub fn refusal_to_start(
    identifier: &str,
    overrides_compiled_in: bool,
    has_driver: bool,
    is_set: impl Fn(&str) -> bool,
) -> Option<StartRefusal> {
    if !overrides_compiled_in || is_ui_test_identity(identifier) {
        return None;
    }
    if has_driver {
        return Some(StartRefusal::DriverNeedsUiTestIdentity);
    }
    OVERRIDE_VARIABLES
        .into_iter()
        .find(|variable| is_set(variable))
        .map(StartRefusal::OverrideNotHonoured)
}

pub fn check_start(identifier: &str) -> Result<(), StartRefusal> {
    match refusal_to_start(
        identifier,
        OVERRIDES_COMPILED_IN,
        cfg!(feature = "webdriver"),
        |variable| std::env::var_os(variable).is_some(),
    ) {
        Some(refusal) => Err(refusal),
        None => Ok(()),
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum FolderOverrideRefusal {
    Missing,
    NotAnAbsoluteFolder,
    NotAnExistingFolder,
    OutsideTemporaryFolder,
    RealFolder,
}

impl fmt::Display for FolderOverrideRefusal {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::Missing => "the UI test app needs its folder override and none is set",
            Self::NotAnAbsoluteFolder => {
                "a folder given to the UI test app is not an absolute folder"
            }
            Self::NotAnExistingFolder => "a folder given to the UI test app does not exist",
            Self::OutsideTemporaryFolder => {
                "a folder given to the UI test app is not inside the temporary folder"
            }
            Self::RealFolder => {
                "a folder given to the UI test app is, holds, or leads to a real app folder"
            }
        })
    }
}

impl std::error::Error for FolderOverrideRefusal {}

/// The folder a UI test chose in place of a real one. `Ok(None)` means the app is not the UI test
/// app, so the real folder is used and the request is ignored; the UI test app never falls back to a
/// real folder.
pub fn isolated_folder(
    identifier: &str,
    requested: Option<OsString>,
    real_folders: &[&Path],
) -> Result<Option<PathBuf>, FolderOverrideRefusal> {
    if !is_ui_test_identity(identifier) {
        return Ok(None);
    }
    let requested = requested.ok_or(FolderOverrideRefusal::Missing)?;
    checked_folder(&requested, real_folders, true).map(Some)
}

/// A folder a UI test answers the folder picker with. It may be made later, so only the part that
/// exists is resolved; the rules are those of `isolated_folder` otherwise.
pub fn picked_test_folder(
    requested: &OsStr,
    real_folders: &[&Path],
) -> Result<PathBuf, FolderOverrideRefusal> {
    checked_folder(requested, real_folders, false)
}

/// A folder a UI test names lies inside the temporary folder and, once every link, short name and
/// alias is resolved, neither is nor holds nor lies inside a real app folder.
fn checked_folder(
    requested: &OsStr,
    real_folders: &[&Path],
    must_exist: bool,
) -> Result<PathBuf, FolderOverrideRefusal> {
    let folder = PathBuf::from(requested);
    if !folder.is_absolute() || folder.components().any(|part| part == Component::ParentDir) {
        return Err(FolderOverrideRefusal::NotAnAbsoluteFolder);
    }
    let resolved = resolve_as_far_as_possible(&folder);
    if must_exist && !resolved.is_dir() {
        return Err(FolderOverrideRefusal::NotAnExistingFolder);
    }
    let temporary = dunce::canonicalize(std::env::temp_dir())
        .map_err(|_| FolderOverrideRefusal::OutsideTemporaryFolder)?;
    let is_the_temporary_folder_itself = comparable(&resolved) == comparable(&temporary);
    if is_the_temporary_folder_itself || !comparable(&resolved).starts_with(comparable(&temporary))
    {
        return Err(FolderOverrideRefusal::OutsideTemporaryFolder);
    }
    let overlaps = |real: &&Path| {
        let real_key = comparable(&resolve_as_far_as_possible(real));
        let folder_key = comparable(&resolved);
        folder_key.starts_with(&real_key) || real_key.starts_with(&folder_key)
    };
    if real_folders.iter().any(overlaps) {
        return Err(FolderOverrideRefusal::RealFolder);
    }
    Ok(resolved)
}

/// A file a UI test answers the save dialog with: a named file whose folder follows the rules of
/// `picked_test_folder`.
pub fn saved_test_file(
    requested: &OsStr,
    real_folders: &[&Path],
) -> Result<PathBuf, FolderOverrideRefusal> {
    let file = Path::new(requested);
    let (Some(folder), Some(name)) = (file.parent(), file.file_name()) else {
        return Err(FolderOverrideRefusal::NotAnAbsoluteFolder);
    };
    Ok(picked_test_folder(folder.as_os_str(), real_folders)?.join(name))
}

/// A real folder may not exist yet, so its nearest existing parent is resolved and the rest kept.
fn resolve_as_far_as_possible(path: &Path) -> PathBuf {
    let mut missing_tail = Vec::new();
    let mut existing = path;
    loop {
        if let Ok(resolved) = dunce::canonicalize(existing) {
            return missing_tail
                .iter()
                .rev()
                .fold(resolved, |folder, part| folder.join(part));
        }
        match (existing.parent(), existing.file_name()) {
            (Some(parent), Some(name)) => {
                missing_tail.push(name);
                existing = parent;
            }
            _ => return path.to_path_buf(),
        }
    }
}

fn comparable(folder: &Path) -> PathBuf {
    PathBuf::from(folder.to_string_lossy().to_lowercase())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    const NORMAL_IDENTIFIER: &str = "io.github.getaxtools.mdx";

    struct Setup {
        _root: TempDir,
        real: PathBuf,
        profile: PathBuf,
    }

    fn setup() -> Setup {
        let root = tempfile::tempdir().unwrap();
        let real = root.path().join("real-app-data").join("MDX");
        let profile = root.path().join("profile");
        fs::create_dir_all(&real).unwrap();
        fs::create_dir_all(&profile).unwrap();
        Setup {
            _root: root,
            real,
            profile,
        }
    }

    fn requested(folder: &Path) -> Option<OsString> {
        Some(folder.as_os_str().to_owned())
    }

    fn isolated(
        setup: &Setup,
        identifier: &str,
        folder: Option<OsString>,
    ) -> Result<Option<PathBuf>, FolderOverrideRefusal> {
        isolated_folder(identifier, folder, &[setup.real.as_path()])
    }

    fn same_folder(left: &Path, right: &Path) -> bool {
        dunce::canonicalize(left).unwrap() == dunce::canonicalize(right).unwrap()
    }

    #[test]
    fn the_data_folder_override_is_honoured_only_for_the_ui_test_identity() {
        let setup = setup();

        let honoured = isolated(&setup, UI_TEST_IDENTIFIER, requested(&setup.profile))
            .unwrap()
            .unwrap();

        assert!(same_folder(&honoured, &setup.profile));
        for identifier in [NORMAL_IDENTIFIER, "", "io.github.getaxtools.mdx.uitest2"] {
            assert_eq!(
                isolated(&setup, identifier, requested(&setup.profile)),
                Ok(None)
            );
        }
    }

    #[test]
    fn a_normal_release_identity_with_the_override_set_uses_its_real_folders() {
        let setup = setup();

        for folder in [
            setup.profile.clone(),
            PathBuf::from("relative"),
            setup.real.clone(),
        ] {
            assert_eq!(
                isolated(&setup, NORMAL_IDENTIFIER, requested(&folder)),
                Ok(None)
            );
        }
    }

    #[test]
    fn the_variable_is_not_read_for_a_normal_identity() {
        assert!(ui_test_variable(NORMAL_IDENTIFIER, "PATH").is_none());
        if OVERRIDES_COMPILED_IN {
            assert!(ui_test_variable(UI_TEST_IDENTIFIER, "PATH").is_some());
        }
    }

    #[test]
    fn an_empty_or_relative_override_is_refused() {
        let setup = setup();
        let climbing = setup.profile.join("..").join("profile");

        for folder in [OsString::new(), "profile".into(), climbing.into_os_string()] {
            assert_eq!(
                isolated(&setup, UI_TEST_IDENTIFIER, Some(folder)),
                Err(FolderOverrideRefusal::NotAnAbsoluteFolder)
            );
        }
    }

    #[test]
    fn the_ui_test_identity_without_an_override_is_refused_instead_of_using_real_folders() {
        assert_eq!(
            isolated(&setup(), UI_TEST_IDENTIFIER, None),
            Err(FolderOverrideRefusal::Missing)
        );
    }

    #[test]
    fn an_override_that_does_not_exist_or_is_a_file_is_refused() {
        let setup = setup();
        let file = setup.profile.join("file.txt");
        fs::write(&file, "x").unwrap();

        for path in [setup.profile.join("missing"), file] {
            assert_eq!(
                isolated(&setup, UI_TEST_IDENTIFIER, requested(&path)),
                Err(FolderOverrideRefusal::NotAnExistingFolder)
            );
        }
    }

    #[test]
    fn an_override_outside_the_temporary_folder_is_refused() {
        let home = dunce::canonicalize(std::env::current_dir().unwrap()).unwrap();
        if home.starts_with(dunce::canonicalize(std::env::temp_dir()).unwrap()) {
            return;
        }

        assert_eq!(
            isolated(&setup(), UI_TEST_IDENTIFIER, requested(&home)),
            Err(FolderOverrideRefusal::OutsideTemporaryFolder)
        );
    }

    #[test]
    fn the_override_never_points_at_the_real_app_data_folder() {
        let setup = setup();
        fs::create_dir_all(setup.real.join("notes-index")).unwrap();
        let parent = setup.real.parent().unwrap().to_path_buf();
        let upper = PathBuf::from(setup.real.to_string_lossy().to_uppercase());

        for folder in [
            setup.real.clone(),
            setup.real.join("notes-index"),
            parent,
            upper,
        ] {
            assert_eq!(
                isolated(&setup, UI_TEST_IDENTIFIER, requested(&folder)),
                Err(FolderOverrideRefusal::RealFolder),
                "{}",
                folder.display()
            );
        }
    }

    #[test]
    fn a_real_folder_that_does_not_exist_yet_is_still_kept_clear() {
        let setup = setup();
        let not_yet = setup
            .real
            .parent()
            .unwrap()
            .join("not-yet")
            .join("getaxtools")
            .join("MDX");

        assert_eq!(
            isolated_folder(
                UI_TEST_IDENTIFIER,
                requested(&setup.profile),
                &[not_yet.as_path()]
            ),
            Ok(Some(dunce::canonicalize(&setup.profile).unwrap())),
        );
        assert_eq!(
            isolated_folder(
                UI_TEST_IDENTIFIER,
                requested(&setup.profile),
                &[
                    setup.profile.join("getaxtools").as_path(),
                    setup.profile.as_path()
                ]
            ),
            Err(FolderOverrideRefusal::RealFolder),
        );
    }

    #[cfg(windows)]
    fn make_junction(link: &Path, target: &Path) -> bool {
        std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .output()
            .is_ok_and(|output| output.status.success())
    }

    #[cfg(windows)]
    #[test]
    fn a_junction_or_a_link_to_the_real_folder_is_refused() {
        let setup = setup();
        let junction = setup.profile.join("junction");
        let behind_junction = junction.join("deeper");
        if !make_junction(&junction, &setup.real) {
            return;
        }
        fs::create_dir_all(&behind_junction).unwrap();

        for folder in [junction, behind_junction] {
            assert_eq!(
                isolated(&setup, UI_TEST_IDENTIFIER, requested(&folder)),
                Err(FolderOverrideRefusal::RealFolder),
                "{}",
                folder.display()
            );
        }
        let symbolic = setup.profile.join("symbolic");
        if std::os::windows::fs::symlink_dir(&setup.real, &symbolic).is_ok() {
            assert_eq!(
                isolated(&setup, UI_TEST_IDENTIFIER, requested(&symbolic)),
                Err(FolderOverrideRefusal::RealFolder)
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn the_other_spellings_of_the_real_folder_are_refused() {
        let setup = setup();
        let real = dunce::canonicalize(&setup.real).unwrap();
        let text = real.to_string_lossy().into_owned();
        let drive = text.chars().next().unwrap();
        let spellings = [
            format!(r"\\?\{text}"),
            format!(r"\\localhost\{drive}$\{}", &text[3..]),
            format!("{text}. "),
            format!("{text}\\."),
            format!("{text}::$INDEX_ALLOCATION"),
        ];

        for spelling in spellings {
            assert!(
                isolated(&setup, UI_TEST_IDENTIFIER, Some(spelling.clone().into())).is_err(),
                "{spelling}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_short_8_3_name_of_the_real_folder_is_refused() {
        let setup = setup();
        let long_named = setup.real.parent().unwrap().join("a long folder name");
        fs::create_dir_all(long_named.join("MDX")).unwrap();
        let output = std::process::Command::new("cmd")
            .args(["/C", "for", "%I", "in"])
            .arg(format!("(\"{}\")", long_named.display()))
            .args(["do", "@echo", "%~sI"])
            .output()
            .unwrap();
        let short = String::from_utf8_lossy(&output.stdout).trim().to_owned();
        if short.is_empty() || short.eq_ignore_ascii_case(&long_named.to_string_lossy()) {
            return;
        }

        assert_eq!(
            isolated_folder(
                UI_TEST_IDENTIFIER,
                Some(short.into()),
                &[long_named.join("MDX").as_path()]
            ),
            Err(FolderOverrideRefusal::RealFolder)
        );
    }

    #[test]
    fn a_saved_test_file_must_be_named_inside_a_folder_a_test_may_pick() {
        let setup = setup();

        assert_eq!(
            saved_test_file(
                setup.profile.join("copy.md").as_os_str(),
                &[setup.real.as_path()]
            ),
            Ok(dunce::canonicalize(&setup.profile).unwrap().join("copy.md"))
        );
        assert_eq!(
            saved_test_file(
                setup.real.join("copy.md").as_os_str(),
                &[setup.real.as_path()]
            ),
            Err(FolderOverrideRefusal::RealFolder)
        );
        assert_eq!(
            saved_test_file(OsStr::new("copy.md"), &[]),
            Err(FolderOverrideRefusal::NotAnAbsoluteFolder)
        );
        assert!(
            saved_test_file(setup.profile.join("..").join("copy.md").as_os_str(), &[]).is_err()
        );
        assert_eq!(
            saved_test_file(std::env::temp_dir().join("copy.md").as_os_str(), &[]),
            Err(FolderOverrideRefusal::OutsideTemporaryFolder)
        );
    }

    #[test]
    fn the_temporary_folder_itself_is_refused_but_a_folder_inside_it_is_not() {
        let setup = setup();
        let temporary = std::env::temp_dir();

        for folder in [temporary.as_os_str(), temporary.join(".").as_os_str()] {
            assert_eq!(
                picked_test_folder(folder, &[setup.real.as_path()]),
                Err(FolderOverrideRefusal::OutsideTemporaryFolder)
            );
        }
        assert_eq!(
            isolated(&setup, UI_TEST_IDENTIFIER, requested(&temporary)),
            Err(FolderOverrideRefusal::OutsideTemporaryFolder)
        );
        assert!(picked_test_folder(setup.profile.as_os_str(), &[]).is_ok());
    }

    #[test]
    fn a_shipped_identifier_with_an_override_set_is_refused_before_anything_else_starts() {
        let set = |variable: &str| variable == DATA_FOLDER_VARIABLE;

        assert_eq!(
            refusal_to_start(NORMAL_IDENTIFIER, true, false, set),
            Some(StartRefusal::OverrideNotHonoured(DATA_FOLDER_VARIABLE))
        );
        if !cfg!(feature = "webdriver")
            && OVERRIDE_VARIABLES
                .iter()
                .all(|variable| std::env::var_os(variable).is_none())
        {
            assert_eq!(check_start(NORMAL_IDENTIFIER), Ok(()));
        }
        assert_eq!(check_start(UI_TEST_IDENTIFIER), Ok(()));
    }

    #[test]
    fn a_picked_folder_must_lie_in_the_temporary_folder_clear_of_the_app_folders() {
        let setup = setup();
        let real = [setup.real.as_path()];

        assert!(picked_test_folder(setup.profile.as_os_str(), &real).is_ok());
        assert_eq!(
            picked_test_folder(OsStr::new("relative"), &real),
            Err(FolderOverrideRefusal::NotAnAbsoluteFolder)
        );
        assert_eq!(
            picked_test_folder(setup.real.as_os_str(), &real),
            Err(FolderOverrideRefusal::RealFolder)
        );
        assert!(picked_test_folder(setup.profile.join("made-later").as_os_str(), &real).is_ok());
        assert_eq!(
            picked_test_folder(setup.real.join("made-later").as_os_str(), &real),
            Err(FolderOverrideRefusal::RealFolder)
        );
    }

    fn is_set_in(variables: &'static [&'static str]) -> impl Fn(&str) -> bool {
        move |variable| variables.contains(&variable)
    }

    #[test]
    fn a_build_that_would_drop_a_set_override_refuses_to_start() {
        for variable in OVERRIDE_VARIABLES {
            let set = [variable];
            let refusal =
                refusal_to_start(NORMAL_IDENTIFIER, true, false, |name| set.contains(&name));
            assert_eq!(refusal, Some(StartRefusal::OverrideNotHonoured(variable)));
        }
        assert!(
            StartRefusal::OverrideNotHonoured(DATA_FOLDER_VARIABLE)
                .to_string()
                .contains("MDX_DATA_DIR is set")
        );
    }

    #[test]
    fn a_build_with_the_driver_under_another_identifier_always_refuses_to_start() {
        assert_eq!(
            refusal_to_start(NORMAL_IDENTIFIER, true, true, is_set_in(&[])),
            Some(StartRefusal::DriverNeedsUiTestIdentity)
        );
    }

    #[test]
    fn starting_is_allowed_for_the_ui_test_identity_and_for_a_clean_environment() {
        let all = &OVERRIDE_VARIABLES[..];
        assert_eq!(
            refusal_to_start(UI_TEST_IDENTIFIER, true, true, is_set_in(all)),
            None
        );
        assert_eq!(
            refusal_to_start(NORMAL_IDENTIFIER, true, false, is_set_in(&[])),
            None
        );
    }

    #[test]
    fn the_shipped_release_reads_nothing_and_so_never_refuses() {
        let all = &OVERRIDE_VARIABLES[..];
        assert_eq!(
            refusal_to_start(NORMAL_IDENTIFIER, false, false, is_set_in(all)),
            None
        );
    }
}
