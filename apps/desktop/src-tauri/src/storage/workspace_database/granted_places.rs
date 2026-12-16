use std::path::{Path, PathBuf};

use rusqlite::{Connection, params};
use serde_json::Value;

use super::DatabaseError;
use crate::documents::{GrantedPlace, GrantedPlaceKind, lexical_key};
use crate::storage::saved_document_paths;

/// The longest path Windows accepts, as the table's check allows it.
const MAX_PATH_CHARACTERS: usize = 32_767;

/// How a place came to be granted; each source keeps its own number of places, so places listed in
/// files never push out the ones the user opened.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlaceSource {
    /// Picked, opened, dropped or saved by the user, or saved before places were recorded.
    UserAction,
    /// Listed in a workspace or favourites file the user opened.
    FileList,
}

impl PlaceSource {
    const fn as_str(self) -> &'static str {
        match self {
            Self::UserAction => "action",
            Self::FileList => "list",
        }
    }

    /// Enough for years of opened folders; the places granted longest ago are forgotten first.
    const fn limit(self) -> usize {
        match self {
            Self::UserAction => 10_000,
            Self::FileList => 2_000,
        }
    }
}

/// Upserts the places, newest last, then forgets the oldest of their source beyond its limit; the
/// caller holds the transaction.
pub fn remember_places(
    connection: &Connection,
    places: &[GrantedPlace],
    source: PlaceSource,
) -> Result<(), DatabaseError> {
    remember_places_within(connection, places, source, source.limit())
}

fn remember_places_within(
    connection: &Connection,
    places: &[GrantedPlace],
    source: PlaceSource,
    limit: usize,
) -> Result<(), DatabaseError> {
    if places.is_empty() {
        return Ok(());
    }
    {
        let mut statement = connection.prepare_cached(
            "INSERT INTO granted_places (path, kind, source, grant_order)
             VALUES (?1, ?2, ?3, (SELECT coalesce(max(grant_order), 0) + 1 FROM granted_places))
             ON CONFLICT (path) DO UPDATE SET kind = excluded.kind,
                 grant_order = excluded.grant_order,
                 source = CASE WHEN source = 'action' THEN 'action' ELSE excluded.source END",
        )?;
        for place in places {
            let Some(path) = place.path.to_str().filter(|path| fits_the_column(path)) else {
                continue;
            };
            statement.execute(params![path, place.kind.as_str(), source.as_str()])?;
        }
    }
    let kept = i64::try_from(limit).unwrap_or(i64::MAX);
    connection.execute(
        "DELETE FROM granted_places WHERE source = ?1 AND path NOT IN
             (SELECT path FROM granted_places WHERE source = ?1 ORDER BY grant_order DESC LIMIT ?2)",
        params![source.as_str(), kept],
    )?;
    Ok(())
}

/// A path the table would refuse, or one that names no folder by its text alone (a bare `C:`, a
/// relative path, a NUL), is skipped, so one odd saved path never fails an upgrade.
fn fits_the_column(path: &str) -> bool {
    !path.is_empty()
        && !path.contains('\0')
        && path.chars().count() <= MAX_PATH_CHARACTERS
        && lexical_key(Path::new(path)).is_some()
}

pub fn granted_places(connection: &Connection) -> Result<Vec<GrantedPlace>, DatabaseError> {
    let mut statement = connection.prepare_cached("SELECT path, kind FROM granted_places")?;
    let rows = statement.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut places = Vec::new();
    for row in rows {
        let (path, kind) = row?;
        if let Some(kind) = GrantedPlaceKind::parse(&kind) {
            places.push(GrantedPlace {
                path: PathBuf::from(path),
                kind,
            });
        }
    }
    Ok(places)
}

/// Run once, when the table is made: the places saved before this version kept track of grants are
/// trusted as the user's, since every start granted them until then.
pub fn remember_saved_places(connection: &Connection) -> Result<(), DatabaseError> {
    let places: Vec<GrantedPlace> = saved_states(connection)?
        .iter()
        .flat_map(|state| saved_document_paths(state).granted_places())
        .collect();
    remember_places(connection, &places, PlaceSource::UserAction)
}

