use std::ffi::OsStr;
use std::io;
use std::os::windows::ffi::OsStrExt;

use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS};
use windows::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_QUERY_VALUE, RRF_RT_REG_DWORD, RRF_RT_REG_SZ,
    RegCloseKey, RegGetValueW, RegOpenKeyExW, RegQueryInfoKeyW,
};
use windows::core::PCWSTR;

use crate::com_error::io_error_of_win32;

/// Which part of the registry a value is read from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RegistryRoot {
    /// The settings of the signed-in user.
    CurrentUser,
    /// The settings of the whole computer, where policies set by an administrator are kept.
    LocalMachine,
}

/// A 32-bit number from the registry; `None` when the key or the value is not there.
pub fn read_registry_number(root: RegistryRoot, key: &str, value: &str) -> io::Result<Option<u32>> {
    let key = wide_text(key);
    let value = wide_text(value);
    let mut number = 0_u32;
    let mut size = 4_u32;
    // SAFETY: both names end with a zero and live for the call; the data pointer and its size
    // describe `number`, and only a 32-bit number is accepted, so nothing larger is written.
    let result = unsafe {
        RegGetValueW(
            hkey_of(root),
            PCWSTR(key.as_ptr()),
            PCWSTR(value.as_ptr()),
            RRF_RT_REG_DWORD,
            None,
            Some((&raw mut number).cast()),
            Some(&raw mut size),
        )
    };
    match result {
        ERROR_SUCCESS => Ok(Some(number)),
        ERROR_FILE_NOT_FOUND => Ok(None),
        other => Err(io_error_of_win32(other)),
    }
}

/// A longer text value is an error rather than read in part.
const MAX_TEXT_UNITS: usize = 2048;

/// A text value from the registry; `None` when the key or the value is not there.
pub fn read_registry_text(
    root: RegistryRoot,
    key: &str,
    value: &str,
) -> io::Result<Option<String>> {
    let key = wide_text(key);
    let value = wide_text(value);
    let mut text = vec![0_u16; MAX_TEXT_UNITS];
    let mut size = u32::try_from(MAX_TEXT_UNITS * 2).map_err(io::Error::other)?;
    // SAFETY: both names end with a zero and live for the call; the data pointer and its size in
    // bytes describe `text`, so Windows writes nothing past it and reports a longer value instead.
    let result = unsafe {
        RegGetValueW(
            hkey_of(root),
            PCWSTR(key.as_ptr()),
            PCWSTR(value.as_ptr()),
            RRF_RT_REG_SZ,
            None,
            Some(text.as_mut_ptr().cast()),
            Some(&raw mut size),
        )
    };
    match result {
        ERROR_SUCCESS => text_before_the_end(&text, size).map(Some),
        ERROR_FILE_NOT_FOUND => Ok(None),
        other => Err(io_error_of_win32(other)),
    }
}

/// How many values a key holds; `None` when the key is not there.
pub fn count_registry_values(root: RegistryRoot, key: &str) -> io::Result<Option<u32>> {
    let Some(opened) = OpenedKey::open(root, key)? else {
        return Ok(None);
    };
    let mut count = 0_u32;
    // SAFETY: the key is open for the call, and only the value count is asked for, written to
    // `count`; every other part is passed as absent.
    let result = unsafe {
        RegQueryInfoKeyW(
            opened.0,
            None,
            None,
            None,
            None,
            None,
            None,
            Some(&raw mut count),
            None,
            None,
            None,
            None,
        )
    };
    match result {
        ERROR_SUCCESS => Ok(Some(count)),
        other => Err(io_error_of_win32(other)),
    }
}

/// A key opened for reading its values, closed when dropped.
struct OpenedKey(HKEY);

impl OpenedKey {
    fn open(root: RegistryRoot, key: &str) -> io::Result<Option<Self>> {
        let key = wide_text(key);
        let mut opened = HKEY::default();
        // SAFETY: the name ends with a zero and lives for the call; `opened` receives the handle.
        let result = unsafe {
            RegOpenKeyExW(
                hkey_of(root),
                PCWSTR(key.as_ptr()),
                Some(0),
                KEY_QUERY_VALUE,
                &raw mut opened,
            )
        };
        match result {
            ERROR_SUCCESS => Ok(Some(Self(opened))),
            ERROR_FILE_NOT_FOUND => Ok(None),
            other => Err(io_error_of_win32(other)),
        }
    }
}

