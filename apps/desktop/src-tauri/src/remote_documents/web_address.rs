use percent_encoding::percent_decode_str;

use super::address_policy::AddressRefusal;

pub const MAX_ADDRESS_LENGTH: usize = 2048;
pub const DEFAULT_PORT: u16 = 443;

const HTTPS_PREFIX: &str = "https://";
const MAX_DECODING_ROUNDS: usize = 3;

/// The pieces of an `https` address, split without interpreting the host.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedAddress {
    /// Lower case; an IPv6 literal keeps its brackets.
    pub host: String,
    pub port: u16,
    /// Starts with `/`, includes the query, never the fragment.
    pub path_and_query: String,
}

pub fn parse_address(text: &str) -> Result<ParsedAddress, AddressRefusal> {
    if text.len() > MAX_ADDRESS_LENGTH {
        return Err(AddressRefusal::TooLong);
    }
    let after_scheme = strip_https_prefix(text).ok_or(AddressRefusal::NotHttps)?;
    if !after_scheme.chars().all(is_plain_address_character) {
        return Err(AddressRefusal::InvalidAddress);
    }
    let without_fragment = after_scheme.split('#').next().unwrap_or_default();
    let authority_length = without_fragment
        .find(['/', '?'])
        .unwrap_or(without_fragment.len());
    let (authority, rest) = without_fragment.split_at(authority_length);
    if authority.contains('@') {
        return Err(AddressRefusal::HasUserInfo);
    }
    let (host, port) = split_host_and_port(authority)?;
    let path_and_query = if rest.starts_with('/') {
        rest.to_owned()
    } else {
        format!("/{rest}")
    };
    if has_dangerous_escape(&path_and_query) || has_dot_segment(&path_and_query) {
        return Err(AddressRefusal::InvalidAddress);
    }
    Ok(ParsedAddress {
        host: host.to_ascii_lowercase(),
        port,
        path_and_query,
    })
}

fn strip_https_prefix(text: &str) -> Option<&str> {
    let prefix = text.get(..HTTPS_PREFIX.len())?;
    prefix.eq_ignore_ascii_case(HTTPS_PREFIX).then_some(())?;
    text.get(HTTPS_PREFIX.len()..)
}

fn is_plain_address_character(character: char) -> bool {
    character.is_ascii_graphic() && character != '\\'
}

fn split_host_and_port(authority: &str) -> Result<(String, u16), AddressRefusal> {
    let (host, port_text) = match authority.strip_prefix('[') {
        Some(inside) => {
            let (literal, after) = inside
                .split_once(']')
                .ok_or(AddressRefusal::InvalidAddress)?;
            let port_text = match after {
                "" => None,
                _ => Some(
                    after
                        .strip_prefix(':')
                        .ok_or(AddressRefusal::InvalidAddress)?,
                ),
            };
            (format!("[{literal}]"), port_text)
        }
        None => match authority.split_once(':') {
            Some((host, port)) => (host.to_owned(), Some(port)),
            None => (authority.to_owned(), None),
        },
    };
    if host.is_empty() || (!host.starts_with('[') && host.contains(':')) {
        return Err(AddressRefusal::InvalidAddress);
    }
    Ok((host, port_of(port_text)?))
}

fn port_of(port_text: Option<&str>) -> Result<u16, AddressRefusal> {
    let Some(digits) = port_text else {
        return Ok(DEFAULT_PORT);
    };
    let is_number =
        !digits.is_empty() && digits.len() <= 5 && digits.chars().all(|c| c.is_ascii_digit());
    match digits.parse::<u16>() {
        Ok(port) if is_number && port != 0 => Ok(port),
        _ => Err(AddressRefusal::InvalidAddress),
    }
}