/// Every list and window session, each shaped like the earlier state file.
fn saved_states(connection: &Connection) -> Result<Vec<String>, DatabaseError> {
    let mut states = Vec::new();
    let mut lists = connection.prepare("SELECT list_name, value_json FROM workspace_lists")?;
    let list_rows = lists.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    for row in list_rows {
        let (list_name, value_json) = row?;
        let value = serde_json::from_str(&value_json).unwrap_or(Value::Null);
        let state = serde_json::Map::from_iter([(list_name, value)]);
        states.push(Value::Object(state).to_string());
    }
    let mut sessions = connection.prepare("SELECT session_json FROM window_sessions")?;
    let session_rows = sessions.query_map([], |row| row.get::<_, String>(0))?;
    for row in session_rows {
        let session = serde_json::from_str::<Value>(&row?).unwrap_or(Value::Null);
        let tabs = session.get("tabs").cloned().unwrap_or(Value::Null);
        states.push(serde_json::json!({ "tabs": tabs }).to_string());
    }
    Ok(states)
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::super::schema_steps::{SCHEMA_STEPS, upgrade_schema};
    use super::*;

    fn database() -> Connection {
        let mut connection = Connection::open_in_memory().unwrap();
        upgrade_schema(&mut connection, SCHEMA_STEPS).unwrap();
        connection
    }

    fn folder(path: &str) -> GrantedPlace {
        GrantedPlace::folder(Path::new(path))
    }

    #[test]
    fn keeps_each_place_once_with_its_kind() {
        let connection = database();
        let alone = GrantedPlace {
            path: PathBuf::from(r"C:\plan.md"),
            kind: GrantedPlaceKind::Document,
        };

        remember_places(
            &connection,
            &[folder(r"D:\docs"), alone.clone()],
            PlaceSource::UserAction,
        )
        .unwrap();
        remember_places(&connection, &[folder(r"D:\docs")], PlaceSource::UserAction).unwrap();

        let mut places = granted_places(&connection).unwrap();
        places.sort_by(|first, second| first.path.cmp(&second.path));
        assert_eq!(places, [alone, folder(r"D:\docs")]);
    }

    #[test]
    fn places_listed_in_files_never_push_out_places_the_user_opened() {
        let connection = database();
        remember_places_within(
            &connection,
            &[folder(r"D:\opened")],
            PlaceSource::UserAction,
            2,
        )
        .unwrap();

        for index in 0..5 {
            let listed = folder(&format!(r"E:\listed-{index}"));
            remember_places_within(&connection, &[listed], PlaceSource::FileList, 2).unwrap();
        }

        let mut places = granted_places(&connection).unwrap();
        places.sort_by(|first, second| first.path.cmp(&second.path));
        assert_eq!(
            places,
            [
                folder(r"D:\opened"),
                folder(r"E:\listed-3"),
                folder(r"E:\listed-4")
            ]
        );
    }

    #[test]
    fn a_place_the_user_opened_stays_theirs_when_a_file_lists_it_too() {
        let connection = database();
        remember_places_within(
            &connection,
            &[folder(r"D:\opened")],
            PlaceSource::UserAction,
            1,
        )
        .unwrap();

        remember_places_within(
            &connection,
            &[folder(r"D:\opened")],
            PlaceSource::FileList,
            1,
        )
        .unwrap();
        remember_places_within(
            &connection,
            &[folder(r"E:\listed")],
            PlaceSource::FileList,
            1,
        )
        .unwrap();

        assert_eq!(granted_places(&connection).unwrap().len(), 2);
    }

    #[test]
    fn a_saved_path_with_a_nul_or_naming_a_whole_drive_is_skipped() {
        let connection = database();

        remember_places(
            &connection,
            &[
                folder("\0x"),
                folder("C:"),
                folder("docs"),
                folder(r"D:\docs"),
            ],
            PlaceSource::UserAction,
        )
        .unwrap();

        assert_eq!(granted_places(&connection).unwrap(), [folder(r"D:\docs")]);
    }

    #[test]
    fn a_saved_path_too_long_for_windows_is_skipped_and_the_others_kept() {
        let connection = database();
        let too_long = format!(r"D:\{}", "a".repeat(MAX_PATH_CHARACTERS));

        remember_places(
            &connection,
            &[folder(&too_long), folder(r"D:\docs")],
            PlaceSource::UserAction,
        )
        .unwrap();

        assert_eq!(granted_places(&connection).unwrap(), [folder(r"D:\docs")]);
    }

    #[test]
    fn forgets_the_places_granted_longest_ago_beyond_the_limit() {
        let connection = database();

        for path in [r"D:\first", r"D:\second", r"D:\third"] {
            remember_places_within(&connection, &[folder(path)], PlaceSource::UserAction, 3)
                .unwrap();
        }
        remember_places_within(
            &connection,
            &[folder(r"D:\first")],
            PlaceSource::UserAction,
            3,
        )
        .unwrap();
        remember_places_within(
            &connection,
            &[folder(r"D:\fourth")],
            PlaceSource::UserAction,
            3,
        )
        .unwrap();

        let mut places = granted_places(&connection).unwrap();
        places.sort_by(|first, second| first.path.cmp(&second.path));
        assert_eq!(
            places,
            [
                folder(r"D:\first"),
                folder(r"D:\fourth"),
                folder(r"D:\third")
            ]
        );
    }
}