impl Drop for OpenedKey {
    fn drop(&mut self) {
        // SAFETY: the handle came from a successful open and is closed only here, once.
        let _ = unsafe { RegCloseKey(self.0) };
    }
}

fn text_before_the_end(text: &[u16], size_bytes: u32) -> io::Result<String> {
    let written_units = usize::try_from(size_bytes / 2).map_err(io::Error::other)?;
    let units = text
        .iter()
        .take(written_units)
        .take_while(|&&unit| unit != 0)
        .copied();
    char::decode_utf16(units)
        .collect::<Result<String, _>>()
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))
}

fn hkey_of(root: RegistryRoot) -> HKEY {
    match root {
        RegistryRoot::CurrentUser => HKEY_CURRENT_USER,
        RegistryRoot::LocalMachine => HKEY_LOCAL_MACHINE,
    }
}

fn wide_text(text: &str) -> Vec<u16> {
    OsStr::new(text)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_number_windows_always_has() {
        let build = read_registry_number(
            RegistryRoot::LocalMachine,
            r"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
            "CurrentMajorVersionNumber",
        )
        .unwrap();

        assert!(build.is_some_and(|major| major >= 10));
    }

    #[test]
    fn a_missing_key_or_value_is_none() {
        assert_eq!(
            read_registry_number(
                RegistryRoot::CurrentUser,
                r"Software\No Such MDX Key",
                "Value"
            )
            .unwrap(),
            None
        );
        assert_eq!(
            read_registry_number(
                RegistryRoot::LocalMachine,
                r"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
                "NoSuchMdxValue"
            )
            .unwrap(),
            None
        );
    }

    #[test]
    fn reads_a_text_windows_always_has() {
        let product = read_registry_text(
            RegistryRoot::LocalMachine,
            r"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
            "ProductName",
        )
        .unwrap();

        assert!(product.is_some_and(|name| name.starts_with("Windows")));
    }

    #[test]
    fn a_missing_text_key_or_value_is_none() {
        let missing_key = read_registry_text(
            RegistryRoot::CurrentUser,
            r"Software\No Such MDX Key",
            "Value",
        );
        let missing_value = read_registry_text(
            RegistryRoot::LocalMachine,
            r"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
            "NoSuchMdxValue",
        );

        assert_eq!(missing_key.unwrap(), None);
        assert_eq!(missing_value.unwrap(), None);
    }

    #[test]
    fn a_number_value_is_an_error_not_a_text() {
        let number_value = read_registry_text(
            RegistryRoot::LocalMachine,
            r"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
            "CurrentMajorVersionNumber",
        );

        assert!(number_value.is_err());
    }

    #[test]
    fn counts_the_values_of_a_key_windows_always_has() {
        let count = count_registry_values(
            RegistryRoot::LocalMachine,
            r"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
        )
        .unwrap();

        assert!(count.is_some_and(|values| values >= 2));
    }

    #[test]
    fn a_missing_key_has_no_value_count() {
        let count = count_registry_values(RegistryRoot::CurrentUser, r"Software\No Such MDX Key");

        assert_eq!(count.unwrap(), None);
    }

    #[test]
    fn text_ends_at_its_terminating_zero_or_the_reported_size() {
        let written: Vec<u16> = "docs.example.com\0\0".encode_utf16().collect();
        let unterminated: Vec<u16> = "docs.example.com".encode_utf16().collect();

        assert_eq!(
            text_before_the_end(&written, 36).unwrap(),
            "docs.example.com"
        );
        assert_eq!(text_before_the_end(&unterminated, 8).unwrap(), "docs");
        assert_eq!(
            text_before_the_end(&unterminated, 4096).unwrap(),
            "docs.example.com"
        );
    }

    #[test]
    fn text_that_is_not_valid_utf_16_is_an_error() {
        let lone_surrogate = [0xD800_u16, 0];

        assert!(text_before_the_end(&lone_surrogate, 4).is_err());
    }

    #[test]
    fn a_value_of_another_type_is_an_error_not_a_number() {
        let text_value = read_registry_number(
            RegistryRoot::LocalMachine,
            r"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
            "ProductName",
        );

        assert!(text_value.is_err());
    }
}
