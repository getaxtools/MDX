use super::web_address::{DEFAULT_PORT, parse_address};

/// The key the window gives a web document: an `https` address with a lower-case host, no default
/// port, no fragment and no user info. A local path, a protected note or any other key is not one.
pub fn is_canonical_web_key(text: &str) -> bool {
    canonical_web_key(text).is_some_and(|key| key == text)
}

/// The key of the document at an address the address rules accept.
pub fn canonical_web_key(address: &str) -> Option<String> {
    parse_address(address).ok().map(|address| {
        let port = if address.port == DEFAULT_PORT {
            String::new()
        } else {
            format!(":{}", address.port)
        };
        format!("https://{}{port}{}", address.host, address.path_and_query)
    })
}

/// An `https` address the address rules accept, such as the final address of a fetch.
pub fn is_web_address(text: &str) -> bool {
    parse_address(text).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_the_keys_the_window_makes_for_web_documents() {
        for key in [
            "https://example.org/docs/guide.md",
            "https://example.org/",
            "https://example.org:8443/a.md",
            "https://raw.githubusercontent.com/o/r/HEAD/README.md",
            "https://dev.azure.com/o/p/_apis/git/repositories/r/items?path=/README.md",
            "https://example.org/a%20b.md",
        ] {
            assert!(is_canonical_web_key(key), "{key}");
        }
    }

    #[test]
    fn refuses_keys_that_are_not_canonical_web_addresses() {
        let too_long = format!("https://example.org/{}", "a".repeat(2048));
        for key in [
            "",
            "http://example.org/a.md",
            "HTTPS://example.org/a.md",
            "https://Example.org/a.md",
            "https://example.org:443/a.md",
            "https://example.org/a.md#usage",
            "https://example.org",
            "https://user:secret@example.org/a.md",
            "https://example.org/../a.md",
            "https://example.org/a b.md",
            "https://example.org/caf\u{e9}.md",
            too_long.as_str(),
        ] {
            assert!(!is_canonical_web_key(key), "{key}");
        }
    }

    #[test]
    fn a_local_path_or_a_protected_note_is_never_a_web_key() {
        for key in [
            r"C:\Users\tester\Documents\MDX Notes\secret.md",
            "c:/users/tester/documents/mdx notes/secret.md",
            r"\\server\share\a.md",
            "untitled:1",
            "c:/users/tester/documents/mdx notes/protected/secret.md",
            "file:///C:/a.md",
        ] {
            assert!(!is_canonical_web_key(key), "{key}");
        }
    }

    #[test]
    fn the_key_of_an_address_drops_the_fragment_and_default_port_and_lowers_the_host() {
        assert_eq!(
            canonical_web_key("https://Example.ORG:443/Docs/a.md#usage").as_deref(),
            Some("https://example.org/Docs/a.md")
        );
        assert_eq!(canonical_web_key("http://example.org/a.md"), None);
    }

    #[test]
    fn a_final_address_is_any_address_the_rules_accept() {
        assert!(is_web_address("https://example.org/docs/guide.md"));
        assert!(is_web_address("https://[2001:db8::1]:8443/a.md"));
        assert!(!is_web_address("http://example.org/a.md"));
        assert!(!is_web_address(r"C:\a.md"));
    }
}
