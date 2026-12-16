use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

/// A first address and prefix length of every IPv4 range that is not on the public internet.
const NON_PUBLIC_IPV4_RANGES: [([u8; 4], u32); 15] = [
    ([0, 0, 0, 0], 8),
    ([10, 0, 0, 0], 8),
    ([100, 64, 0, 0], 10),
    ([127, 0, 0, 0], 8),
    ([169, 254, 0, 0], 16),
    ([172, 16, 0, 0], 12),
    ([192, 0, 0, 0], 24),
    ([192, 0, 2, 0], 24),
    ([192, 88, 99, 0], 24),
    ([192, 168, 0, 0], 16),
    ([198, 18, 0, 0], 15),
    ([198, 51, 100, 0], 24),
    ([203, 0, 113, 0], 24),
    ([224, 0, 0, 0], 4),
    ([240, 0, 0, 0], 4),
];

/// Whether an address belongs to the public internet; anything unclear counts as not public.
pub fn is_public_ip(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(v4) => is_public_ipv4(v4),
        IpAddr::V6(v6) => is_public_ipv6(v6),
    }
}

pub fn is_public_ipv4(address: Ipv4Addr) -> bool {
    let bits = u32::from(address);
    !NON_PUBLIC_IPV4_RANGES
        .iter()
        .any(|&(first, prefix_length)| {
            (bits ^ u32::from(Ipv4Addr::from(first))) >> (32 - prefix_length) == 0
        })
}

/// Only global unicast `2000::/3` can be public, minus the protocol and documentation blocks in it.
/// Everything else is refused as a whole: `::/8` holds the unspecified, loopback, IPv4-compatible
/// and NAT64 addresses, `fc00::/7` unique local, `fe80::/10` link local, `ff00::/8` multicast.
pub fn is_public_ipv6(address: Ipv6Addr) -> bool {
    if let Some(mapped) = address.to_ipv4_mapped() {
        return is_public_ipv4(mapped);
    }
    let [first, second, third, ..] = address.segments();
    match first {
        _ if first & 0xe000 != 0x2000 => false,
        // Protocol assignments (including Teredo) and documentation.
        0x2001 => second >= 0x0200 && second != 0x0db8,
        // 6to4: the address of the relay is in the next 32 bits.
        0x2002 => {
            let [a, b] = second.to_be_bytes();
            let [c, d] = third.to_be_bytes();
            is_public_ipv4(Ipv4Addr::new(a, b, c, d))
        }
        // Documentation, 3fff::/20.
        0x3fff => second & 0xf000 != 0,
        _ => true,
    }
}

