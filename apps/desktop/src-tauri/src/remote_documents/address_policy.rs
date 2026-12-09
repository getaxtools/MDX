use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use thiserror::Error;

use super::public_ip::{is_connectable_unicast, is_public_ip};
use super::web_address::{DEFAULT_PORT, parse_address};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum AddressRefusal {
    #[error("the address is too long")]
    TooLong,
    #[error("only https addresses can be opened")]
    NotHttps,
    #[error("addresses with sign-in details are not supported")]
    HasUserInfo,
    #[error("the address is not valid")]
    InvalidAddress,
    #[error("local network addresses cannot be opened")]
    LocalNetwork,
    #[error("the domain is blocked by policy")]
    BlockedDomain,
    #[error("the domain is not on the list of allowed domains")]
    NotAllowedDomain,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Host {
    Name(String),
    Ip(IpAddr),
}

/// An address that passed every rule that needs no lookup.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CheckedAddress {
    pub host: Host,
    pub port: u16,
    pub path_and_query: String,
    /// The host is on the allowed list, so it may be on the local network.
    pub is_allowed_host: bool,
}

impl CheckedAddress {
    /// Host and port as written in an address: no default port, brackets around IPv6.
    pub fn authority(&self) -> String {
        let host = match &self.host {
            Host::Name(name) => name.clone(),
            Host::Ip(IpAddr::V6(address)) => format!("[{address}]"),
            Host::Ip(address) => address.to_string(),
        };
        if self.port == DEFAULT_PORT {
            host
        } else {
            format!("{host}:{}", self.port)
        }
    }

    pub fn url(&self) -> String {
        format!("https://{}{}", self.authority(), self.path_and_query)
    }

    /// The text to match against domain lists.
    pub fn host_text(&self) -> String {
        match &self.host {
            Host::Name(name) => name.clone(),
            Host::Ip(address) => address.to_string(),
        }
    }
}

/// The organisation's domain lists; an empty allowed list means every public host may be fetched.
///
/// An allowed host may be on the local network, and a wildcard entry covers every name below it, so
/// such a name can resolve to loopback or a cloud metadata address. With a system proxy the proxy
/// resolves names itself, so the resolved-address check cannot run for those requests.
#[derive(Debug, Clone, Default)]
pub struct UrlPolicy {
    allowed: Vec<DomainPattern>,
    blocked: Vec<DomainPattern>,
    rejected: Vec<RejectedEntry>,
    restricts_to_allowed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PolicyList {
    Allowed,
    Blocked,
}

/// A list entry that is not a plain domain, wildcard or IP address, so it matches nothing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RejectedEntry {
    pub list: PolicyList,
    pub entry: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum DomainPattern {
    Exact(String),
    /// `*.example.com`: every host below it, not `example.com` itself.
    Subdomains(String),
    /// Compared as an address, in canonical form, so every spelling of it matches.
    Ip(IpAddr),
}

impl DomainPattern {
    /// ASCII names only (write an international name in punycode); no port, path or scheme.
    fn parse(entry: &str) -> Option<Self> {
        let trimmed = entry.trim();
        let unbracketed = trimmed
            .strip_prefix('[')
            .and_then(|rest| rest.strip_suffix(']'))
            .unwrap_or(trimmed);
        if let Ok(address) = unbracketed.parse::<IpAddr>() {
            return Some(Self::Ip(address.to_canonical()));
        }
        let lower = trimmed.to_ascii_lowercase();
        let entry = lower.strip_suffix('.').unwrap_or(&lower);
        if let Ok(address) = entry.parse::<IpAddr>() {
            return Some(Self::Ip(address.to_canonical()));
        }
        match entry.strip_prefix("*.") {
            Some(base) => is_name_text(base).then(|| Self::Subdomains(base.to_owned())),
            None => is_name_text(entry).then(|| Self::Exact(entry.to_owned())),
        }
    }

