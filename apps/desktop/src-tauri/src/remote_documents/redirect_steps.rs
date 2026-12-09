use thiserror::Error;

use super::address_policy::{AddressRefusal, CheckedAddress, UrlPolicy};
use super::checked_resolver::{
    AddressLookup, ConnectionTargets, ResolveError, resolve_address_text,
};
use super::web_address::MAX_ADDRESS_LENGTH;

pub const MAX_REDIRECTS: usize = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum RedirectRefusal {
    #[error("the address redirected too many times")]
    TooManyRedirects,
    #[error("the redirect has no usable target")]
    InvalidLocation,
    #[error(transparent)]
    Target(#[from] ResolveError),
}

/// Follows redirects one at a time: every target passes the same checks as the first address.
pub struct RedirectChain<'policy> {
    policy: &'policy UrlPolicy,
    current: CheckedAddress,
    followed: usize,
}

impl<'policy> RedirectChain<'policy> {
    pub fn start(
        policy: &'policy UrlPolicy,
        lookup: &dyn AddressLookup,
        first_address: &str,
    ) -> Result<(Self, ConnectionTargets), ResolveError> {
        let (current, targets) = resolve_address_text(policy, lookup, first_address)?;
        Ok((
            Self {
                policy,
                current,
                followed: 0,
            },
            targets,
        ))
    }

    pub fn current(&self) -> &CheckedAddress {
        &self.current
    }

    /// The checked target of a `Location` header before any lookup, so the caller knows which host to
    /// look up for `follow`.
    pub fn target_of(&self, location: &str) -> Result<CheckedAddress, RedirectRefusal> {
        if self.followed >= MAX_REDIRECTS {
            return Err(RedirectRefusal::TooManyRedirects);
        }
        let target = absolute_location(&self.current, location)?;
        Ok(self
            .policy
            .check_address(&target)
            .map_err(ResolveError::Refused)?)
    }

    /// Checks and resolves the target of a `Location` header; on refusal the chain stays where it was.
    pub fn follow(
        &mut self,
        location: &str,
        lookup: &dyn AddressLookup,
    ) -> Result<ConnectionTargets, RedirectRefusal> {
        if self.followed >= MAX_REDIRECTS {
            return Err(RedirectRefusal::TooManyRedirects);
        }
        let target = absolute_location(&self.current, location)?;
        let (address, targets) = resolve_address_text(self.policy, lookup, &target)?;
        self.current = address;
        self.followed += 1;
        Ok(targets)
    }
}

/// Joins a `Location` to the current address without normalising: dot segments are refused later.
fn absolute_location(current: &CheckedAddress, location: &str) -> Result<String, RedirectRefusal> {
    if location.len() > MAX_ADDRESS_LENGTH {
        return Err(ResolveError::Refused(AddressRefusal::TooLong).into());
    }
    if location.is_empty() || location.starts_with('#') {
        return Err(RedirectRefusal::InvalidLocation);
    }
    let authority = current.authority();
    let path = current.path_and_query.split('?').next().unwrap_or_default();
    Ok(if starts_with_scheme(location) {
        location.to_owned()
    } else if let Some(host_and_rest) = location.strip_prefix("//") {
        format!("https://{host_and_rest}")
    } else if location.starts_with('/') {
        format!("https://{authority}{location}")
    } else if location.starts_with('?') {
        format!("https://{authority}{path}{location}")
    } else {
        let folder_length = path.rfind('/').map_or(0, |slash| slash + 1);
        let folder = path.get(..folder_length).unwrap_or("/");
        format!("https://{authority}{folder}{location}")
    })
}

fn starts_with_scheme(location: &str) -> bool {
    location.split_once(':').is_some_and(|(scheme, _)| {
        scheme.starts_with(|c: char| c.is_ascii_alphabetic())
            && scheme
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
    })
}

#[cfg(test)]
mod tests {
    use std::net::IpAddr;

    use super::super::checked_resolver::LookupFailed;
    use super::*;

    fn public_lookup(host: &str) -> Result<Vec<IpAddr>, LookupFailed> {
        match host {
            "rebind.example" | "intranet" => Ok(vec!["10.0.0.1".parse().unwrap()]),
            _ => Ok(vec!["8.8.8.8".parse().unwrap()]),
        }
    }

    fn open() -> UrlPolicy {
        UrlPolicy::new(Vec::<&str>::new(), Vec::<&str>::new())
    }

