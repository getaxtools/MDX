use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Component, Path, PathBuf, Prefix};

use crate::documents::{canonical_key_of, names_a_notes_app_folder};
use crate::notes_location::NOTES_APP_FOLDER;
use crate::platform::is_network_drive;

pub(crate) const MAX_LINK_HOPS: usize = 32;
/// The longest path Windows takes, shared by every hop so a link that keeps growing ends early.
pub(crate) const MAX_FOLLOWED_PATH_LENGTH: usize = 32_767;

/// Whether the path, or a place a file or folder link on its way points to, passes through a notes
/// location's app folder. Links are followed one hop at a time: Windows resolves a link to a link in
/// one step, so a hop through the app folder never shows in the resolved path. What cannot be followed
/// safely counts as passing through: an unreadable link, a stream name, anything unexpected past a
/// folder that cannot be resolved, a hop from one network place to another, or too many or too long
/// hops. On a share or mapped drive it also refuses what cannot be told apart before it is resolved,
/// which could reach a third host ahead of the hop check: a folder whose attributes are denied, and
/// a reparse point that is no link (a DFS link, or a dedup or sync placeholder). Such a share folder
/// is refused rather than followed; on this computer none of that is refused, since resolving only
/// moves the path and the resolved path is checked afterwards.
pub fn passes_through_a_notes_app_folder(path: &Path) -> bool {
    passes_through_with(path, resolved_place, is_network_drive)
}

pub(crate) fn passes_through_with(
    path: &Path,
    resolve: impl Fn(&Path) -> io::Result<PathBuf>,
    is_network_drive: impl Fn(u8) -> bool,
) -> bool {
    let Some(walked_paths) = paths_walked_clear_of_the_app_folder(path, &resolve, is_network_drive)
    else {
        return true;
    };
    // Windows can read a link target more literally than the walk does, so it resolves every walked
    // path too, after the walk. Only hops that both read alike are sure to be checked before that.
    walked_paths
        .iter()
        .any(|walked| lies_in_a_notes_app_folder_once_resolved(walked, &resolve))
}

/// Every path the walk visited, or nothing when the walk refused one of them.
pub(crate) fn paths_walked_clear_of_the_app_folder(
    path: &Path,
    resolve: impl Fn(&Path) -> io::Result<PathBuf>,
    is_network_drive: impl Fn(u8) -> bool,
) -> Option<Vec<PathBuf>> {
    let mut walked = path.to_path_buf();
    let mut walked_paths = Vec::new();
    let mut followed_length = 0;
    for _ in 0..=MAX_LINK_HOPS {
        followed_length += walked.as_os_str().len();
        if followed_length > MAX_FOLLOWED_PATH_LENGTH {
            return None;
        }
        let Ok(absolute) = std::path::absolute(dunce::simplified(&walked)) else {
            return None;
        };
        if names_a_stream(&absolute)
            || names_a_notes_app_folder(&absolute)
            || has_an_opaque_step_on_a_network_place(&absolute, &is_network_drive)
            || lies_in_a_notes_app_folder_on_disk(&absolute, &resolve)
            || strays_past_an_unresolved_folder(&absolute, &resolve)
        {
            return None;
        }
        let next_link = first_link_on_the_way(&absolute);
        walked_paths.push(absolute);
        let Some((link, rest)) = next_link else {
            return Some(walked_paths);
        };
        let Ok(link_target) = fs::read_link(&link) else {
            return None;
        };
        if is_read_literally_by_windows(&link_target)
            || leads_where_the_app_folder_beside_it_leads(&link, &link_target)
            || is_hop_between_network_places(&link, &link_target, &is_network_drive)
        {
            return None;
        }
        walked = link.parent().unwrap_or(&link).join(link_target);
        walked.extend(rest.components());
    }
    None
}

/// Windows reads a link target as written, but the walk spells it the Win32 way, which drops a
/// trailing dot or space, so the two could name different places. Only Windows has such names.
pub(crate) fn is_read_literally_by_windows(target: &Path) -> bool {
    cfg!(windows)
        && target.components().any(|part| {
            matches!(part, Component::Normal(name)
                if name.to_string_lossy().ends_with(['.', ' ']))
        })
}

