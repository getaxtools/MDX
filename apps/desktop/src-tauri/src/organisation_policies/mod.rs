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