    fn matches(&self, host: &Host) -> bool {
        match (self, host) {
            (Self::Exact(exact), Host::Name(name)) => name == exact,
            (Self::Subdomains(base), Host::Name(name)) => name
                .strip_suffix(base.as_str())
                .is_some_and(|before| before.len() > 1 && before.ends_with('.')),
            (Self::Ip(listed), Host::Ip(address)) => listed == address,
            _ => false,
        }
    }
}

/// Domain text whose last label is not numeric: a numeric one would be an IP spelling that never matches.
fn is_name_text(text: &str) -> bool {
    text.len() <= MAX_NAME_LENGTH
        && text.split('.').all(is_valid_label)
        && !text.rsplit('.').next().is_some_and(looks_numeric)
}

fn parse_list<I>(
    list: PolicyList,
    entries: I,
    rejected: &mut Vec<RejectedEntry>,
) -> Vec<DomainPattern>
where
    I: IntoIterator,
    I::Item: AsRef<str>,
{
    let mut patterns = Vec::new();
    for entry in entries {
        match DomainPattern::parse(entry.as_ref()) {
            Some(pattern) => patterns.push(pattern),
            None => rejected.push(RejectedEntry {
                list,
                entry: entry.as_ref().to_owned(),
            }),
        }
    }
    patterns
}

impl UrlPolicy {
    pub fn new<A, B>(allowed: A, blocked: B) -> Self
    where
        A: IntoIterator,
        A::Item: AsRef<str>,
        B: IntoIterator,
        B::Item: AsRef<str>,
    {
        let mut rejected = Vec::new();
        let allowed = parse_list(PolicyList::Allowed, allowed, &mut rejected);
        let blocked = parse_list(PolicyList::Blocked, blocked, &mut rejected);
        let rejected_allowed = rejected.iter().any(|r| r.list == PolicyList::Allowed);
        Self {
            restricts_to_allowed: !allowed.is_empty() || rejected_allowed,
            allowed,
            blocked,
            rejected,
        }
    }

    /// Entries that were not understood; the settings layer shows them instead of dropping them.
    pub fn rejected_entries(&self) -> &[RejectedEntry] {
        &self.rejected
    }

    /// Everything that needs no lookup: syntax, scheme, host literals and the domain lists.
    pub fn check_address(&self, text: &str) -> Result<CheckedAddress, AddressRefusal> {
        let parsed = parse_address(text)?;
        let host = classify_host(&parsed.host)?;
        let address = CheckedAddress {
            is_allowed_host: false,
            host,
            port: parsed.port,
            path_and_query: parsed.path_and_query,
        };
        if self
            .blocked
            .iter()
            .any(|pattern| pattern.matches(&address.host))
        {
            return Err(AddressRefusal::BlockedDomain);
        }
        let is_allowed_host = self
            .allowed
            .iter()
            .any(|pattern| pattern.matches(&address.host));
        if self.restricts_to_allowed && !is_allowed_host {
            return Err(AddressRefusal::NotAllowedDomain);
        }
        if !is_allowed_host && !is_public_host(&address.host) {
            return Err(AddressRefusal::LocalNetwork);
        }
        Ok(CheckedAddress {
            is_allowed_host,
            ..address
        })
    }

