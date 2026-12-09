use thiserror::Error;

/// A longer domain list is treated as unreadable rather than cut short.
pub const MAX_POLICY_LIST_ENTRIES: usize = 1000;

const DISABLE_URL_OPEN: &str = "DisableUrlOpen";
const ALLOWED_URL_DOMAINS: &str = "AllowedUrlDomains";
const BLOCKED_URL_DOMAINS: &str = "BlockedUrlDomains";
const BLOCK_REMOTE_IMAGES: &str = "BlockRemoteImages";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
#[error("a policy could not be read")]
pub struct PolicyUnreadable;

/// One place an organisation sets policies in.
pub trait PolicySource {
    /// A policy that is on or off; `None` when this source does not set it.
    fn switch(&self, name: &str) -> Result<Option<bool>, PolicyUnreadable>;
    /// A policy that lists entries; `None` when this source does not set it.
    fn list(&self, name: &str) -> Result<Option<Vec<String>>, PolicyUnreadable>;
}

/// The organisation's policies, read once at start.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PolicySnapshot {
    pub is_url_open_turned_off: bool,
    pub allowed_url_domains: Vec<String>,
    pub blocked_url_domains: Vec<String>,
    pub are_remote_images_blocked: bool,
}

impl PolicySnapshot {
    /// What applies when a policy cannot be read: nothing is fetched from the web.
    pub fn fail_closed() -> Self {
        Self {
            is_url_open_turned_off: true,
            are_remote_images_blocked: true,
            ..Self::default()
        }
    }

    /// Each policy comes from the first source that sets it.
    pub fn read_from(sources: &[&dyn PolicySource]) -> Self {
        read_every_policy(sources).unwrap_or_else(|_| Self::fail_closed())
    }
}

fn read_every_policy(sources: &[&dyn PolicySource]) -> Result<PolicySnapshot, PolicyUnreadable> {
    Ok(PolicySnapshot {
        is_url_open_turned_off: first_switch(sources, DISABLE_URL_OPEN)?,
        allowed_url_domains: first_list(sources, ALLOWED_URL_DOMAINS)?,
        blocked_url_domains: first_list(sources, BLOCKED_URL_DOMAINS)?,
        are_remote_images_blocked: first_switch(sources, BLOCK_REMOTE_IMAGES)?,
    })
}

fn first_switch(sources: &[&dyn PolicySource], name: &str) -> Result<bool, PolicyUnreadable> {
    for source in sources {
        if let Some(is_on) = source.switch(name)? {
            return Ok(is_on);
        }
    }
    Ok(false)
}