/// A link on a share that cannot be seen, or a reparse point that is no link the walk can read (a
/// DFS link, say), could lead to a third host as soon as it is resolved, before any hop is checked.
/// On this computer that only moves the path, which the resolved path is checked for afterwards.
pub(crate) fn has_an_opaque_step_on_a_network_place(
    path: &Path,
    is_network_drive: impl Fn(u8) -> bool,
) -> bool {
    if !is_network_path(path, is_network_drive) {
        return false;
    }
    let mut walked = PathBuf::new();
    for part in path.components() {
        walked.push(part);
        if !matches!(part, Component::Normal(_)) {
            continue;
        }
        let read = read_step(&walked);
        if matches!(read, Ok((true, _))) {
            return false;
        }
        if read
            .as_ref()
            .is_err_and(|error| error.kind() == ErrorKind::NotFound)
        {
            return false;
        }
        if is_opaque(read) {
            return true;
        }
    }
    false
}

/// Whether the step is a link, and its file attributes (always 0 away from Windows).
pub(crate) fn read_step(path: &Path) -> io::Result<(bool, u32)> {
    let metadata = fs::symlink_metadata(path)?;
    Ok((metadata.is_symlink(), attributes_of(&metadata)))
}

#[cfg(windows)]
pub(crate) fn attributes_of(metadata: &fs::Metadata) -> u32 {
    std::os::windows::fs::MetadataExt::file_attributes(metadata)
}

#[cfg(not(windows))]
pub(crate) fn attributes_of(_: &fs::Metadata) -> u32 {
    0
}

/// A step the walk cannot tell what it is: its attributes cannot be read, or it is a reparse point
/// that is not a link (links are followed hop by hop instead).
pub(crate) fn is_opaque(read: io::Result<(bool, u32)>) -> bool {
    const REPARSE_POINT: u32 = 0x400;
    match read {
        Err(error) => error.kind() != ErrorKind::NotFound,
        Ok((is_link, attributes)) => !is_link && attributes & REPARSE_POINT != 0,
    }
}

/// A stream name on a link opens the link itself, which would hide it from the walk. Only Windows
/// has streams; elsewhere a colon is an ordinary part of a name.
pub(crate) fn names_a_stream(path: &Path) -> bool {
    cfg!(windows)
        && path.components().any(
            |part| matches!(part, Component::Normal(name) if name.to_string_lossy().contains(':')),
        )
}

/// An app folder that is itself a link, reached by its short name, shows neither by name nor once
/// resolved. Its target gives it away.
pub(crate) fn leads_where_the_app_folder_beside_it_leads(link: &Path, target: &Path) -> bool {
    fs::read_link(link.with_file_name(NOTES_APP_FOLDER))
        .is_ok_and(|app_folder_target| app_folder_target == target)
}

/// Windows does not follow a link on a share to another network place unless told to, so neither
/// does the walk, which would otherwise contact that place itself.
pub(crate) fn is_hop_between_network_places(
    link: &Path,
    target: &Path,
    is_network_drive: impl Fn(u8) -> bool,
) -> bool {
    is_network_path(link, &is_network_drive) && is_network_path(target, &is_network_drive)
}

pub(crate) fn is_network_path(path: &Path, is_network_drive: impl Fn(u8) -> bool) -> bool {
    let Some(Component::Prefix(prefix)) = path.components().next() else {
        return false;
    };
    match prefix.kind() {
        Prefix::UNC(..) | Prefix::VerbatimUNC(..) | Prefix::DeviceNS(_) => true,
        Prefix::Disk(letter) | Prefix::VerbatimDisk(letter) => is_network_drive(letter),
        // Many verbatim spellings reach a share; only a volume's own name is surely on this computer.
        Prefix::Verbatim(name) => !is_volume_name(&name.to_string_lossy()),
    }
}

pub(crate) fn is_volume_name(name: &str) -> bool {
    name.to_ascii_lowercase().starts_with("volume{") && name.ends_with('}')
}

/// Whether any folder of the path that exists is, once resolved on disk, inside a notes location's
/// app folder, so a missing file or a file or folder link there is refused like any other file.
/// Folders are read from the root down and no further than the first link that can be seen, which
/// is left to the walk, or the first folder that cannot be resolved.
pub(crate) fn lies_in_a_notes_app_folder_on_disk(
    path: &Path,
    resolve: impl Fn(&Path) -> io::Result<PathBuf>,
) -> bool {
    let folders = folders_from_the_root(path)
        .into_iter()
        .take_while(|folder| !is_left_to_the_walk(folder, is_link));
    leads_into_a_notes_app_folder(folders, resolve)
}