    fn refused(refusal: AddressRefusal) -> RedirectRefusal {
        RedirectRefusal::Target(ResolveError::Refused(refusal))
    }

    fn follow_once(
        policy: &UrlPolicy,
        from: &str,
        location: &str,
    ) -> Result<String, RedirectRefusal> {
        let (mut chain, _) = RedirectChain::start(policy, &public_lookup, from).unwrap();
        chain.follow(location, &public_lookup)?;
        Ok(chain.current().url())
    }

    fn followed(from: &str, location: &str) -> String {
        follow_once(&open(), from, location)
            .unwrap_or_else(|refusal| panic!("{location} refused: {refusal:?}"))
    }

    fn refusal_of(from: &str, location: &str) -> RedirectRefusal {
        follow_once(&open(), from, location).expect_err(location)
    }

    #[test]
    fn follows_an_absolute_https_redirect_to_another_host_and_resolves_it() {
        let policy = open();
        let (mut chain, first) = RedirectChain::start(
            &policy,
            &public_lookup,
            "https://github.com/o/r/raw/main/a.md",
        )
        .unwrap();
        assert_eq!(first.server_name, "github.com");
        let targets = chain
            .follow(
                "https://raw.githubusercontent.com/o/r/abc/a.md",
                &public_lookup,
            )
            .unwrap();
        assert_eq!(targets.server_name, "raw.githubusercontent.com");
        assert_eq!(
            chain.current().url(),
            "https://raw.githubusercontent.com/o/r/abc/a.md"
        );
    }

    #[test]
    fn follows_five_redirects_and_refuses_the_sixth() {
        let policy = open();
        let (mut chain, _) =
            RedirectChain::start(&policy, &public_lookup, "https://example.org/0").unwrap();
        for step in 1..=MAX_REDIRECTS {
            chain
                .follow(&format!("https://example.org/{step}"), &public_lookup)
                .unwrap();
        }
        assert_eq!(
            chain.follow("https://example.org/6", &public_lookup),
            Err(RedirectRefusal::TooManyRedirects)
        );
        assert_eq!(chain.current().url(), "https://example.org/5");
    }

    #[test]
    fn does_not_count_a_refused_redirect() {
        let policy = open();
        let (mut chain, _) =
            RedirectChain::start(&policy, &public_lookup, "https://example.org/0").unwrap();
        for _ in 0..10 {
            assert!(
                chain
                    .follow("http://example.org/x", &public_lookup)
                    .is_err()
            );
        }
        for step in 1..=MAX_REDIRECTS {
            chain
                .follow(&format!("https://example.org/{step}"), &public_lookup)
                .unwrap();
        }
    }

    #[test]
    fn resolves_a_root_relative_location_against_the_current_host_and_port() {
        assert_eq!(
            followed("https://example.org/a/b.md", "/docs/next.md"),
            "https://example.org/docs/next.md"
        );
        assert_eq!(
            followed("https://example.org:8443/a/b.md", "/c.md?x=1"),
            "https://example.org:8443/c.md?x=1"
        );
        assert_eq!(
            followed("https://[2606:4700:4700::1111]:8443/a", "/c.md"),
            "https://[2606:4700:4700::1111]:8443/c.md"
        );
    }

    #[test]
    fn resolves_a_path_relative_location_against_the_current_folder() {
        assert_eq!(
            followed("https://example.org/a/b.md", "next.md"),
            "https://example.org/a/next.md"
        );
        assert_eq!(
            followed("https://example.org/a/b.md", "sub/x.md"),
            "https://example.org/a/sub/x.md"
        );
        assert_eq!(
            followed("https://example.org/a/b.md?x=1", "next.md"),
            "https://example.org/a/next.md"
        );
        assert_eq!(
            followed("https://example.org", "next.md"),
            "https://example.org/next.md"
        );
        assert_eq!(
            followed("https://example.org/a/", "next.md"),
            "https://example.org/a/next.md"
        );
    }

    #[test]
    fn resolves_a_query_only_and_a_scheme_relative_location() {
        assert_eq!(
            followed("https://example.org/a/b.md?x=1", "?v=2"),
            "https://example.org/a/b.md?v=2"
        );
        assert_eq!(
            followed("https://example.org/a/b.md", "//cdn.example.net/x.md"),
            "https://cdn.example.net/x.md"
        );
    }

