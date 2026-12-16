use std::sync::{Mutex, PoisonError};

use crate::remote_documents::{RemoteRequests, parse_address};

/// Web addresses from outside the window; the window asks before it fetches any of them.
pub const ADDRESS_REQUESTS_EVENT: &str = "address-requests";
/// Each address needs its own answer, so one launch or drop never asks about more than this.
pub const MAX_ADDRESSES_PER_REQUEST: usize = 8;

const MIN_SCHEME_LENGTH: usize = 2;

/// An argument with a scheme such as `https:` or `file:` is never a path; one letter is a drive.
pub fn is_path_argument(argument: &str) -> bool {
    !has_url_scheme(argument)
}

fn has_url_scheme(argument: &str) -> bool {
    let Some((scheme, _)) = argument.split_once(':') else {
        return false;
    };
    let mut characters = scheme.chars();
    let starts_with_letter = characters
        .next()
        .is_some_and(|first| first.is_ascii_alphabetic());
    starts_with_letter
        && scheme.len() >= MIN_SCHEME_LENGTH
        && characters.all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '+' | '-' | '.')
        })
}

/// The `https` addresses among the arguments after the program name; other schemes are dropped.
pub fn web_addresses_from_arguments(arguments: &[String]) -> Vec<String> {
    openable_addresses(arguments.iter().skip(1).cloned())
}

/// Keeps the addresses the app could open, once each and in order, up to the limit.
pub fn openable_addresses(candidates: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut addresses: Vec<String> = Vec::new();
    for candidate in candidates {
        if addresses.len() == MAX_ADDRESSES_PER_REQUEST {
            break;
        }
        if parse_address(&candidate).is_ok() && !addresses.contains(&candidate) {
            addresses.push(candidate);
        }
    }
    addresses
}

/// When the organisation turns web documents off, or the requests cannot be checked, none is offered.
pub fn are_addresses_offered<F>(requests: Option<&RemoteRequests<F>>) -> bool {
    requests.is_some_and(|requests| !requests.is_turned_off())
}

/// Addresses the app was started with, kept until the first window is ready to ask about them.
#[derive(Debug, Default)]
pub struct StartupAddresses(Mutex<Vec<String>>);

impl StartupAddresses {
    pub fn new(addresses: Vec<String>) -> Self {
        Self(Mutex::new(addresses))
    }

    pub fn take(&self) -> Vec<String> {
        std::mem::take(&mut *self.0.lock().unwrap_or_else(PoisonError::into_inner))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::organisation_policies::PolicySnapshot;
    use crate::remote_documents::FixtureFetcher;

    fn launch(arguments: &[&str]) -> Vec<String> {
        std::iter::once("mdx.exe")
            .chain(arguments.iter().copied())
            .map(String::from)
            .collect()
    }

    #[test]
    fn command_line_address_is_an_address_request_and_not_a_path() {
        let arguments = launch(&["https://example.org/guide.md"]);

        let addresses = web_addresses_from_arguments(&arguments);

        assert_eq!(addresses, ["https://example.org/guide.md"]);
        assert!(!is_path_argument("https://example.org/guide.md"));
        assert!(!is_path_argument("HTTPS://example.org/guide.md"));
    }

    #[test]
    fn drive_letters_and_relative_paths_stay_paths() {
        for path in [
            r"C:\work\guide.md",
            "c:guide.md",
            r"docs\guide.md",
            "guide.md",
        ] {
            assert!(is_path_argument(path), "{path}");
        }
        assert!(is_path_argument(r"\\server\share\guide.md"));
    }

    #[test]
    fn other_schemes_are_neither_paths_nor_addresses() {
        let others = [
            "http://example.org/guide.md",
            "file:///C:/work/guide.md",
            "javascript:alert(1).md",
            "mdx://open/guide.md",
            "ms-settings:privacy.md",
        ];

        let addresses = web_addresses_from_arguments(&launch(&others));

        assert!(addresses.is_empty());
        assert!(others.iter().all(|other| !is_path_argument(other)));
    }

    #[test]
    fn refuses_addresses_the_app_could_never_open() {
        let too_long = format!("https://example.org/{}", "a".repeat(2048));
        let hostile = [
            "https://user:secret@example.org/guide.md",
            "https://exa mple.org/guide.md",
            "https://example.org/\u{202e}dm.exe",
            "https://example.org/a\\b.md",
            "https://",
            too_long.as_str(),
        ];

        assert!(web_addresses_from_arguments(&launch(&hostile)).is_empty());
    }

    #[test]
    fn keeps_each_address_once_and_at_most_the_limit() {
        let many: Vec<String> = (0..20)
            .map(|number| format!("https://example.org/{number}.md"))
            .collect();
        let mut arguments = launch(&["https://example.org/0.md"]);
        arguments.extend(many);

        let addresses = web_addresses_from_arguments(&arguments);

        assert_eq!(addresses.len(), MAX_ADDRESSES_PER_REQUEST);
        assert_eq!(addresses.first().unwrap(), "https://example.org/0.md");
        assert_eq!(addresses.get(1).unwrap(), "https://example.org/1.md");
    }

    #[test]
    fn the_program_name_is_never_an_address() {
        let arguments = ["https://example.org/mdx.md".to_owned()];

        assert!(web_addresses_from_arguments(&arguments).is_empty());
    }

    #[test]
    fn policy_on_refuses_addresses_from_outside_the_window() {
        let turned_off = PolicySnapshot {
            is_url_open_turned_off: true,
            ..PolicySnapshot::default()
        };
        let allowed =
            RemoteRequests::new(FixtureFetcher::for_ui_tests(), &PolicySnapshot::default());
        let refused = RemoteRequests::new(FixtureFetcher::for_ui_tests(), &turned_off);

        assert!(are_addresses_offered(Some(&allowed)));
        assert!(!are_addresses_offered(Some(&refused)));
        assert!(!are_addresses_offered::<FixtureFetcher>(None));
    }

    #[test]
    fn hands_out_startup_addresses_only_once() {
        let startup = StartupAddresses::new(vec!["https://example.org/a.md".to_owned()]);

        assert_eq!(startup.take(), ["https://example.org/a.md"]);
        assert!(startup.take().is_empty());
    }
}
