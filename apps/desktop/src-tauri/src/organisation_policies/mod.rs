use std::ffi::OsString;

mod policy_snapshot;
#[cfg(windows)]
mod registry_policy_source;

pub use policy_snapshot::PolicySnapshot;

/// The policies set on this computer, the machine's before the user's.
pub fn read_system_policies() -> PolicySnapshot {
    #[cfg(windows)]
    return registry_policy_source::read_registry_policies();
    #[cfg(not(windows))]
    PolicySnapshot::default()
}

/// A UI test may make the policies stricter, never looser.
pub fn with_ui_test_policy(
    mut policies: PolicySnapshot,
    turn_off_web_documents: Option<OsString>,
) -> PolicySnapshot {
    if turn_off_web_documents.is_some() {
        policies.is_url_open_turned_off = true;
    }
    policies
}

#[cfg(test)]
mod tests {
    use super::*;

    fn allowing_example_org() -> PolicySnapshot {
        PolicySnapshot {
            allowed_url_domains: vec!["example.org".to_owned()],
            ..PolicySnapshot::default()
        }
    }

    #[test]
    fn without_the_test_policy_the_policies_stay_as_read() {
        assert_eq!(
            with_ui_test_policy(allowing_example_org(), None),
            allowing_example_org()
        );
    }

    #[test]
    fn policy_on_through_the_test_source_turns_web_documents_off_and_keeps_the_rest() {
        let policies = with_ui_test_policy(allowing_example_org(), Some(OsString::from("1")));

        assert_eq!(
            policies,
            PolicySnapshot {
                is_url_open_turned_off: true,
                ..allowing_example_org()
            }
        );
    }

    #[test]
    fn the_test_source_cannot_turn_web_documents_back_on() {
        let turned_off = PolicySnapshot::fail_closed();

        assert_eq!(with_ui_test_policy(turned_off.clone(), None), turned_off);
        assert_eq!(
            with_ui_test_policy(turned_off.clone(), Some(OsString::from("0"))),
            turned_off
        );
    }
}