    #[test]
    fn refuses_a_redirect_to_a_scheme_other_than_https() {
        for location in [
            "http://example.org/a.md",
            "HTTP://example.org/",
            "ftp://example.org/a.md",
            "file:///c:/a.md",
            "javascript:alert(1)",
            "data:text/plain,x",
            "https:example.org",
            "a:b",
        ] {
            assert_eq!(
                refusal_of("https://example.org/a", location),
                refused(AddressRefusal::NotHttps),
                "{location}"
            );
        }
    }

    #[test]
    fn refuses_a_redirect_to_a_local_address_or_name() {
        for location in [
            "https://localhost/a.md",
            "https://127.0.0.1/a.md",
            "https://[::1]/a.md",
            "https://[::ffff:10.0.0.1]/",
            "https://printer.local/",
            "https://intranet2/",
            "https://169.254.169.254/latest/meta-data",
            "//localhost/a.md",
            "//10.0.0.1/a.md",
        ] {
            assert_eq!(
                refusal_of("https://example.org/a", location),
                refused(AddressRefusal::LocalNetwork),
                "{location}"
            );
        }
    }

    #[test]
    fn refuses_a_redirect_to_a_public_name_that_resolves_to_a_private_address() {
        assert_eq!(
            refusal_of("https://example.org/a", "https://rebind.example/a.md"),
            refused(AddressRefusal::LocalNetwork)
        );
        assert_eq!(
            refusal_of("https://example.org/a", "//rebind.example/a.md"),
            refused(AddressRefusal::LocalNetwork)
        );
    }

    #[test]
    fn refuses_a_redirect_to_a_blocked_domain() {
        let policy = UrlPolicy::new(Vec::<&str>::new(), ["blocked.example", "*.bad.example"]);
        for location in [
            "https://blocked.example/a.md",
            "https://x.bad.example/",
            "//blocked.example/",
        ] {
            assert_eq!(
                follow_once(&policy, "https://example.org/a", location),
                Err(refused(AddressRefusal::BlockedDomain)),
                "{location}"
            );
        }
    }

    #[test]
    fn refuses_a_redirect_outside_the_allowed_list_and_re_checks_a_new_host_fully() {
        let policy = UrlPolicy::new(["intranet", "*.example.org"], Vec::<&str>::new());
        assert_eq!(
            follow_once(&policy, "https://intranet/a", "https://elsewhere.net/"),
            Err(refused(AddressRefusal::NotAllowedDomain))
        );
        assert_eq!(
            follow_once(&policy, "https://intranet/a", "https://rebind.example/"),
            Err(refused(AddressRefusal::NotAllowedDomain))
        );
        assert!(follow_once(&policy, "https://intranet/a", "/b.md").is_ok());
    }

    #[test]
    fn re_checks_the_allowed_list_for_every_host_of_the_chain() {
        let policy = UrlPolicy::new(["intranet", "wiki.corp.internal"], Vec::<&str>::new());
        let private = |_: &str| Ok(vec!["192.168.1.10".parse().unwrap()]);
        let (mut chain, _) = RedirectChain::start(&policy, &private, "https://intranet/a").unwrap();
        assert!(
            chain
                .follow("https://wiki.corp.internal/b", &private)
                .is_ok()
        );
        assert_eq!(
            chain.follow("https://192.168.1.11/b", &private),
            Err(refused(AddressRefusal::NotAllowedDomain))
        );
        assert_eq!(
            chain.follow("https://nas.local/b", &private),
            Err(refused(AddressRefusal::NotAllowedDomain))
        );
        assert_eq!(chain.current().url(), "https://wiki.corp.internal/b");
    }

    #[test]
    fn reports_a_failed_lookup_of_the_target() {
        let failing = |_: &str| Err(LookupFailed);
        let policy = open();
        let (mut chain, _) =
            RedirectChain::start(&policy, &public_lookup, "https://example.org/a").unwrap();
        assert_eq!(
            chain.follow("https://gone.example/", &failing),
            Err(RedirectRefusal::Target(ResolveError::LookupFailed))
        );
    }

    #[test]
    fn refuses_a_redirect_with_user_info() {
        for location in [
            "https://user:pw@example.org/",
            "https://example.org@evil.example/",
            "//a@example.org/x",
            "https://@example.org/",
        ] {
            assert_eq!(
                refusal_of("https://example.org/a", location),
                refused(AddressRefusal::HasUserInfo),
                "{location}"
            );
        }
    }

