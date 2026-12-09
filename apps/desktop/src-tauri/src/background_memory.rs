//! While every window is minimised nobody sees the app, so its webviews are asked to keep
//! as little memory as they can; as soon as one window is shown again they go back to normal.

use std::collections::HashMap;
use std::sync::Mutex;

use mdx_native_windows::MemoryUsageTarget;
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{AppHandle, Manager, RunEvent, Runtime, WindowEvent};

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("background-memory")
        .setup(|app, _api| {
            app.manage(Mutex::new(WindowVisibility::default()));
            Ok(())
        })
        .on_webview_ready(|webview| {
            let app = webview.app_handle();
            let change = update_visibility(app, |visibility| {
                visibility.window_opened(webview.window().label())
            });
            apply(app, change);
        })
        .on_event(|app, event| {
            let RunEvent::WindowEvent { label, event, .. } = event else {
                return;
            };
            let change = match event {
                WindowEvent::Resized(_) => {
                    let is_put_away = app.get_webview_window(label).is_some_and(|window| {
                        window.is_minimized().unwrap_or(false)
                            || !window.is_visible().unwrap_or(true)
                    });
                    if is_put_away {
                        update_visibility(app, |visibility| visibility.window_put_away(label))
                    } else {
                        update_visibility(app, |visibility| visibility.window_shown(label))
                    }
                }
                WindowEvent::Focused(true) => {
                    update_visibility(app, |visibility| visibility.window_shown(label))
                }
                WindowEvent::Destroyed => {
                    update_visibility(app, |visibility| visibility.window_closed(label))
                }
                _ => None,
            };
            apply(app, change);
        })
        .build()
}

fn update_visibility<R: Runtime>(
    app: &AppHandle<R>,
    change: impl FnOnce(&mut WindowVisibility) -> Option<MemoryUsageTarget>,
) -> Option<MemoryUsageTarget> {
    let visibility = app.try_state::<Mutex<WindowVisibility>>()?;
    let mut visibility = visibility
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    change(&mut visibility)
}

fn apply<R: Runtime>(app: &AppHandle<R>, change: Option<MemoryUsageTarget>) {
    let Some(target) = change else {
        return;
    };
    for (label, window) in app.webview_windows() {
        let applied = window.with_webview(move |platform| {
            if let Err(error) =
                mdx_native_windows::set_memory_usage_target(&platform.controller(), target)
            {
                eprintln!("could not set the webview memory target of {label}: {error}");
            }
        });
        if let Err(error) = applied {
            eprintln!("could not reach a webview to set its memory target: {error}");
        }
    }
}

/// Which windows can be seen, and the memory target the webviews were last given.
#[derive(Debug)]
pub struct WindowVisibility {
    is_shown_by_window: HashMap<String, bool>,
    target: MemoryUsageTarget,
}

impl Default for WindowVisibility {
    fn default() -> Self {
        Self {
            is_shown_by_window: HashMap::new(),
            target: MemoryUsageTarget::Normal,
        }
    }
}

impl WindowVisibility {
    /// A new window counts as shown, so it never starts the app at the low target.
    pub fn window_opened(&mut self, label: &str) -> Option<MemoryUsageTarget> {
        self.is_shown_by_window.insert(label.to_owned(), true);
        self.retarget()
    }

    /// A window not opened, or already closed, is ignored.
    pub fn window_shown(&mut self, label: &str) -> Option<MemoryUsageTarget> {
        self.mark(label, true)
    }

    /// The window was minimised or hidden; a window not opened, or already closed, is ignored.
    pub fn window_put_away(&mut self, label: &str) -> Option<MemoryUsageTarget> {
        self.mark(label, false)
    }

    pub fn window_closed(&mut self, label: &str) -> Option<MemoryUsageTarget> {
        self.is_shown_by_window.remove(label)?;
        self.retarget()
    }

    fn mark(&mut self, label: &str, is_shown: bool) -> Option<MemoryUsageTarget> {
        *self.is_shown_by_window.get_mut(label)? = is_shown;
        self.retarget()
    }

