use std::io;

use mdx_native_windows::{
    RegistryRoot, count_registry_values, read_registry_number, read_registry_text,
};

use super::policy_snapshot::{
    MAX_POLICY_LIST_ENTRIES, PolicySnapshot, PolicySource, PolicyUnreadable,
};

const POLICIES_KEY: &str = r"Software\Policies\getaxtools\MDX";

/// The registry reads the policies need, so their rules can be tested without the real registry.
trait PolicyRegistry {
    fn number(&self, key: &str, value: &str) -> io::Result<Option<u32>>;
    fn text(&self, key: &str, value: &str) -> io::Result<Option<String>>;
    fn value_count(&self, key: &str) -> io::Result<Option<u32>>;
}

struct WindowsRegistry {
    root: RegistryRoot,
}

impl PolicyRegistry for WindowsRegistry {
    fn number(&self, key: &str, value: &str) -> io::Result<Option<u32>> {
        read_registry_number(self.root, key, value)
    }

    fn text(&self, key: &str, value: &str) -> io::Result<Option<String>> {
        read_registry_text(self.root, key, value)
    }

    fn value_count(&self, key: &str) -> io::Result<Option<u32>> {
        count_registry_values(self.root, key)
    }
}

struct RegistryPolicySource<R> {
    registry: R,
}

pub fn read_registry_policies() -> PolicySnapshot {
    let machine = RegistryPolicySource {
        registry: WindowsRegistry {
            root: RegistryRoot::LocalMachine,
        },
    };
    let user = RegistryPolicySource {
        registry: WindowsRegistry {
            root: RegistryRoot::CurrentUser,
        },
    };
    PolicySnapshot::read_from(&[&machine, &user])
}

impl<R: PolicyRegistry> PolicySource for RegistryPolicySource<R> {
    fn switch(&self, name: &str) -> Result<Option<bool>, PolicyUnreadable> {
        self.registry
            .number(POLICIES_KEY, name)
            .map(|number| number.map(|number| number != 0))
            .map_err(|_| PolicyUnreadable)
    }

