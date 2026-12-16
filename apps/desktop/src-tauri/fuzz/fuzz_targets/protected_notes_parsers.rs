#![no_main]

use std::sync::LazyLock;

use libfuzzer_sys::fuzz_target;
use mdx_desktop::protected_notes::{DataKey, FUZZ_VAULT_ID, fuzz_data_key, read_untrusted_input};

static DATA_KEY: LazyLock<DataKey> = LazyLock::new(fuzz_data_key);

fuzz_target!(|bytes: &[u8]| {
    read_untrusted_input(bytes, &DATA_KEY, &FUZZ_VAULT_ID);
});