/// Whether a connection may be made to the address even for a host the policy allows on the local
/// network: never the unspecified, multicast or broadcast addresses.
pub fn is_connectable_unicast(address: IpAddr) -> bool {
    let address = address.to_canonical();
    !(address.is_unspecified()
        || address.is_multicast()
        || address == IpAddr::V4(Ipv4Addr::BROADCAST))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn public(text: &str) -> bool {
        is_public_ip(text.parse().expect("test address"))
    }

    type Boundary = (
        &'static str,
        &'static str,
        &'static str,
        Option<&'static str>,
        Option<&'static str>,
    );

    /// First and last address inside a range, then the neighbours below and above it that are public.
    const BOUNDARIES: [Boundary; 15] = [
        (
            "0.0.0.0/8",
            "0.0.0.0",
            "0.255.255.255",
            None,
            Some("1.0.0.0"),
        ),
        (
            "10.0.0.0/8",
            "10.0.0.0",
            "10.255.255.255",
            Some("9.255.255.255"),
            Some("11.0.0.0"),
        ),
        (
            "100.64.0.0/10",
            "100.64.0.0",
            "100.127.255.255",
            Some("100.63.255.255"),
            Some("100.128.0.0"),
        ),
        (
            "127.0.0.0/8",
            "127.0.0.0",
            "127.255.255.255",
            Some("126.255.255.255"),
            Some("128.0.0.0"),
        ),
        (
            "169.254.0.0/16",
            "169.254.0.0",
            "169.254.255.255",
            Some("169.253.255.255"),
            Some("169.255.0.0"),
        ),
        (
            "172.16.0.0/12",
            "172.16.0.0",
            "172.31.255.255",
            Some("172.15.255.255"),
            Some("172.32.0.0"),
        ),
        (
            "192.0.0.0/24",
            "192.0.0.0",
            "192.0.0.255",
            Some("191.255.255.255"),
            Some("192.0.1.0"),
        ),
        (
            "192.0.2.0/24",
            "192.0.2.0",
            "192.0.2.255",
            Some("192.0.1.255"),
            Some("192.0.3.0"),
        ),
        (
            "192.88.99.0/24",
            "192.88.99.0",
            "192.88.99.255",
            Some("192.88.98.255"),
            Some("192.88.100.0"),
        ),
        (
            "192.168.0.0/16",
            "192.168.0.0",
            "192.168.255.255",
            Some("192.167.255.255"),
            Some("192.169.0.0"),
        ),
        (
            "198.18.0.0/15",
            "198.18.0.0",
            "198.19.255.255",
            Some("198.17.255.255"),
            Some("198.20.0.0"),
        ),
        (
            "198.51.100.0/24",
            "198.51.100.0",
            "198.51.100.255",
            Some("198.51.99.255"),
            Some("198.51.101.0"),
        ),
        (
            "203.0.113.0/24",
            "203.0.113.0",
            "203.0.113.255",
            Some("203.0.112.255"),
            Some("203.0.114.0"),
        ),
        (
            "224.0.0.0/4",
            "224.0.0.0",
            "239.255.255.255",
            Some("223.255.255.255"),
            None,
        ),
        ("240.0.0.0/4", "240.0.0.0", "255.255.255.255", None, None),
    ];

    #[test]
    fn refuses_the_first_and_last_address_of_every_non_public_ipv4_range() {
        for (range, first, last, _, _) in BOUNDARIES {
            assert!(!public(first), "{range} first {first}");
            assert!(!public(last), "{range} last {last}");
        }
    }

    #[test]
    fn allows_the_public_neighbours_of_every_non_public_ipv4_range() {
        for (range, _, _, below, above) in BOUNDARIES {
            for neighbour in below.into_iter().chain(above) {
                assert!(public(neighbour), "{range} neighbour {neighbour}");
            }
        }
    }

    #[test]
    fn refuses_the_named_ipv4_special_addresses() {
        for text in [
            "0.0.0.0",
            "127.0.0.1",
            "10.1.2.3",
            "192.168.1.10",
            "169.254.169.254",
            "255.255.255.255",
            "100.100.100.200",
        ] {
            assert!(!public(text), "{text}");
        }
    }

    #[test]
    fn allows_ordinary_public_ipv4_addresses() {
        for text in [
            "1.1.1.1",
            "8.8.8.8",
            "93.184.216.34",
            "140.82.112.3",
            "185.199.108.153",
        ] {
            assert!(public(text), "{text}");
        }
    }

    #[test]
    fn refuses_the_unspecified_loopback_and_ipv4_compatible_ipv6_addresses() {
        for text in ["::", "::1", "::2", "::808:808", "::ffff:0:0:1"] {
            assert!(!public(text), "{text}");
        }
    }

    #[test]
    fn checks_an_ipv4_mapped_address_as_its_ipv4_address() {
        for text in [
            "::ffff:127.0.0.1",
            "::ffff:10.0.0.1",
            "::ffff:0.0.0.0",
            "::ffff:169.254.169.254",
            "::ffff:7f00:1",
            "::FFFF:C0A8:101",
            "::ffff:255.255.255.255",
        ] {
            assert!(!public(text), "{text}");
        }
        for text in ["::ffff:8.8.8.8", "::ffff:808:808"] {
            assert!(public(text), "{text}");
        }
    }

    #[test]
    fn refuses_nat64_addresses_of_both_prefixes() {
        for text in [
            "64:ff9b::808:808",
            "64:ff9b::7f00:1",
            "64:ff9b::",
            "64:ff9b::ffff:ffff",
            "64:ff9b:1::1",
            "64:ff9b:1:ffff:ffff:ffff:ffff:ffff",
        ] {
            assert!(!public(text), "{text}");
        }
    }

    #[test]
    fn refuses_unique_local_and_link_local_and_site_local_ipv6_addresses() {
        for text in [
            "fc00::",
            "fd12:3456::1",
            "fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
            "fe80::1",
            "febf:ffff::1",
            "fec0::1",
            "feff::1",
        ] {
            assert!(!public(text), "{text}");
        }
    }

    #[test]
    fn refuses_multicast_ipv6_addresses() {
        for text in [
            "ff00::",
            "ff02::1",
            "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
        ] {
            assert!(!public(text), "{text}");
        }
    }

    #[test]
    fn refuses_everything_outside_global_unicast_ipv6_space() {
        for text in ["1fff:ffff::1", "4000::1", "8000::1", "100::1", "e000::1"] {
            assert!(!public(text), "{text}");
        }
        assert!(public("2000::1"));
        assert!(public("3fff:ffff::1"));
    }

    #[test]
    fn refuses_the_ipv6_documentation_ranges_and_allows_their_neighbours() {
        for text in [
            "2001:db8::",
            "2001:db8:ffff:ffff:ffff:ffff:ffff:ffff",
            "3fff::",
            "3fff:fff:ffff:ffff:ffff:ffff:ffff:ffff",
        ] {
            assert!(!public(text), "{text}");
        }
        for text in [
            "2001:db7:ffff:ffff:ffff:ffff:ffff:ffff",
            "2001:db9::",
            "3fff:1000::",
        ] {
            assert!(public(text), "{text}");
        }
    }

    #[test]
    fn refuses_the_ietf_protocol_block_including_teredo_and_allows_what_follows_it() {
        for text in [
            "2001::",
            "2001:0:4136:e378:8000:63bf:3fff:fdd2",
            "2001:1ff:ffff:ffff:ffff:ffff:ffff:ffff",
        ] {
            assert!(!public(text), "{text}");
        }
        assert!(public("2001:200::"));
    }

    #[test]
    fn checks_the_ipv4_address_inside_a_6to4_address() {
        for text in [
            "2002:7f00:1::",
            "2002:a00:1::1",
            "2002:c0a8:101::1",
            "2002:a9fe:a9fe::",
            "2002::",
            "2002:ffff:ffff::",
        ] {
            assert!(!public(text), "{text}");
        }
        assert!(public("2002:808:808::1"));
    }

    #[test]
    fn allows_ordinary_public_ipv6_addresses() {
        for text in [
            "2606:4700:4700::1111",
            "2001:4860:4860::8888",
            "2a00:1450:4001:81b::200e",
            "2620:fe::fe",
        ] {
            assert!(public(text), "{text}");
        }
    }

    struct Sequence(u64);

    impl Sequence {
        fn next(&mut self) -> u64 {
            self.0 = self
                .0
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            self.0 >> 16
        }
    }

    fn is_known_non_public_ipv4(address: Ipv4Addr) -> bool {
        let [first, second, ..] = address.octets();
        address.is_private()
            || address.is_loopback()
            || address.is_link_local()
            || address.is_unspecified()
            || address.is_multicast()
            || address.is_broadcast()
            || address.is_documentation()
            || first == 0
            || first >= 240
            || (first == 100 && (64..128).contains(&second))
            || (first == 198 && (second == 18 || second == 19))
    }

    #[test]
    fn no_sampled_ipv4_address_of_a_non_public_range_is_public() {
        let mut sequence = Sequence(7);
        for _ in 0..200_000 {
            let address = Ipv4Addr::from(sequence.next() as u32);
            if is_known_non_public_ipv4(address) {
                assert!(!is_public_ipv4(address), "{address}");
            }
        }
    }

    #[test]
    fn no_ipv4_address_in_a_non_public_range_is_public_when_mapped_or_embedded_in_6to4() {
        let mut sequence = Sequence(11);
        for _ in 0..200_000 {
            let address = Ipv4Addr::from(sequence.next() as u32);
            if !is_known_non_public_ipv4(address) {
                continue;
            }
            assert!(
                !is_public_ipv6(address.to_ipv6_mapped()),
                "mapped {address}"
            );
            let [a, b, c, d] = address.octets();
            let six_to_four = Ipv6Addr::new(
                0x2002,
                u16::from_be_bytes([a, b]),
                u16::from_be_bytes([c, d]),
                0,
                0,
                0,
                0,
                1,
            );
            assert!(!is_public_ipv6(six_to_four), "6to4 {address}");
        }
    }

    #[test]
    fn no_sampled_ipv6_address_outside_global_unicast_or_in_a_special_block_is_public() {
        let mut sequence = Sequence(13);
        for _ in 0..200_000 {
            let bits = (u128::from(sequence.next()) << 64) | u128::from(sequence.next());
            let address = Ipv6Addr::from(bits);
            let first = address.segments()[0];
            let is_special = address.is_loopback()
                || address.is_unspecified()
                || address.is_multicast()
                || first & 0xfe00 == 0xfc00
                || first & 0xffc0 == 0xfe80
                || first & 0xffc0 == 0xfec0
                || first & 0xe000 != 0x2000
                || (first == 0x2001 && address.segments()[1] == 0x0db8)
                || address
                    .to_ipv4_mapped()
                    .is_some_and(is_known_non_public_ipv4);
            if is_special {
                assert!(!is_public_ipv6(address), "{address}");
            }
        }
    }

    #[test]
    fn exempt_hosts_may_reach_private_unicast_addresses_but_never_special_targets() {
        for text in [
            "192.168.1.10",
            "10.0.0.1",
            "127.0.0.1",
            "100.64.0.1",
            "fd00::1",
            "fe80::1",
            "::1",
            "::ffff:10.0.0.1",
        ] {
            assert!(
                is_connectable_unicast(text.parse().expect("test address")),
                "{text}"
            );
        }
        for text in [
            "0.0.0.0",
            "224.0.0.1",
            "255.255.255.255",
            "::",
            "ff02::1",
            "::ffff:0.0.0.0",
            "::ffff:224.0.0.1",
        ] {
            assert!(
                !is_connectable_unicast(text.parse().expect("test address")),
                "{text}"
            );
        }
    }
}