    /// As administrative templates write a list: a key named after the policy, holding the
    /// entries as text values named 1 to N and nothing else. Any other shape is unreadable, so a
    /// list written wrongly never reads as unset.
    fn list(&self, name: &str) -> Result<Option<Vec<String>>, PolicyUnreadable> {
        let written_as_one_value = self.registry.text(POLICIES_KEY, name);
        if !matches!(written_as_one_value, Ok(None)) {
            return Err(PolicyUnreadable);
        }
        let key = format!(r"{POLICIES_KEY}\{name}");
        let count = match self.registry.value_count(&key) {
            Ok(Some(count)) if count > 0 => count,
            Ok(_) => return Ok(None),
            Err(_) => return Err(PolicyUnreadable),
        };
        if usize::try_from(count).map_or(true, |count| count > MAX_POLICY_LIST_ENTRIES) {
            return Err(PolicyUnreadable);
        }
        (1..=count)
            .map(
                |position| match self.registry.text(&key, &position.to_string()) {
                    Ok(Some(entry)) => Ok(entry),
                    _ => Err(PolicyUnreadable),
                },
            )
            .collect::<Result<Vec<_>, _>>()
            .map(Some)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::{HashMap, HashSet};

    use super::*;

    const LIST: &str = "BlockedUrlDomains";
    const SWITCH: &str = "DisableUrlOpen";

    enum FakeValue {
        Number(u32),
        Text(&'static str),
    }

    #[derive(Default)]
    struct FakeRegistry {
        keys: HashSet<String>,
        values: HashMap<(String, String), FakeValue>,
    }

    fn list_key() -> String {
        format!(r"{POLICIES_KEY}\{LIST}")
    }

    impl FakeRegistry {
        fn with_list(mut self, entries: &[(&str, &'static str)]) -> Self {
            self.keys.insert(list_key());
            for &(name, entry) in entries {
                self.values
                    .insert((list_key(), name.to_owned()), FakeValue::Text(entry));
            }
            self
        }

        fn with_policy_value(mut self, name: &str, value: FakeValue) -> Self {
            self.values
                .insert((POLICIES_KEY.to_owned(), name.to_owned()), value);
            self
        }

        fn source(self) -> RegistryPolicySource<Self> {
            RegistryPolicySource { registry: self }
        }
    }

    fn wrong_type() -> io::Error {
        io::Error::new(io::ErrorKind::InvalidData, "another type")
    }

    impl PolicyRegistry for FakeRegistry {
        fn number(&self, key: &str, value: &str) -> io::Result<Option<u32>> {
            match self.values.get(&(key.to_owned(), value.to_owned())) {
                None => Ok(None),
                Some(FakeValue::Number(number)) => Ok(Some(*number)),
                Some(FakeValue::Text(_)) => Err(wrong_type()),
            }
        }

        fn text(&self, key: &str, value: &str) -> io::Result<Option<String>> {
            match self.values.get(&(key.to_owned(), value.to_owned())) {
                None => Ok(None),
                Some(FakeValue::Text(text)) => Ok(Some((*text).to_owned())),
                Some(FakeValue::Number(_)) => Err(wrong_type()),
            }
        }

        fn value_count(&self, key: &str) -> io::Result<Option<u32>> {
            if !self.keys.contains(key) {
                return Ok(None);
            }
            let count = self.values.keys().filter(|(owner, _)| owner == key).count();
            Ok(Some(u32::try_from(count).unwrap()))
        }
    }

    #[test]
    fn a_list_numbered_from_one_without_a_gap_is_read_in_order() {
        let source = FakeRegistry::default()
            .with_list(&[("2", "b.example"), ("1", "a.example"), ("3", "c.example")])
            .source();

        let entries = source.list(LIST);

        assert_eq!(
            entries,
            Ok(Some(vec![
                "a.example".to_owned(),
                "b.example".to_owned(),
                "c.example".to_owned()
            ]))
        );
    }

    #[test]
    fn a_list_with_a_gap_is_unreadable() {
        let source = FakeRegistry::default()
            .with_list(&[("1", "a.example"), ("3", "c.example")])
            .source();

        assert_eq!(source.list(LIST), Err(PolicyUnreadable));
    }

    #[test]
    fn a_list_numbered_from_zero_is_unreadable() {
        let source = FakeRegistry::default()
            .with_list(&[("0", "a.example"), ("1", "b.example")])
            .source();

        assert_eq!(source.list(LIST), Err(PolicyUnreadable));
    }

    #[test]
    fn a_list_key_without_a_first_entry_is_unreadable() {
        let source = FakeRegistry::default()
            .with_list(&[("bad", "a.example")])
            .source();

        assert_eq!(source.list(LIST), Err(PolicyUnreadable));
    }

    #[test]
    fn a_list_written_as_one_value_under_the_policies_key_is_unreadable_not_unset() {
        let as_text = FakeRegistry::default()
            .with_policy_value(LIST, FakeValue::Text("a.example"))
            .source();
        let as_number = FakeRegistry::default()
            .with_policy_value(LIST, FakeValue::Number(1))
            .source();

        assert_eq!(as_text.list(LIST), Err(PolicyUnreadable));
        assert_eq!(as_number.list(LIST), Err(PolicyUnreadable));
    }

    #[test]
    fn a_list_with_more_entries_than_the_limit_is_unreadable() {
        let positions: Vec<String> = (1..=MAX_POLICY_LIST_ENTRIES + 1)
            .map(|position| position.to_string())
            .collect();
        let entries: Vec<(&str, &'static str)> = positions
            .iter()
            .map(|position| (position.as_str(), "a.example"))
            .collect();
        let source = FakeRegistry::default().with_list(&entries).source();

        assert_eq!(source.list(LIST), Err(PolicyUnreadable));
    }

    #[test]
    fn an_absent_or_empty_list_key_is_unset() {
        let absent = FakeRegistry::default().source();
        let empty = FakeRegistry::default().with_list(&[]).source();

        assert_eq!(absent.list(LIST), Ok(None));
        assert_eq!(empty.list(LIST), Ok(None));
    }

    #[test]
    fn a_switch_written_as_text_is_unreadable() {
        let source = FakeRegistry::default()
            .with_policy_value(SWITCH, FakeValue::Text("1"))
            .source();

        assert_eq!(source.switch(SWITCH), Err(PolicyUnreadable));
    }

    #[test]
    fn a_broken_machine_list_fails_closed_instead_of_falling_back_to_the_user_list() {
        let machine = FakeRegistry::default()
            .with_list(&[("1", "a.example"), ("3", "c.example")])
            .source();
        let user = FakeRegistry::default()
            .with_list(&[("1", "b.example")])
            .source();

        let snapshot = PolicySnapshot::read_from(&[&machine, &user]);

        assert_eq!(snapshot, PolicySnapshot::fail_closed());
    }
}
