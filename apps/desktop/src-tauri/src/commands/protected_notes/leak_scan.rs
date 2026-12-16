use std::path::{Path, PathBuf};

use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, utf8_percent_encode};

const STANDARD_BASE64: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const URL_SAFE_BASE64: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const URI_COMPONENT: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'!')
    .remove(b'~')
    .remove(b'*')
    .remove(b'\'')
    .remove(b'(')
    .remove(b')');
const FORM_FIELD: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'*')
    .remove(b'-')
    .remove(b'.')
    .remove(b'_')
    .remove(b' ');
const SHORTEST_SECRET_CHARACTERS: usize = 6;

pub(super) fn files_under(folder: &Path) -> Vec<PathBuf> {
    paths_under(folder)
        .into_iter()
        .filter(|path| path.is_file())
        .collect()
}

fn paths_under(folder: &Path) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    let mut folders = vec![folder.to_path_buf()];
    while let Some(next) = folders.pop() {
        for entry in std::fs::read_dir(next).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                folders.push(path.clone());
            }
            paths.push(path);
        }
    }
    paths
}

pub(super) fn assert_no_file_name_or_content_has(folder: &Path, secrets: &[&str]) {
    let leaks = leaks_under(folder, secrets);
    assert!(leaks.is_empty(), "{leaks:#?}");
}

fn leaks_under(folder: &Path, secrets: &[&str]) -> Vec<String> {
    for secret in secrets {
        assert_can_be_searched_for(secret);
    }
    let mut leaks = Vec::new();
    for path in paths_under(folder) {
        let shown = path
            .strip_prefix(folder)
            .unwrap()
            .to_string_lossy()
            .to_lowercase();
        let name = path.file_name().unwrap().to_string_lossy().to_lowercase();
        let bytes = path.is_file().then(|| std::fs::read(&path).unwrap());
        for secret in secrets {
            if name_forms(secret).iter().any(|form| name.contains(form)) {
                leaks.push(format!("{shown} names {secret}"));
            }
            for form in bytes
                .iter()
                .flat_map(|bytes| content_forms_found(bytes, secret))
            {
                leaks.push(format!("{shown} holds {secret} as {form}"));
            }
        }
    }
    leaks
}

// Shorter secrets, or ones made only of hex digits, turn up by chance in ciphertext and hex ids.
fn assert_can_be_searched_for(secret: &str) {
    assert!(
        secret.chars().count() >= SHORTEST_SECRET_CHARACTERS,
        "{secret} is too short to search for"
    );
    assert!(
        !secret
            .chars()
            .all(|character| character.is_ascii_hexdigit()),
        "{secret} is only hex digits"
    );
}

fn name_forms(secret: &str) -> Vec<String> {
    let lower = secret.to_lowercase();
    vec![
        lower.replace(' ', "-"),
        lower.replace(' ', "_"),
        lower.replace(' ', "+"),
        percent_encoded(&lower, NON_ALPHANUMERIC),
        percent_encoded(&lower, URI_COMPONENT),
        lower,
    ]
}

fn content_forms_found(bytes: &[u8], secret: &str) -> Vec<&'static str> {
    let mut found = any_case_forms_found(bytes, secret);
    for (name, from_bytes) in [
        ("UTF-16LE", u16::from_le_bytes as fn([u8; 2]) -> u16),
        ("UTF-16BE", u16::from_be_bytes),
    ] {
        if holds_as_utf16(bytes, &secret.to_ascii_lowercase(), from_bytes) {
            found.push(name);
        }
    }
    for (name, alphabet) in [
        ("base64", STANDARD_BASE64),
        ("URL-safe base64", URL_SAFE_BASE64),
    ] {
        if base64_cores(secret.as_bytes(), alphabet)
            .iter()
            .any(|core| contains(bytes, core))
        {
            found.push(name);
        }
    }
    if holds_as_decimal_bytes(bytes, secret.as_bytes()) {
        found.push("decimal bytes");
    }
    found
}

fn any_case_forms_found(bytes: &[u8], secret: &str) -> Vec<&'static str> {
    let lowered_bytes = bytes.to_ascii_lowercase();
    let lowered_secret = secret.to_ascii_lowercase();
    let any_case_forms = [
        ("text", lowered_secret.clone().into_bytes()),
        ("hex", hex(secret.as_bytes())),
        (
            "percent-encoding",
            percent_encoded(&lowered_secret, NON_ALPHANUMERIC).into_bytes(),
        ),
        (
            "percent-encoding",
            percent_encoded(&lowered_secret, URI_COMPONENT).into_bytes(),
        ),
        (
            "form encoding",
            percent_encoded(&lowered_secret, FORM_FIELD)
                .replace(' ', "+")
                .into_bytes(),
        ),
    ];
    let mut found: Vec<&'static str> = any_case_forms
        .into_iter()
        .filter(|(_, form)| contains(&lowered_bytes, form))
        .map(|(name, _)| name)
        .collect();
    found.dedup();
    found
}