    #[test]
    fn allows_an_at_sign_inside_a_relative_path() {
        assert_eq!(
            followed("https://example.org/a", "/@scope/pkg.md"),
            "https://example.org/@scope/pkg.md"
        );
        assert_eq!(
            followed("https://example.org/a/b", "x@evil.example/y"),
            "https://example.org/a/x@evil.example/y"
        );
    }

    #[test]
    fn refuses_a_redirect_with_dot_segments_however_they_are_written() {
        for location in [
            "../x.md",
            "./x.md",
            "/a/../b",
            "/a/./b",
            "%2e%2e/x",
            "/%2e%2e/x",
            "/%2E%2E/x",
            "/.%2e/x",
            "..",
            ".",
            "/..",
            "/%252e%252e/x",
            "https://example.org/a/../../b",
        ] {
            assert_eq!(
                refusal_of("https://example.org/a/b", location),
                refused(AddressRefusal::InvalidAddress),
                "{location}"
            );
        }
    }

    #[test]
    fn refuses_a_location_that_cannot_be_a_clean_address() {
        for location in [
            "/\\evil.example",
            "\\\\evil.example",
            "https://example.org\\@evil.example",
            "/a\r\nSet-Cookie: x=1",
            "/a b",
            "/a\0b",
            "/%0d%0a",
            "/%5cevil",
            "/é",
            "/%zz",
        ] {
            assert_eq!(
                refusal_of("https://example.org/a", location),
                refused(AddressRefusal::InvalidAddress),
                "{location:?}"
            );
        }
    }

    #[test]
    fn refuses_an_empty_location_and_a_fragment_only_location() {
        for location in ["", "#top", "#"] {
            assert_eq!(
                refusal_of("https://example.org/a", location),
                RedirectRefusal::InvalidLocation,
                "{location:?}"
            );
        }
    }

    #[test]
    fn refuses_a_location_over_2048_bytes_and_a_joined_address_over_the_limit() {
        let long_absolute = format!("https://example.org/{}", "a".repeat(2048));
        assert_eq!(
            refusal_of("https://example.org/a", &long_absolute),
            refused(AddressRefusal::TooLong)
        );
        let long_relative = "b".repeat(2040);
        assert_eq!(
            refusal_of("https://example.org/a/c.md", &long_relative),
            refused(AddressRefusal::TooLong)
        );
        let fits = format!("/{}", "a".repeat(2048 - "https://example.org/".len()));
        assert!(follow_once(&open(), "https://example.org/a", &fits).is_ok());
    }

    #[test]
    fn keeps_the_chain_where_it_was_after_a_refusal() {
        let policy = open();
        let (mut chain, _) =
            RedirectChain::start(&policy, &public_lookup, "https://example.org/a").unwrap();
        assert!(chain.follow("https://localhost/", &public_lookup).is_err());
        assert_eq!(chain.current().url(), "https://example.org/a");
        chain.follow("next.md", &public_lookup).unwrap();
        assert_eq!(chain.current().url(), "https://example.org/next.md");
    }

    #[test]
    fn names_the_checked_target_of_a_location_without_looking_it_up() {
        let policy = open();
        let (chain, _) =
            RedirectChain::start(&policy, &public_lookup, "https://example.org/a/b.md").unwrap();

        let target = chain.target_of("//Other.example:8443/c.md").unwrap();

        assert_eq!(target.url(), "https://other.example:8443/c.md");
        assert_eq!(
            chain.target_of("https://localhost/").err(),
            Some(refused(AddressRefusal::LocalNetwork))
        );
        assert_eq!(
            chain.target_of("#top").err(),
            Some(RedirectRefusal::InvalidLocation)
        );
        assert_eq!(chain.current().url(), "https://example.org/a/b.md");
    }

    #[test]
    fn names_no_target_after_five_redirects() {
        let policy = open();
        let (mut chain, _) =
            RedirectChain::start(&policy, &public_lookup, "https://example.org/0").unwrap();
        for step in 1..=MAX_REDIRECTS {
            chain.follow(&format!("/{step}"), &public_lookup).unwrap();
        }

        assert_eq!(
            chain.target_of("/6").err(),
            Some(RedirectRefusal::TooManyRedirects)
        );
    }

    #[test]
    fn refuses_to_start_on_an_address_that_breaks_a_rule() {
        let policy = open();
        let result = RedirectChain::start(&policy, &public_lookup, "https://127.0.0.1/");
        assert_eq!(
            result.err(),
            Some(ResolveError::Refused(AddressRefusal::LocalNetwork))
        );
    }
}