fn first_list(sources: &[&dyn PolicySource], name: &str) -> Result<Vec<String>, PolicyUnreadable> {
    for source in sources {
        if let Some(entries) = source.list(name)? {
            if entries.len() > MAX_POLICY_LIST_ENTRIES {
                return Err(PolicyUnreadable);
            }
            return Ok(entries);
        }
    }
    Ok(Vec::new())
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    #[derive(Default)]
    struct FakeSource {
        switches: HashMap<&'static str, Result<bool, PolicyUnreadable>>,
        lists: HashMap<&'static str, Result<Vec<String>, PolicyUnreadable>>,
    }

    impl FakeSource {
        fn with_switch(mut self, name: &'static str, is_on: bool) -> Self {
            self.switches.insert(name, Ok(is_on));
            self
        }

        fn with_list(mut self, name: &'static str, entries: &[&str]) -> Self {
            let entries = entries.iter().map(|&entry| entry.to_owned()).collect();
            self.lists.insert(name, Ok(entries));
            self
        }

        fn with_unreadable_switch(mut self, name: &'static str) -> Self {
            self.switches.insert(name, Err(PolicyUnreadable));
            self
        }

        fn with_unreadable_list(mut self, name: &'static str) -> Self {
            self.lists.insert(name, Err(PolicyUnreadable));
            self
        }
    }

    impl PolicySource for FakeSource {
        fn switch(&self, name: &str) -> Result<Option<bool>, PolicyUnreadable> {
            self.switches.get(name).copied().transpose()
        }

        fn list(&self, name: &str) -> Result<Option<Vec<String>>, PolicyUnreadable> {
            self.lists.get(name).cloned().transpose()
        }
    }

    #[test]
    fn nothing_set_leaves_web_documents_and_images_as_the_user_chooses() {
        let snapshot = PolicySnapshot::read_from(&[&FakeSource::default()]);

        assert_eq!(snapshot, PolicySnapshot::default());
    }

    #[test]
    fn reads_each_of_the_four_web_policies() {
        let source = FakeSource::default()
            .with_switch(DISABLE_URL_OPEN, true)
            .with_list(ALLOWED_URL_DOMAINS, &["docs.example.com", "*.corp.example"])
            .with_list(BLOCKED_URL_DOMAINS, &["bad.example"])
            .with_switch(BLOCK_REMOTE_IMAGES, true);

        let snapshot = PolicySnapshot::read_from(&[&source]);

        assert_eq!(
            snapshot,
            PolicySnapshot {
                is_url_open_turned_off: true,
                allowed_url_domains: vec!["docs.example.com".into(), "*.corp.example".into()],
                blocked_url_domains: vec!["bad.example".into()],
                are_remote_images_blocked: true,
            }
        );
    }

    #[test]
    fn the_machine_policy_wins_over_the_user_policy_one_policy_at_a_time() {
        let machine = FakeSource::default()
            .with_switch(DISABLE_URL_OPEN, false)
            .with_list(ALLOWED_URL_DOMAINS, &["docs.example.com"]);
        let user = FakeSource::default()
            .with_switch(DISABLE_URL_OPEN, true)
            .with_list(ALLOWED_URL_DOMAINS, &["github.com"])
            .with_switch(BLOCK_REMOTE_IMAGES, true);

        let snapshot = PolicySnapshot::read_from(&[&machine, &user]);

        assert!(!snapshot.is_url_open_turned_off);
        assert_eq!(snapshot.allowed_url_domains, ["docs.example.com"]);
        assert!(snapshot.are_remote_images_blocked);
    }

    #[test]
    fn an_unreadable_policy_turns_off_web_documents_and_images() {
        let cases = [
            FakeSource::default().with_unreadable_switch(DISABLE_URL_OPEN),
            FakeSource::default().with_unreadable_list(ALLOWED_URL_DOMAINS),
            FakeSource::default().with_unreadable_list(BLOCKED_URL_DOMAINS),
            FakeSource::default().with_unreadable_switch(BLOCK_REMOTE_IMAGES),
        ];
        for source in &cases {
            let snapshot = PolicySnapshot::read_from(&[source, &FakeSource::default()]);

            assert_eq!(snapshot, PolicySnapshot::fail_closed());
        }
    }

    #[test]
    fn an_unreadable_user_policy_fails_closed_even_when_the_machine_sets_others() {
        let machine = FakeSource::default().with_switch(DISABLE_URL_OPEN, false);
        let user = FakeSource::default().with_unreadable_list(BLOCKED_URL_DOMAINS);

        let snapshot = PolicySnapshot::read_from(&[&machine, &user]);

        assert_eq!(snapshot, PolicySnapshot::fail_closed());
    }

    #[test]
    fn a_list_longer_than_the_limit_is_unreadable_not_cut_short() {
        let entries: Vec<String> = (0..=MAX_POLICY_LIST_ENTRIES)
            .map(|number| format!("host{number}.example"))
            .collect();
        let entries: Vec<&str> = entries.iter().map(String::as_str).collect();
        let at_limit = FakeSource::default().with_list(BLOCKED_URL_DOMAINS, &entries[1..]);
        let over_limit = FakeSource::default().with_list(BLOCKED_URL_DOMAINS, &entries);

        let kept = PolicySnapshot::read_from(&[&at_limit]);
        let refused = PolicySnapshot::read_from(&[&over_limit]);

        assert_eq!(kept.blocked_url_domains.len(), MAX_POLICY_LIST_ENTRIES);
        assert_eq!(refused, PolicySnapshot::fail_closed());
    }
}
