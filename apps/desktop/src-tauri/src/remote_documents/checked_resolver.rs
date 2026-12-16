use std::net::{IpAddr, SocketAddr};

use thiserror::Error;

use super::address_policy::{AddressRefusal, CheckedAddress, Host, UrlPolicy};

/// More addresses than this from one answer are not tried.
pub const MAX_CONNECTION_ADDRESSES: usize = 16;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LookupFailed;

/// Name lookup that returns every address of a host; the network version comes with the fetcher.
pub trait AddressLookup {
    fn lookup(&self, host: &str) -> Result<Vec<IpAddr>, LookupFailed>;
}

impl<F> AddressLookup for F
where
    F: Fn(&str) -> Result<Vec<IpAddr>, LookupFailed>,
{
    fn lookup(&self, host: &str) -> Result<Vec<IpAddr>, LookupFailed> {
        self(host)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum ResolveError {
    #[error(transparent)]
    Refused(#[from] AddressRefusal),
    #[error("the host could not be found")]
    LookupFailed,
}

/// Where to connect: checked addresses only, so the connection never looks the host up again.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConnectionTargets {
    /// For the certificate check and the `Host` header only, never for a lookup.
    pub server_name: String,
    pub addresses: Vec<SocketAddr>,
}

pub fn resolve_address_text(
    policy: &UrlPolicy,
    lookup: &dyn AddressLookup,
    text: &str,
) -> Result<(CheckedAddress, ConnectionTargets), ResolveError> {
    let address = policy.check_address(text)?;
    let targets = resolve_for_connection(policy, lookup, &address)?;
    Ok((address, targets))
}

pub fn resolve_for_connection(
    policy: &UrlPolicy,
    lookup: &dyn AddressLookup,
    address: &CheckedAddress,
) -> Result<ConnectionTargets, ResolveError> {
    let answered = match &address.host {
        Host::Ip(literal) => vec![*literal],
        Host::Name(name) => lookup
            .lookup(name)
            .map_err(|_| ResolveError::LookupFailed)?,
    };
    if answered.is_empty() {
        return Err(ResolveError::LookupFailed);
    }
    let mut checked: Vec<IpAddr> = Vec::new();
    for candidate in answered.into_iter().map(|found| found.to_canonical()) {
        if policy.accepts_resolved(address, candidate) && !checked.contains(&candidate) {
            checked.push(candidate);
        }
        if checked.len() == MAX_CONNECTION_ADDRESSES {
            break;
        }
    }
    if checked.is_empty() {
        return Err(AddressRefusal::LocalNetwork.into());
    }
    Ok(ConnectionTargets {
        server_name: address.host_text(),
        addresses: checked
            .into_iter()
            .map(|ip| SocketAddr::new(ip, address.port))
            .collect(),
    })
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};

    use super::*;

    fn ip(text: &str) -> IpAddr {
        text.parse().unwrap()
    }

    fn open() -> UrlPolicy {
        UrlPolicy::new(Vec::<&str>::new(), Vec::<&str>::new())
    }

    fn answering(addresses: &[&str]) -> impl Fn(&str) -> Result<Vec<IpAddr>, LookupFailed> {
        let parsed: Vec<IpAddr> = addresses.iter().map(|text| ip(text)).collect();
        move |_| Ok(parsed.clone())
    }

    fn resolve(
        policy: &UrlPolicy,
        lookup: &dyn AddressLookup,
        text: &str,
    ) -> Result<ConnectionTargets, ResolveError> {
        resolve_address_text(policy, lookup, text).map(|(_, targets)| targets)
    }

    fn sockets(targets: &ConnectionTargets) -> Vec<String> {
        targets.addresses.iter().map(ToString::to_string).collect()
    }

    #[test]
    fn keeps_only_the_public_addresses_of_a_mixed_answer_in_order() {
        let lookup = answering(&[
            "10.0.0.5",
            "93.184.216.34",
            "127.0.0.1",
            "2606:2800:220:1::1",
            "fd00::1",
            "::ffff:192.168.1.1",
        ]);
        let targets = resolve(&open(), &lookup, "https://example.org/a.md").unwrap();
        assert_eq!(
            sockets(&targets),
            ["93.184.216.34:443", "[2606:2800:220:1::1]:443"]
        );
    }

    #[test]
    fn refuses_a_name_whose_answer_has_only_private_addresses() {
        let lookup = answering(&["192.168.1.10", "10.0.0.1", "169.254.169.254", "::1"]);
        assert_eq!(
            resolve(&open(), &lookup, "https://example.org/a.md"),
            Err(ResolveError::Refused(AddressRefusal::LocalNetwork))
        );
    }

    #[test]
    fn returns_every_address_of_an_answer_that_is_only_public() {
        let lookup = answering(&["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111"]);
        let targets = resolve(&open(), &lookup, "https://example.org:8443/a.md").unwrap();
        assert_eq!(
            sockets(&targets),
            [
                "93.184.216.34:8443",
                "8.8.8.8:8443",
                "[2606:4700:4700::1111]:8443"
            ]
        );
    }

    #[test]
    fn removes_repeated_addresses() {
        let lookup = answering(&["8.8.8.8", "8.8.8.8", "::ffff:8.8.8.8", "8.8.4.4", "8.8.8.8"]);
        let targets = resolve(&open(), &lookup, "https://example.org/").unwrap();
        assert_eq!(targets.addresses.len(), 2);
        assert_eq!(targets.addresses.first().unwrap().ip(), ip("8.8.8.8"));
    }

    #[test]
    fn stops_at_sixteen_checked_addresses() {
        let many: Vec<IpAddr> = (1..=40u8)
            .map(|last| IpAddr::from([8, 8, 8, last]))
            .collect();
        let lookup = move |_: &str| Ok(many.clone());
        let targets = resolve(&open(), &lookup, "https://example.org/").unwrap();
        assert_eq!(targets.addresses.len(), MAX_CONNECTION_ADDRESSES);
    }

    #[test]
    fn reports_a_failed_or_empty_lookup_as_host_not_found() {
        let failing = |_: &str| Err(LookupFailed);
        let empty = |_: &str| Ok(Vec::new());
        assert_eq!(
            resolve(&open(), &failing, "https://example.org/"),
            Err(ResolveError::LookupFailed)
        );
        assert_eq!(
            resolve(&open(), &empty, "https://example.org/"),
            Err(ResolveError::LookupFailed)
        );
    }

    #[test]
    fn names_the_host_for_the_certificate_but_hands_out_only_socket_addresses() {
        let lookup = answering(&["93.184.216.34"]);
        let targets = resolve(&open(), &lookup, "https://Example.org/a.md").unwrap();
        assert_eq!(targets.server_name, "example.org");
        assert!(
            targets
                .addresses
                .iter()
                .all(|socket| socket.ip() == ip("93.184.216.34"))
        );
    }

    #[test]
    fn looks_a_name_up_once_with_the_checked_lower_case_name() {
        let asked = RefCell::new(Vec::new());
        let lookup = |host: &str| {
            asked.borrow_mut().push(host.to_owned());
            Ok(vec![ip("8.8.8.8")])
        };
        resolve(&open(), &lookup, "https://Example.ORG./a.md").unwrap();
        assert_eq!(*asked.borrow(), ["example.org"]);
    }

    #[test]
    fn connects_to_a_public_ip_literal_without_any_lookup() {
        let calls = Cell::new(0);
        let lookup = |_: &str| {
            calls.set(calls.get() + 1);
            Ok(vec![ip("10.0.0.1")])
        };
        let targets = resolve(&open(), &lookup, "https://[2606:4700:4700::1111]:8443/").unwrap();
        assert_eq!(sockets(&targets), ["[2606:4700:4700::1111]:8443"]);
        assert_eq!(calls.get(), 0);
    }

    #[test]
    fn refuses_before_any_lookup_when_the_address_breaks_a_rule() {
        let blocking = UrlPolicy::new(Vec::<&str>::new(), ["blocked.example"]);
        let restricted = UrlPolicy::new(["docs.example.org"], Vec::<&str>::new());
        let calls = Cell::new(0);
        let lookup = |_: &str| {
            calls.set(calls.get() + 1);
            Ok(vec![ip("8.8.8.8")])
        };
        let cases = [
            (&open(), "http://example.org/", AddressRefusal::NotHttps),
            (&open(), "https://localhost/", AddressRefusal::LocalNetwork),
            (&open(), "https://127.0.0.1/", AddressRefusal::LocalNetwork),
            (
                &blocking,
                "https://blocked.example/",
                AddressRefusal::BlockedDomain,
            ),
            (
                &restricted,
                "https://other.example/",
                AddressRefusal::NotAllowedDomain,
            ),
        ];
        for (policy, text, refusal) in cases {
            assert_eq!(
                resolve(policy, &lookup, text),
                Err(ResolveError::Refused(refusal)),
                "{text}"
            );
        }
        assert_eq!(calls.get(), 0);
    }

    #[test]
    fn lets_an_allowed_host_resolve_to_private_addresses_but_drops_special_ones() {
        let policy = UrlPolicy::new(["intranet"], Vec::<&str>::new());
        let lookup = answering(&["0.0.0.0", "192.168.1.10", "224.0.0.1", "fd00::1"]);
        let targets = resolve(&policy, &lookup, "https://intranet/a.md").unwrap();
        assert_eq!(sockets(&targets), ["192.168.1.10:443", "[fd00::1]:443"]);
        let only_special = answering(&["0.0.0.0", "255.255.255.255"]);
        assert_eq!(
            resolve(&policy, &only_special, "https://intranet/"),
            Err(ResolveError::Refused(AddressRefusal::LocalNetwork))
        );
    }
}