fn contains<T: PartialEq>(items: &[T], form: &[T]) -> bool {
    items.windows(form.len()).any(|window| window == form)
}

// Each two-byte unit is lowered whole: lowering single bytes would change half of a character
// such as U+4E2D, whose bytes include an ASCII capital.
fn holds_as_utf16(bytes: &[u8], lowered_secret: &str, from_bytes: fn([u8; 2]) -> u16) -> bool {
    let wanted: Vec<u16> = lowered_secret.encode_utf16().collect();
    (0..2).any(|alignment| {
        let lowered_units: Vec<u16> = bytes
            .get(alignment..)
            .unwrap_or_default()
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&pair| ascii_lowercase_unit(from_bytes(pair)))
            .collect();
        contains(&lowered_units, &wanted)
    })
}

fn ascii_lowercase_unit(unit: u16) -> u16 {
    u8::try_from(unit).map_or(unit, |byte| u16::from(byte.to_ascii_lowercase()))
}

fn hex(bytes: &[u8]) -> Vec<u8> {
    bytes
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>()
        .into_bytes()
}

fn percent_encoded(text: &str, encoded: &'static AsciiSet) -> String {
    utf8_percent_encode(text, encoded)
        .to_string()
        .to_lowercase()
}

// Base64 of the secret depends on how many bytes come before it, so each of the three alignments
// is searched for by the characters made from the secret's bits alone.
fn base64_cores(secret: &[u8], alphabet: &[u8; 64]) -> Vec<Vec<u8>> {
    (0..3)
        .map(|offset| {
            let mut shifted = vec![0; offset];
            shifted.extend_from_slice(secret);
            let encoded = base64_without_padding(&shifted, alphabet);
            let first = (8 * offset).div_ceil(6);
            let end = 8 * (offset + secret.len()) / 6;
            encoded[first..end].to_vec()
        })
        .collect()
}

fn base64_without_padding(bytes: &[u8], alphabet: &[u8; 64]) -> Vec<u8> {
    let bit_count = bytes.len() * 8;
    (0..bit_count.div_ceil(6))
        .map(|index| {
            let sextet = (0..6).fold(0, |value, bit| {
                let position = index * 6 + bit;
                let is_set =
                    position < bit_count && bytes[position / 8] & (0x80 >> (position % 8)) != 0;
                value << 1 | usize::from(is_set)
            });
            alphabet[sextet]
        })
        .collect()
}

fn holds_as_decimal_bytes(bytes: &[u8], secret: &[u8]) -> bool {
    let numbers: Vec<u64> = bytes
        .split(|byte| !byte.is_ascii_digit())
        .filter(|digits| !digits.is_empty())
        .map(|digits| String::from_utf8_lossy(digits).parse().unwrap_or(u64::MAX))
        .collect();
    let wanted: Vec<u64> = secret.iter().map(|&byte| u64::from(byte)).collect();
    numbers.windows(wanted.len()).any(|window| window == wanted)
}

fn leaks_in_one_file(name: &str, contents: &[u8], secret: &str) -> Vec<String> {
    let folder = tempfile::tempdir().unwrap();
    std::fs::write(folder.path().join(name), contents).unwrap();
    leaks_under(folder.path(), &[secret])
}

