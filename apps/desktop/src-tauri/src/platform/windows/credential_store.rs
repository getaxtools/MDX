use std::collections::HashMap;
use std::sync::Arc;

use keyring_core::api::CredentialStoreApi;
use keyring_core::{Entry, Error};
use windows_native_keyring_store::Store;
use zeroize::Zeroizing;

use crate::secrets::{DeviceSecretStore, SecretName, SecretStoreError};

/// Names the credentials as MDX's own in Credential Manager; the target name is given in full.
const SERVICE: &str = "getaxtools.MDX";
/// What the UI test app's credential names start with, which a clean-up after the tests removes.
pub const UI_TEST_TARGET_PREFIX: &str = "getaxtools.MDX.uitest";
/// Windows keeps the credential for this user on this PC only; the store's default would roam it.
const LOCAL_PERSISTENCE: &str = "Local";

/// Windows Credential Manager, for the current user, with every secret kept local to this PC.
pub struct CredentialManagerSecrets {
    store: Arc<Store>,
    is_ui_test: bool,
}

impl CredentialManagerSecrets {
    /// The UI test app keeps its secrets under names of its own, apart from the user's.
    pub fn new(is_ui_test: bool) -> Result<Self, SecretStoreError> {
        Ok(Self {
            store: Store::new().map_err(|_| SecretStoreError::Unavailable)?,
            is_ui_test,
        })
    }

    /// A generic credential whose target name is the secret's name, with no user name or comment.
    fn entry(&self, name: &SecretName) -> Result<Entry, SecretStoreError> {
        let target = credential_target(name.as_str(), self.is_ui_test);
        let modifiers = HashMap::from([
            ("target", target.as_str()),
            ("persistence", LOCAL_PERSISTENCE),
        ]);
        self.store
            .build(SERVICE, "", Some(&modifiers))
            .map_err(|_| SecretStoreError::Unavailable)
    }

    /// How Windows keeps a stored secret, such as `Local`; `None` when there is none.
    #[cfg(test)]
    fn persistence_of(&self, name: &SecretName) -> Option<String> {
        self.entry(name)
            .ok()?
            .get_attributes()
            .ok()?
            .remove("persistence")
    }
}

/// The credential's target name; the UI test app's names start with `UI_TEST_TARGET_PREFIX`.
fn credential_target(name: &str, is_ui_test: bool) -> String {
    if !is_ui_test {
        return name.to_owned();
    }
    let rest = name.strip_prefix(SERVICE).unwrap_or(name);
    format!("{UI_TEST_TARGET_PREFIX}/{}", rest.trim_start_matches('/'))
}

impl DeviceSecretStore for CredentialManagerSecrets {
    fn save(&self, name: &SecretName, secret: &[u8]) -> Result<(), SecretStoreError> {
        self.entry(name)?
            .set_secret(secret)
            .map_err(|_| SecretStoreError::Unavailable)
    }

    fn load(&self, name: &SecretName) -> Result<Option<Zeroizing<Vec<u8>>>, SecretStoreError> {
        match self.entry(name)?.get_secret() {
            Ok(secret) => Ok(Some(Zeroizing::new(secret))),
            Err(Error::NoEntry) => Ok(None),
            Err(_) => Err(SecretStoreError::Unavailable),
        }
    }

    fn delete(&self, name: &SecretName) -> Result<(), SecretStoreError> {
        match self.entry(name)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(_) => Err(SecretStoreError::Unavailable),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protected_notes::random_bytes;

    /// A name no real vault has, so the test never touches the user's own remembered sections.
    fn test_name() -> SecretName {
        let mut vault_id: [u8; 16] = random_bytes().unwrap();
        vault_id[0] = 0;
        SecretName::for_vault(&vault_id)
    }

    #[test]
    fn a_saved_secret_reads_back_is_local_to_this_pc_and_is_gone_after_delete() {
        let secrets = CredentialManagerSecrets::new(false).unwrap();
        let name = test_name();
        let secret = random_bytes::<32>().unwrap();

        secrets.save(&name, &secret).unwrap();
        let loaded = secrets.load(&name);
        let persistence = secrets.persistence_of(&name);
        secrets.delete(&name).unwrap();

        assert_eq!(
            loaded.unwrap().as_deref().map(Vec::as_slice),
            Some(&secret[..])
        );
        assert_eq!(persistence.as_deref(), Some(LOCAL_PERSISTENCE));
        assert_eq!(secrets.load(&name).unwrap(), None);
        assert_eq!(secrets.delete(&name), Ok(()));
    }

    #[test]
    fn the_ui_test_app_names_its_credentials_apart_from_the_users() {
        let name = SecretName::for_vault(&[0xab; 16]);

        assert_eq!(
            credential_target(name.as_str(), false),
            format!("getaxtools.MDX/protected/{}", "ab".repeat(16))
        );
        assert_eq!(
            credential_target(name.as_str(), true),
            format!("getaxtools.MDX.uitest/protected/{}", "ab".repeat(16))
        );
    }

    #[test]
    fn the_ui_test_app_never_falls_back_to_a_name_of_the_users() {
        for name in ["other/name", "getaxtools.MDXother/x", ""] {
            assert!(
                credential_target(name, true).starts_with("getaxtools.MDX.uitest/"),
                "{name}"
            );
        }
    }

    #[test]
    fn a_secret_saved_by_the_ui_test_app_is_not_found_under_the_users_name() {
        let name = test_name();
        let ui_test = CredentialManagerSecrets::new(true).unwrap();
        let users = CredentialManagerSecrets::new(false).unwrap();

        ui_test.save(&name, b"ui test secret").unwrap();
        let seen_by_user = users.load(&name);
        let seen_by_ui_test = ui_test.load(&name);
        ui_test.delete(&name).unwrap();

        assert_eq!(seen_by_user.unwrap(), None);
        assert!(seen_by_ui_test.unwrap().is_some());
    }
}