/// A `%` without two hex digits, or one that hides a control character, a delete or a backslash.
fn has_dangerous_escape(text: &str) -> bool {
    let mut remaining = text.as_bytes();
    while let Some(position) = remaining.iter().position(|&byte| byte == b'%') {
        let digits = remaining
            .get(position + 1..position + 3)
            .and_then(|pair| std::str::from_utf8(pair).ok());
        match digits.and_then(|pair| u8::from_str_radix(pair, 16).ok()) {
            Some(byte) if byte >= 0x20 && byte != 0x7f && byte != b'\\' => {}
            _ => return true,
        }
        remaining = remaining.get(position + 3..).unwrap_or_default();
    }
    false
}

/// A path segment that is `.` or `..` after up to three rounds of percent-decoding.
fn has_dot_segment(path_and_query: &str) -> bool {
    let path = path_and_query.split('?').next().unwrap_or_default();
    path.split('/').any(hides_dot)
}

fn hides_dot(segment: &str) -> bool {
    let mut current = segment.to_owned();
    for _ in 0..=MAX_DECODING_ROUNDS {
        if current == "." || current == ".." {
            return true;
        }
        let decoded = percent_decode_str(&current)
            .decode_utf8_lossy()
            .into_owned();
        if decoded == current {
            return false;
        }
        current = decoded;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(text: &str) -> ParsedAddress {
        parse_address(text).unwrap_or_else(|refusal| panic!("{text} refused: {refusal:?}"))
    }

    fn refusal(text: &str) -> AddressRefusal {
        parse_address(text).expect_err(text)
    }

    #[test]
    fn splits_host_port_and_path_of_an_https_address() {
        assert_eq!(
            parsed("https://example.org:8443/docs/guide.md?a=1&b=2"),
            ParsedAddress {
                host: "example.org".into(),
                port: 8443,
                path_and_query: "/docs/guide.md?a=1&b=2".into(),
            }
        );
    }

    #[test]
    fn uses_port_443_and_a_root_path_when_the_address_has_none() {
        let address = parsed("https://example.org");
        assert_eq!((address.port, address.path_and_query.as_str()), (443, "/"));
    }

    #[test]
    fn puts_a_root_path_before_a_query_that_follows_the_host() {
        assert_eq!(parsed("https://example.org?x=1").path_and_query, "/?x=1");
    }

    #[test]
    fn lower_cases_the_scheme_and_host_but_not_the_path() {
        let address = parsed("HTTPS://Example.ORG/Docs/README.md");
        assert_eq!(address.host, "example.org");
        assert_eq!(address.path_and_query, "/Docs/README.md");
    }

    #[test]
    fn drops_the_fragment() {
        assert_eq!(
            parsed("https://example.org/a.md#section").path_and_query,
            "/a.md"
        );
        assert_eq!(parsed("https://example.org#top").path_and_query, "/");
    }

    #[test]
    fn keeps_the_brackets_of_an_ipv6_literal() {
        let address = parsed("https://[2001:4860:4860::8888]:8443/x");
        assert_eq!(
            (address.host.as_str(), address.port),
            ("[2001:4860:4860::8888]", 8443)
        );
    }

    #[test]
    fn refuses_every_scheme_other_than_https() {
        for text in [
            "http://example.org/a.md",
            "HTTP://example.org/",
            "ftp://example.org/a.md",
            "file:///c:/notes/a.md",
            "javascript:alert(1)",
            "//example.org/a.md",
            "example.org/a.md",
            "https:/example.org/a.md",
            "https:example.org",
            " https://example.org/",
            "",
        ] {
            assert_eq!(refusal(text), AddressRefusal::NotHttps, "{text}");
        }
    }

    #[test]
    fn refuses_addresses_with_user_info() {
        for text in [
            "https://user:secret@example.org/",
            "https://user@example.org/",
            "https://@example.org/",
            "https://example.org@evil.example/",
            "https://example.org:443@evil.example/",
        ] {
            assert_eq!(refusal(text), AddressRefusal::HasUserInfo, "{text}");
        }
    }

    #[test]
    fn allows_an_at_sign_after_the_host() {
        assert_eq!(parsed("https://example.org/@user/a.md").host, "example.org");
        assert_eq!(parsed("https://example.org?mail=a@b").host, "example.org");
    }

    #[test]
    fn refuses_an_address_over_2048_bytes_and_allows_one_of_exactly_2048() {
        let prefix = "https://example.org/";
        let exact = format!("{prefix}{}", "a".repeat(MAX_ADDRESS_LENGTH - prefix.len()));
        assert!(parse_address(&exact).is_ok());
        assert_eq!(refusal(&format!("{exact}a")), AddressRefusal::TooLong);
    }

    #[test]
    fn refuses_controls_spaces_backslashes_and_non_ascii_text() {
        for text in [
            "https://example.org/a b.md",
            "https://example.org/a\tb",
            "https://example.org/\n",
            "https://example.org/\0",
            "https://example.org/\u{7f}",
            "https://example.org\\a.md",
            "https://example.org/\\evil.example/",
            "https://exämple.org/",
            "https://example.org/é",
            "https://example.org/\u{202e}md.a",
            "https://example.org/ ",
        ] {
            assert_eq!(refusal(text), AddressRefusal::InvalidAddress, "{text:?}");
        }
    }

    #[test]
    fn accepts_ports_from_1_to_65535_only() {
        assert_eq!(parsed("https://example.org:1/").port, 1);
        assert_eq!(parsed("https://example.org:65535/").port, 65535);
        assert_eq!(parsed("https://example.org:0443/").port, 443);
        for text in [
            "https://example.org:0/",
            "https://example.org:65536/",
            "https://example.org:/",
            "https://example.org:abc/",
            "https://example.org:-1/",
            "https://example.org:443x/",
            "https://example.org:+443/",
            "https://example.org:123456/",
            "https://example.org:80:80/",
        ] {
            assert_eq!(refusal(text), AddressRefusal::InvalidAddress, "{text}");
        }
    }

    #[test]
    fn refuses_an_empty_host_and_broken_brackets() {
        for text in [
            "https:///a.md",
            "https://:443/",
            "https://?a",
            "https://[::1/",
            "https://[::1]x/",
            "https://[::1]:/",
            "https://::1/",
            "https://a:b:c/",
        ] {
            assert_eq!(refusal(text), AddressRefusal::InvalidAddress, "{text}");
        }
    }

    #[test]
    fn refuses_broken_and_dangerous_percent_escapes() {
        for text in [
            "https://example.org/%",
            "https://example.org/%zz",
            "https://example.org/%2",
            "https://example.org/a?q=%",
            "https://example.org/%00",
            "https://example.org/%0a",
            "https://example.org/%0D",
            "https://example.org/%7f",
            "https://example.org/%5c",
            "https://example.org/%5C..%5Cx",
        ] {
            assert_eq!(refusal(text), AddressRefusal::InvalidAddress, "{text}");
        }
    }

    #[test]
    fn refuses_dot_segments_however_they_are_written() {
        for text in [
            "https://example.org/..",
            "https://example.org/../a",
            "https://example.org/a/./b",
            "https://example.org/a/..",
            "https://example.org/%2e%2e/a",
            "https://example.org/%2E/a",
            "https://example.org/.%2e/a",
            "https://example.org/a/%2e%2E/b",
            "https://example.org/%252e%252e/a",
            "https://example.org/%25252e%25252e/a",
        ] {
            assert_eq!(refusal(text), AddressRefusal::InvalidAddress, "{text}");
        }
    }

    #[test]
    fn allows_names_that_only_look_like_dot_segments() {
        for text in [
            "https://example.org/.hidden/a.md",
            "https://example.org/..a/b",
            "https://example.org/a./b",
            "https://example.org/a...b",
            "https://example.org/a%2eb/c",
            "https://example.org/a?x=../b",
        ] {
            assert!(parse_address(text).is_ok(), "{text}");
        }
    }
}