pub(crate) fn lies_in_a_notes_app_folder_once_resolved(
    path: &Path,
    resolve: impl Fn(&Path) -> io::Result<PathBuf>,
) -> bool {
    leads_into_a_notes_app_folder(folders_from_the_root(path), resolve)
}

pub(crate) fn folders_from_the_root(path: &Path) -> Vec<&Path> {
    let mut folders: Vec<&Path> = path.ancestors().skip(1).collect();
    folders.reverse();
    folders
}

pub(crate) fn leads_into_a_notes_app_folder<'a>(
    folders: impl IntoIterator<Item = &'a Path>,
    resolve: impl Fn(&Path) -> io::Result<PathBuf>,
) -> bool {
    folders
        .into_iter()
        .map_while(|folder| resolve(folder).ok())
        .any(|folder| names_a_notes_app_folder(&folder))
}

/// A folder that cannot be resolved can still be passed through: it may be a link that cannot be
/// seen, or hold the app folder under a short name. So whatever can be read past it must be there,
/// be no link, and lie just where the path says.
pub(crate) fn strays_past_an_unresolved_folder(
    path: &Path,
    resolve: impl Fn(&Path) -> io::Result<PathBuf>,
) -> bool {
    let mut steps: Vec<&Path> = path.ancestors().collect();
    steps.reverse();
    let mut steps = steps.into_iter();
    let mut last_resolved = None;
    for step in steps.by_ref() {
        // A link that can be seen is left to the walk, which follows it hop by hop.
        if is_left_to_the_walk(step, is_link) {
            return false;
        }
        match resolve(step) {
            // Nothing else has read these names when the root cannot be resolved.
            Ok(place) if names_a_notes_app_folder(&place) => return true,
            Ok(place) => last_resolved = Some((step, place)),
            Err(error) if error.kind() == ErrorKind::NotFound => return false,
            // A root is never a link, so the first folder below it may start the comparison.
            Err(_) if step.parent().is_none() => {}
            Err(_) => break,
        }
    }
    steps.any(|step| is_astray(step, last_resolved.as_ref(), &resolve))
}

/// Left verbatim: a shortened form is only given to short paths, so two places could not be compared.
pub(crate) fn resolved_place(path: &Path) -> io::Result<PathBuf> {
    fs::canonicalize(path)
}

pub(crate) fn is_astray(
    step: &Path,
    last_resolved: Option<&(&Path, PathBuf)>,
    resolve: impl Fn(&Path) -> io::Result<PathBuf>,
) -> bool {
    if is_link(step) {
        return true;
    }
    match resolve(step) {
        Ok(place) => !last_resolved.is_some_and(|(written, resolved)| {
            step.strip_prefix(written)
                .is_ok_and(|rest| is_same_place(&resolved.join(rest), &place))
        }),
        // A step that cannot be read either proves nothing, so the next one is asked.
        Err(error) => error.kind() == ErrorKind::NotFound,
    }
}

/// The walk never follows a root, so a root is checked here even when it looks like a link.
pub(crate) fn is_left_to_the_walk(step: &Path, is_link: impl Fn(&Path) -> bool) -> bool {
    step.parent().is_some() && is_link(step)
}

pub(crate) fn is_link(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_symlink())
}

pub(crate) fn is_same_place(first: &Path, second: &Path) -> bool {
    canonical_key_of(&first.to_string_lossy()) == canonical_key_of(&second.to_string_lossy())
}

/// The first file or folder link on the path, with the part of the path after it.
pub(crate) fn first_link_on_the_way(path: &Path) -> Option<(PathBuf, PathBuf)> {
    let mut walked = PathBuf::new();
    let mut parts = path.components();
    while let Some(part) = parts.next() {
        walked.push(part);
        if !matches!(part, Component::Normal(_)) {
            continue;
        }
        match fs::symlink_metadata(&walked) {
            Ok(metadata) if metadata.file_type().is_symlink() => {
                return Some((walked, parts.as_path().to_path_buf()));
            }
            Err(error) if error.kind() == ErrorKind::NotFound => return None,
            _ => {}
        }
    }
    None
}