    /// Whether a connection to a looked-up address of this host may be made.
    pub fn accepts_resolved(&self, address: &CheckedAddress, resolved: IpAddr) -> bool {
        if address.is_allowed_host {
            is_connectable_unicast(resolved)
        } else {
            is_public_ip(resolved)
        }
    }
}

const LOCAL_LAST_LABELS: [&str; 3] = ["localhost", "local", "internal"];
const HOME_NETWORK_NAME: &str = "home.arpa";
const MAX_NAME_LENGTH: usize = 253;
const MAX_LABEL_LENGTH: usize = 63;

fn classify_host(text: &str) -> Result<Host, AddressRefusal> {
    if let Some(inside) = text
        .strip_prefix('[')
        .and_then(|rest| rest.strip_suffix(']'))
    {
        return inside
            .parse::<Ipv6Addr>()
            .map(|address| Host::Ip(IpAddr::V6(address).to_canonical()))
            .map_err(|_| AddressRefusal::InvalidAddress);
    }
    let name = text.strip_suffix('.').unwrap_or(text);
    let mut labels = name.split('.');
    if name.len() > MAX_NAME_LENGTH || !labels.clone().all(is_valid_label) {
        return Err(AddressRefusal::InvalidAddress);
    }
    if labels.next_back().is_some_and(looks_numeric) {
        // Only the plain dotted form counts: `127.1`, `0x7f.1` and `2130706433` are refused, not guessed.
        return text
            .parse::<Ipv4Addr>()
            .map(|address| Host::Ip(IpAddr::V4(address)))
            .map_err(|_| AddressRefusal::InvalidAddress);
    }
    Ok(Host::Name(name.to_owned()))
}

fn is_valid_label(label: &str) -> bool {
    !label.is_empty()
        && label.len() <= MAX_LABEL_LENGTH
        && !label.starts_with('-')
        && !label.ends_with('-')
        && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn looks_numeric(label: &str) -> bool {
    label.starts_with("0x") || label.chars().all(|c| c.is_ascii_digit())
}

fn is_public_host(host: &Host) -> bool {
    match host {
        Host::Ip(address) => is_public_ip(*address),
        Host::Name(name) => !is_local_name(name),
    }
}

fn is_local_name(name: &str) -> bool {
    let last_label = name.rsplit('.').next().unwrap_or_default();
    !name.contains('.')
        || LOCAL_LAST_LABELS.contains(&last_label)
        || name == HOME_NETWORK_NAME
        || name.ends_with(".home.arpa")
}

#[cfg(test)]
mod tests {
    use super::super::checked_resolver::ResolveError;
    use super::super::redirect_steps::{RedirectChain, RedirectRefusal};
    use super::*;

    fn open() -> UrlPolicy {
        UrlPolicy::new(Vec::<&str>::new(), Vec::<&str>::new())
    }

    fn with_lists(allowed: &[&str], blocked: &[&str]) -> UrlPolicy {
        UrlPolicy::new(allowed, blocked)
    }

    fn refusal_of(policy: &UrlPolicy, text: &str) -> AddressRefusal {
        policy.check_address(text).expect_err(text)
    }

    fn checked(policy: &UrlPolicy, text: &str) -> CheckedAddress {
        policy
            .check_address(text)
            .unwrap_or_else(|refusal| panic!("{text} refused: {refusal:?}"))
    }

    #[test]
    fn accepts_a_public_name_and_lower_cases_it() {
        let address = checked(
            &open(),
            "https://Raw.GitHubUserContent.com/o/r/main/README.md",
        );
        assert_eq!(address.host, Host::Name("raw.githubusercontent.com".into()));
        assert_eq!((address.port, address.is_allowed_host), (443, false));
        assert_eq!(address.path_and_query, "/o/r/main/README.md");
    }

    #[test]
    fn drops_one_trailing_dot_from_a_name() {
        assert_eq!(
            checked(&open(), "https://example.org./a.md").host,
            Host::Name("example.org".into())
        );
    }

    #[test]
    fn accepts_punycode_names_and_refuses_unicode_names() {
        assert!(
            open()
                .check_address("https://xn--bcher-kva.example/a.md")
                .is_ok()
        );
        assert_eq!(
            refusal_of(&open(), "https://bücher.example/a.md"),
            AddressRefusal::InvalidAddress
        );
    }

    #[test]
    fn refuses_localhost_and_the_names_under_it() {
        for host in [
            "localhost",
            "LOCALHOST",
            "localhost.",
            "app.localhost",
            "a.b.localhost",
            "x.LocalHost.",
        ] {
            let text = format!("https://{host}/a.md");
            assert_eq!(
                refusal_of(&open(), &text),
                AddressRefusal::LocalNetwork,
                "{host}"
            );
        }
    }

    #[test]
    fn refuses_local_internal_and_home_arpa_names() {
        for host in [
            "printer.local",
            "nas.local.",
            "Nas.LOCAL",
            "svc.internal",
            "a.b.internal",
            "router.home.arpa",
            "home.arpa",
            "ROUTER.HOME.ARPA.",
        ] {
            let text = format!("https://{host}/a.md");
            assert_eq!(
                refusal_of(&open(), &text),
                AddressRefusal::LocalNetwork,
                "{host}"
            );
        }
    }

    #[test]
    fn refuses_names_with_a_single_label() {
        for host in [
            "intranet", "server01", "wiki", "a", "local", "internal", "arpa",
        ] {
            let text = format!("https://{host}/a.md");
            assert_eq!(
                refusal_of(&open(), &text),
                AddressRefusal::LocalNetwork,
                "{host}"
            );
        }
    }

    #[test]
    fn allows_public_names_that_only_contain_a_local_looking_word() {
        for host in [
            "localhost.example.org",
            "notlocalhost.com",
            "mylocal.com",
            "internal.example.org",
            "example.local.org",
            "home.arpa.example.org",
            "xhome.arpa.net",
            "local.dev",
        ] {
            assert!(
                open()
                    .check_address(&format!("https://{host}/a.md"))
                    .is_ok(),
                "{host}"
            );
        }
    }

    #[test]
    fn refuses_ip_literals_in_non_public_ranges_in_every_written_form() {
        for host in [
            "127.0.0.1",
            "127.255.255.254",
            "10.0.0.1",
            "169.254.169.254",
            "192.168.1.1:8443",
            "172.16.0.1",
            "100.64.0.1",
            "0.0.0.0",
            "255.255.255.255",
            "224.0.0.1",
            "198.18.0.1",
            "203.0.113.9",
            "[::1]",
            "[::]",
            "[0:0:0:0:0:0:0:1]",
            "[0000::1]",
            "[::ffff:127.0.0.1]",
            "[::ffff:7f00:1]",
            "[::FFFF:10.0.0.1]",
            "[fd00::1]",
            "[fe80::1]",
            "[fec0::1]",
            "[ff02::1]",
            "[2001:db8::1]",
            "[64:ff9b::7f00:1]",
            "[2002:7f00:1::]:8443",
        ] {
            let text = format!("https://{host}/a.md");
            assert_eq!(
                refusal_of(&open(), &text),
                AddressRefusal::LocalNetwork,
                "{host}"
            );
        }
    }

    #[test]
    fn accepts_public_ip_literals() {
        assert_eq!(
            checked(&open(), "https://8.8.8.8/a.md").host,
            Host::Ip("8.8.8.8".parse().unwrap())
        );
        let address = checked(&open(), "https://[2606:4700:4700::1111]:8443/a.md");
        assert_eq!(
            address.host,
            Host::Ip("2606:4700:4700::1111".parse().unwrap())
        );
        assert_eq!(address.port, 8443);
    }

    #[test]
    fn refuses_decimal_hex_octal_and_short_ipv4_forms_instead_of_guessing() {
        for host in [
            "2130706433",
            "4294967296",
            "0x7f000001",
            "0x7f.0.0.1",
            "0177.0.0.1",
            "127.1",
            "127.0.1",
            "1.2.3",
            "1.2.3.4.5",
            "08.0.0.1",
            "127.0.0.01",
            "256.1.1.1",
            "1.2.3.0x4",
            "0x",
            "1.2.3.4.",
        ] {
            let text = format!("https://{host}/a.md");
            assert_eq!(
                refusal_of(&open(), &text),
                AddressRefusal::InvalidAddress,
                "{host}"
            );
        }
    }

    #[test]
    fn refuses_hostile_ipv6_literals() {
        for host in [
            "[fe80::1%25eth0]",
            "[fe80::1%eth0]",
            "[::1%0]",
            "[]",
            "[::ffff:1.2.3.4.5]",
            "[v1.fe]",
            "[example.org]",
            "[1:2:3:4:5:6:7:8:9]",
            "[::g]",
            "[:::1]",
            "[::1].",
        ] {
            let text = format!("https://{host}/a.md");
            assert_eq!(
                refusal_of(&open(), &text),
                AddressRefusal::InvalidAddress,
                "{host}"
            );
        }
    }

    #[test]
    fn refuses_names_that_are_not_valid_dns_names() {
        let long_label = "a".repeat(64);
        let long_name = format!("{}.com", vec!["a".repeat(63); 4].join("."));
        for host in [
            "-a.example.com",
            "a-.example.com",
            "a..example.com",
            ".example.com",
            "example.com..",
            "a_b.example.com",
            "*.example.com",
            "exa!mple.com",
            "a%41.example.com",
        ] {
            let text = format!("https://{host}/a.md");
            assert_eq!(
                refusal_of(&open(), &text),
                AddressRefusal::InvalidAddress,
                "{host}"
            );
        }
        assert_eq!(
            refusal_of(&open(), &format!("https://{long_label}.example.com/")),
            AddressRefusal::InvalidAddress
        );
        assert_eq!(
            refusal_of(&open(), &format!("https://{long_name}/")),
            AddressRefusal::InvalidAddress
        );
        assert!(
            open()
                .check_address(&format!("https://{}.example.com/", "a".repeat(63)))
                .is_ok()
        );
    }

    #[test]
    fn reports_a_scheme_or_user_info_refusal_before_a_local_host_refusal() {
        assert_eq!(
            refusal_of(&open(), "http://localhost/"),
            AddressRefusal::NotHttps
        );
        assert_eq!(
            refusal_of(&open(), "https://user@localhost/"),
            AddressRefusal::HasUserInfo
        );
    }

    #[test]
    fn blocks_an_exact_host_in_any_letter_case_and_with_a_trailing_dot() {
        let policy = with_lists(&[], &["Blocked.Example.", "bad.example"]);
        assert_eq!(
            refusal_of(&policy, "https://blocked.example/a.md"),
            AddressRefusal::BlockedDomain
        );
        assert_eq!(
            refusal_of(&policy, "https://BAD.example./a.md"),
            AddressRefusal::BlockedDomain
        );
        assert!(policy.check_address("https://www.bad.example/a.md").is_ok());
    }

    #[test]
    fn blocks_the_subdomains_of_a_wildcard_entry_but_not_its_base_or_look_alikes() {
        let policy = with_lists(&[], &["*.bad.example"]);
        assert_eq!(
            refusal_of(&policy, "https://x.bad.example/"),
            AddressRefusal::BlockedDomain
        );
        assert_eq!(
            refusal_of(&policy, "https://a.b.bad.example/"),
            AddressRefusal::BlockedDomain
        );
        assert!(policy.check_address("https://bad.example/").is_ok());
        assert!(policy.check_address("https://notbad.example/").is_ok());
        assert!(policy.check_address("https://bad.example.org/").is_ok());
    }

    #[test]
    fn blocks_an_ip_literal_written_in_the_list() {
        let policy = with_lists(&[], &["8.8.8.8", "2606:4700:4700::1111"]);
        assert_eq!(
            refusal_of(&policy, "https://8.8.8.8/"),
            AddressRefusal::BlockedDomain
        );
        assert_eq!(
            refusal_of(&policy, "https://[2606:4700:4700:0:0:0:0:1111]/"),
            AddressRefusal::BlockedDomain
        );
        assert!(policy.check_address("https://8.8.4.4/").is_ok());
    }

    #[test]
    fn restricts_to_the_allowed_list_when_it_has_entries() {
        let policy = with_lists(&["docs.example.org", "*.corp.example"], &[]);
        assert!(
            policy
                .check_address("https://docs.example.org/a.md")
                .is_ok()
        );
        assert!(policy.check_address("https://a.corp.example/a.md").is_ok());
        assert_eq!(
            refusal_of(&policy, "https://other.example.org/"),
            AddressRefusal::NotAllowedDomain
        );
        assert_eq!(
            refusal_of(&policy, "https://corp.example/"),
            AddressRefusal::NotAllowedDomain
        );
        assert_eq!(
            refusal_of(&policy, "https://x.docs.example.org/"),
            AddressRefusal::NotAllowedDomain
        );
        assert_eq!(
            refusal_of(&policy, "https://8.8.8.8/"),
            AddressRefusal::NotAllowedDomain
        );
    }

    #[test]
    fn lets_a_blocked_entry_win_over_an_allowed_entry() {
        let policy = with_lists(
            &["*.example.org", "intranet"],
            &["secret.example.org", "intranet"],
        );
        assert_eq!(
            refusal_of(&policy, "https://secret.example.org/"),
            AddressRefusal::BlockedDomain
        );
        assert_eq!(
            refusal_of(&policy, "https://intranet/"),
            AddressRefusal::BlockedDomain
        );
        assert!(policy.check_address("https://docs.example.org/").is_ok());
    }

    #[test]
    fn lets_an_allowed_host_be_on_the_local_network() {
        let policy = with_lists(
            &[
                "intranet",
                "wiki.corp.internal",
                "*.lab.local",
                "192.168.1.5",
                "localhost",
                "fd00::1",
            ],
            &[],
        );
        for text in [
            "https://intranet/a.md",
            "https://wiki.corp.internal/",
            "https://x.lab.local/",
            "https://192.168.1.5:8443/",
            "https://localhost:3000/",
            "https://[fd00::1]/",
        ] {
            assert!(checked(&policy, text).is_allowed_host, "{text}");
        }
    }

    #[test]
    fn keeps_refusing_local_hosts_that_are_not_on_the_allowed_list() {
        let policy = with_lists(&["intranet"], &[]);
        assert_eq!(
            refusal_of(&policy, "https://other.local/"),
            AddressRefusal::NotAllowedDomain
        );
        assert_eq!(
            refusal_of(&policy, "https://127.0.0.1/"),
            AddressRefusal::NotAllowedDomain
        );
        let wildcard = with_lists(&["*.corp.internal"], &[]);
        assert_eq!(
            refusal_of(&wildcard, "https://corp.internal/"),
            AddressRefusal::NotAllowedDomain
        );
    }

    #[test]
    fn does_not_let_the_allowed_list_excuse_a_malformed_host() {
        let policy = with_lists(&["2130706433", "127.1", "a_b"], &[]);
        for text in [
            "https://2130706433/",
            "https://127.1/",
            "https://a_b/",
            "https://[fe80::1%25eth0]/",
        ] {
            assert_eq!(
                refusal_of(&policy, text),
                AddressRefusal::InvalidAddress,
                "{text}"
            );
        }
    }

    #[test]
    fn allows_public_hosts_through_an_allowed_list_and_marks_them_allowed() {
        let address = checked(
            &with_lists(&["docs.example.org"], &[]),
            "https://docs.example.org/a.md",
        );
        assert!(address.is_allowed_host);
    }

    #[test]
    fn ignores_list_entries_that_are_not_domains_and_denies_all_when_only_such_entries_allow() {
        let blocking = with_lists(
            &[],
            &[
                "",
                " ",
                "*",
                "a/b",
                "http://x.example",
                "*.",
                "ex ample",
                "*.*.example",
            ],
        );
        assert!(blocking.check_address("https://x.example/").is_ok());
        let allowing = with_lists(&["", "*", "a/b"], &[]);
        assert_eq!(
            refusal_of(&allowing, "https://x.example/"),
            AddressRefusal::NotAllowedDomain
        );
    }

    #[test]
    fn accepts_a_resolved_address_only_when_it_is_public() {
        let address = checked(&open(), "https://example.org/");
        for text in ["93.184.216.34", "2606:2800:220:1::1"] {
            assert!(
                open().accepts_resolved(&address, text.parse().unwrap()),
                "{text}"
            );
        }
        for text in [
            "127.0.0.1",
            "10.1.1.1",
            "192.168.1.10",
            "169.254.169.254",
            "::1",
            "fd00::1",
            "::ffff:10.0.0.1",
            "0.0.0.0",
        ] {
            assert!(
                !open().accepts_resolved(&address, text.parse().unwrap()),
                "{text}"
            );
        }
    }

    #[test]
    fn lets_an_allowed_host_resolve_to_a_private_address_but_not_to_a_special_one() {
        let policy = with_lists(&["intranet"], &[]);
        let address = checked(&policy, "https://intranet/");
        for text in ["192.168.1.10", "127.0.0.1", "fd00::1"] {
            assert!(
                policy.accepts_resolved(&address, text.parse().unwrap()),
                "{text}"
            );
        }
        for text in ["0.0.0.0", "224.0.0.1", "255.255.255.255", "::", "ff02::1"] {
            assert!(
                !policy.accepts_resolved(&address, text.parse().unwrap()),
                "{text}"
            );
        }
    }

    #[test]
    fn writes_the_address_back_without_the_default_port() {
        assert_eq!(
            checked(&open(), "https://Example.org:443/a.md?x=1#top").url(),
            "https://example.org/a.md?x=1"
        );
        assert_eq!(
            checked(&open(), "https://8.8.8.8:8443/a.md").url(),
            "https://8.8.8.8:8443/a.md"
        );
        assert_eq!(
            checked(&open(), "https://example.org:8443/a.md").url(),
            "https://example.org:8443/a.md"
        );
        assert_eq!(
            checked(&open(), "https://[2606:4700:4700::1111]/").url(),
            "https://[2606:4700:4700::1111]/"
        );
        assert_eq!(
            checked(&open(), "https://[2606:4700:4700::1111]:8443/").authority(),
            "[2606:4700:4700::1111]:8443"
        );
    }

    #[test]
    fn blocks_an_ip_literal_however_it_is_written() {
        let policy = with_lists(&[], &["8.8.8.8"]);
        for text in [
            "https://[::ffff:8.8.8.8]/",
            "https://[::FFFF:808:808]/a.md",
            "https://[0:0:0:0:0:ffff:808:808]/",
        ] {
            assert_eq!(
                refusal_of(&policy, text),
                AddressRefusal::BlockedDomain,
                "{text}"
            );
        }
        assert_eq!(
            checked(&open(), "https://[::ffff:8.8.8.8]/").host,
            Host::Ip("8.8.8.8".parse().unwrap())
        );
    }

    #[test]
    fn blocks_a_mapped_redirect_target_listed_as_ipv4() {
        let policy = with_lists(&[], &["8.8.8.8"]);
        let lookup = |_: &str| Ok(vec!["93.184.216.34".parse().unwrap()]);
        let (mut chain, _) =
            RedirectChain::start(&policy, &lookup, "https://example.org/a").unwrap();
        assert_eq!(
            chain.follow("https://[::ffff:808:808]/x", &lookup),
            Err(RedirectRefusal::Target(ResolveError::Refused(
                AddressRefusal::BlockedDomain
            )))
        );
    }

    #[test]
    fn matches_list_entries_as_addresses_in_any_spelling() {
        let policy = with_lists(
            &[],
            &["2606:4700:4700:0:0:0:0:1111", "[fd00::1]", "::ffff:1.2.3.4"],
        );
        for text in [
            "https://[2606:4700:4700::1111]/",
            "https://[fd00:0:0:0:0:0:0:1]/",
            "https://1.2.3.4/",
        ] {
            assert_eq!(
                refusal_of(&policy, text),
                AddressRefusal::BlockedDomain,
                "{text}"
            );
        }
        assert!(policy.rejected_entries().is_empty());
    }

    #[test]
    fn reports_entries_it_cannot_use_instead_of_dropping_them_silently() {
        let policy = with_lists(
            &["bücher.example"],
            &["example.org:443", "bücher.example", "a/b"],
        );
        let entries: Vec<(PolicyList, &str)> = policy
            .rejected_entries()
            .iter()
            .map(|r| (r.list, r.entry.as_str()))
            .collect();
        assert_eq!(
            entries,
            [
                (PolicyList::Allowed, "bücher.example"),
                (PolicyList::Blocked, "example.org:443"),
                (PolicyList::Blocked, "bücher.example"),
                (PolicyList::Blocked, "a/b"),
            ]
        );
    }

    #[test]
    fn blocks_an_ip_entry_written_with_a_trailing_dot() {
        let policy = with_lists(&[], &["8.8.8.8."]);
        assert_eq!(
            refusal_of(&policy, "https://8.8.8.8/"),
            AddressRefusal::BlockedDomain
        );
        assert!(policy.rejected_entries().is_empty());
    }

    #[test]
    fn rejects_numeric_entries_that_are_not_a_plain_ip_address() {
        let entries = [
            "127.1",
            "0x08080808",
            "134744072",
            "008.8.8.8",
            "*.1.2.3.4",
            "*.127.1",
        ];
        let policy = with_lists(&[], &entries);
        let rejected: Vec<&str> = policy
            .rejected_entries()
            .iter()
            .map(|r| r.entry.as_str())
            .collect();
        assert_eq!(rejected, entries);
        assert!(
            policy
                .rejected_entries()
                .iter()
                .all(|r| r.list == PolicyList::Blocked)
        );
    }

    #[test]
    fn rejects_entries_that_are_not_valid_dns_names() {
        let long_label = format!("{}.example", "a".repeat(64));
        let entries = [
            ".evil.example",
            "a..evil.example",
            "-evil.example",
            &long_label,
            "*..evil.example",
        ];
        let policy = with_lists(&[], &entries);
        let rejected: Vec<&str> = policy
            .rejected_entries()
            .iter()
            .map(|r| r.entry.as_str())
            .collect();
        assert_eq!(rejected, entries);
        let valid = with_lists(&[], &["evil.example", "*.bad.example"]);
        assert!(valid.rejected_entries().is_empty());
        assert_eq!(
            refusal_of(&valid, "https://evil.example/"),
            AddressRefusal::BlockedDomain
        );
    }
}
