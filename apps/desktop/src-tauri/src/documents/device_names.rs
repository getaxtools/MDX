const RESERVED_DEVICE_NAMES: [&str; 28] = [
    "CON",
    "PRN",
    "AUX",
    "NUL",
    "COM1",
    "COM2",
    "COM3",
    "COM4",
    "COM5",
    "COM6",
    "COM7",
    "COM8",
    "COM9",
    "LPT1",
    "LPT2",
    "LPT3",
    "LPT4",
    "LPT5",
    "LPT6",
    "LPT7",
    "LPT8",
    "LPT9",
    "COM\u{b9}",
    "COM\u{b2}",
    "COM\u{b3}",
    "LPT\u{b9}",
    "LPT\u{b2}",
    "LPT\u{b3}",
];

/// Whether Windows treats a file name as a device, whatever its extensions: `CON`, `com1.txt`.
pub fn is_reserved_device_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name).trim_end();
    RESERVED_DEVICE_NAMES
        .iter()
        .any(|reserved| reserved.eq_ignore_ascii_case(stem))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_port_numbered_with_a_superscript_digit_is_a_device() {
        for name in [
            "COM\u{b9}",
            "com\u{b2}.txt",
            "LPT\u{b3}.png",
            "lpt\u{b9} .md",
        ] {
            assert!(is_reserved_device_name(name), "{name:?}");
        }
    }

    #[test]
    fn a_name_with_trailing_dots_or_spaces_before_its_extension_is_a_device() {
        for name in ["CON..png", "COM1 .png", "nul. .txt", "aux"] {
            assert!(is_reserved_device_name(name), "{name:?}");
        }
    }

    #[test]
    fn a_name_that_only_starts_like_a_device_is_not_one() {
        for name in ["console", "com10.txt", "COM\u{b9}\u{b9}", " CON.png", "lpt"] {
            assert!(!is_reserved_device_name(name), "{name:?}");
        }
    }
}