    fn retarget(&mut self) -> Option<MemoryUsageTarget> {
        let every_window_is_put_away = !self.is_shown_by_window.is_empty()
            && self.is_shown_by_window.values().all(|is_shown| !is_shown);
        let target = if every_window_is_put_away {
            MemoryUsageTarget::Low
        } else {
            MemoryUsageTarget::Normal
        };
        if target == self.target {
            return None;
        }
        self.target = target;
        Some(target)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with_windows(labels: &[&str]) -> WindowVisibility {
        let mut visibility = WindowVisibility::default();
        for label in labels {
            visibility.window_opened(label);
        }
        visibility
    }

    #[test]
    fn a_shown_window_keeps_the_normal_target() {
        let mut visibility = WindowVisibility::default();

        let change = visibility.window_opened("main");

        assert_eq!(change, None);
        assert_eq!(visibility.target, MemoryUsageTarget::Normal);
    }

    #[test]
    fn minimising_the_only_window_lowers_the_target() {
        let mut visibility = with_windows(&["main"]);

        let change = visibility.window_put_away("main");

        assert_eq!(change, Some(MemoryUsageTarget::Low));
    }

    #[test]
    fn the_target_stays_normal_while_one_window_is_still_shown() {
        let mut visibility = with_windows(&["main", "window-2"]);

        let change = visibility.window_put_away("main");

        assert_eq!(change, None);
        assert_eq!(visibility.target, MemoryUsageTarget::Normal);
    }

    #[test]
    fn minimising_every_window_lowers_the_target() {
        let mut visibility = with_windows(&["main", "window-2"]);
        visibility.window_put_away("main");

        let change = visibility.window_put_away("window-2");

        assert_eq!(change, Some(MemoryUsageTarget::Low));
    }

    #[test]
    fn showing_one_window_again_restores_the_normal_target() {
        let mut visibility = with_windows(&["main", "window-2"]);
        visibility.window_put_away("main");
        visibility.window_put_away("window-2");

        let change = visibility.window_shown("window-2");

        assert_eq!(change, Some(MemoryUsageTarget::Normal));
    }

    #[test]
    fn the_same_state_reported_again_changes_nothing() {
        let mut visibility = with_windows(&["main"]);
        visibility.window_put_away("main");

        let minimised_again = visibility.window_put_away("main");
        visibility.window_shown("main");
        let shown_again = visibility.window_shown("main");

        assert_eq!(minimised_again, None);
        assert_eq!(shown_again, None);
    }

    #[test]
    fn a_window_opened_while_every_other_is_minimised_restores_the_normal_target() {
        let mut visibility = with_windows(&["main"]);
        visibility.window_put_away("main");

        let change = visibility.window_opened("window-2");

        assert_eq!(change, Some(MemoryUsageTarget::Normal));
    }

    #[test]
    fn a_window_opened_later_is_counted() {
        let mut visibility = with_windows(&["main"]);
        visibility.window_opened("window-2");

        let change = visibility.window_put_away("main");

        assert_eq!(change, None);
        assert_eq!(visibility.target, MemoryUsageTarget::Normal);
    }

    #[test]
    fn closing_the_last_shown_window_lowers_the_target_for_the_minimised_rest() {
        let mut visibility = with_windows(&["main", "window-2"]);
        visibility.window_put_away("main");

        let change = visibility.window_closed("window-2");

        assert_eq!(change, Some(MemoryUsageTarget::Low));
    }

    #[test]
    fn closing_every_window_leaves_the_normal_target() {
        let mut visibility = with_windows(&["main", "window-2"]);
        visibility.window_put_away("main");
        visibility.window_put_away("window-2");
        visibility.window_closed("main");

        let change = visibility.window_closed("window-2");

        assert_eq!(change, Some(MemoryUsageTarget::Normal));
    }

    #[test]
    fn a_change_of_a_window_never_opened_or_already_closed_is_ignored() {
        let mut visibility = with_windows(&["main"]);
        visibility.window_closed("main");

        let closed_window_minimised = visibility.window_put_away("main");
        let unknown_window_minimised = visibility.window_put_away("window-9");

        assert_eq!(closed_window_minimised, None);
        assert_eq!(unknown_window_minimised, None);
        assert_eq!(visibility.target, MemoryUsageTarget::Normal);
    }
}