#[test]
fn a_secret_is_found_in_every_encoding_of_the_file_contents() {
    let pin = "PIN 4821";
    let key = "Key ~~~ 4821?";
    let cases: [(&str, &[u8], &str); 22] = [
        ("text", b"PIN 4821", pin),
        ("text", b"pin 4821", pin),
        ("UTF-16LE", b"P\x00I\x00N\x00 \x004\x008\x002\x001\x00", pin),
        ("UTF-16LE", b"p\x00I\x00n\x00 \x004\x008\x002\x001\x00", pin),
        ("UTF-16BE", b"\x00P\x00I\x00N\x00 \x004\x008\x002\x001", pin),
        ("hex", b"50494e2034383231", pin),
        ("hex", b"50494E2034383231", pin),
        ("percent-encoding", b"PIN%204821", pin),
        ("form encoding", b"PIN+4821", pin),
        ("percent-encoding", b"Key%20~~~%204821%3F", key),
        ("form encoding", b"Key+%7E%7E%7E+4821%3F", key),
        ("decimal bytes", b"[80,73,78,32,52,56,50,49]", pin),
        (
            "decimal bytes",
            b"[\n  80,\n  73,\n  78,\n  32,\n  52,\n  56,\n  50,\n  49\n]",
            pin,
        ),
        ("base64", b"UElOIDQ4MjE=", pin),
        ("base64", b"eFBJTiA0ODIx", pin),
        ("base64", b"eHhQSU4gNDgyMQ==", pin),
        ("base64", b"S2V5IH5+fiA0ODIxPw==", key),
        ("base64", b"eEtleSB+fn4gNDgyMT8=", key),
        ("base64", b"eHhLZXkgfn5+IDQ4MjE/", key),
        ("URL-safe base64", b"S2V5IH5-fiA0ODIxPw==", key),
        ("URL-safe base64", b"eEtleSB-fn4gNDgyMT8=", key),
        ("URL-safe base64", b"eHhLZXkgfn5-IDQ4MjE_", key),
    ];
    for (form, encoded, secret) in cases {
        let contents = [b"{\"value\":\"".as_slice(), encoded, b"\"}"].concat();

        let leaks = leaks_in_one_file("record.json", &contents, secret);

        let expected = format!("record.json holds {secret} as {form}");
        assert!(leaks.contains(&expected), "{form} {encoded:?}: {leaks:?}");
    }
}

#[test]
fn a_secret_in_another_script_is_found_as_utf16_at_either_byte_alignment() {
    for secret in ["中文 4821", "Łódź 4821"] {
        let little_endian = secret.encode_utf16().flat_map(u16::to_le_bytes);
        let big_endian = secret.encode_utf16().flat_map(u16::to_be_bytes);
        for (form, encoded) in [
            ("UTF-16LE", little_endian.collect::<Vec<u8>>()),
            ("UTF-16BE", big_endian.collect()),
        ] {
            for prefix in [b"{".as_slice(), b"{\""] {
                let contents = [prefix, &encoded].concat();

                let leaks = leaks_in_one_file("record.json", &contents, secret);

                let expected = format!("record.json holds {secret} as {form}");
                assert!(leaks.contains(&expected), "{form} {prefix:?}: {leaks:?}");
            }
        }
    }
}

#[test]
fn a_secret_is_found_in_every_spelling_of_a_file_or_folder_name() {
    let names = [
        "Bank details.mdxp",
        "bank-details.mdxp",
        "BANK_DETAILS.mdxp",
        "bank+details.mdxp",
        "Bank%20Details.mdxp",
    ];
    for name in names {
        let leaks = leaks_in_one_file(name, b"", "Bank details");

        assert_eq!(
            leaks,
            [format!("{} names Bank details", name.to_lowercase())]
        );
    }
    for name in ["Q%26A%20%2D%20tax.mdxp", "Q%26A%20-%20tax.mdxp"] {
        let leaks = leaks_in_one_file(name, b"", "Q&A - tax");

        assert_eq!(leaks, [format!("{} names Q&A - tax", name.to_lowercase())]);
    }

    for folder_name in ["money-matters", "Money%20Matters"] {
        let folder = tempfile::tempdir().unwrap();
        std::fs::create_dir(folder.path().join(folder_name)).unwrap();
        std::fs::write(folder.path().join(folder_name).join("1.mdxp"), b"").unwrap();

        let leaks = leaks_under(folder.path(), &["Money matters"]);

        let expected = format!("{} names Money matters", folder_name.to_lowercase());
        assert_eq!(leaks, [expected]);
    }
}

#[test]
fn an_empty_folder_named_after_a_secret_is_found() {
    let folder = tempfile::tempdir().unwrap();
    std::fs::create_dir(folder.path().join("money+matters")).unwrap();

    let leaks = leaks_under(folder.path(), &["Money matters"]);

    assert_eq!(leaks, ["money+matters names Money matters"]);
}

#[test]
fn a_folder_holding_only_other_text_reports_no_leaks() {
    let folder = tempfile::tempdir().unwrap();
    let other_text =
        b"PIN 1234 50494e2031323334 UElOIDEyMzQ= [80,73,78,32,49,50,51,52] Bank account";
    std::fs::write(folder.path().join("bank.json"), other_text).unwrap();

    let leaks = leaks_under(folder.path(), &["PIN 4821", "Bank details"]);

    assert_eq!(leaks, Vec::<String>::new());
}

#[test]
#[should_panic(expected = "too short")]
fn a_secret_too_short_to_search_for_is_refused() {
    let folder = tempfile::tempdir().unwrap();

    leaks_under(folder.path(), &["PIN"]);
}

#[test]
#[should_panic(expected = "only hex digits")]
fn a_secret_made_only_of_hex_digits_is_refused() {
    let folder = tempfile::tempdir().unwrap();

    leaks_under(folder.path(), &["facade"]);
}
