//! The files panel (tree, editor, page preview) in a window of its own, when
//! Options says so (`layout.files_window`). It is made on demand, never at
//! start; closing it only hides it (its state, unsaved edits and preview stay),
//! switching the mode off destroys it. Its page is `files.html`, and its
//! capability (capabilities/files.json) holds only the panel's commands.
//!
//! Lock: it is hidden while desk is locked and `files_window_open` refuses;
//! unlocking shows it again only if it was visible before. All of this is
//! aux_window.rs's, shared with the git window.

use crate::aux_window::AuxWindow;
pub use crate::aux_window::{after_unlock, may_show, restore_on_unlock};
use std::sync::atomic::AtomicBool;
use tauri::AppHandle;

/// The window's label (and the capability's webview).
pub const LABEL: &str = "files";

/// It was visible when desk locked: unlock shows it again.
static VISIBLE_BEFORE_LOCK: AtomicBool = AtomicBool::new(false);

pub static WINDOW: AuxWindow = AuxWindow {
    label: LABEL,
    page: "files.html",
    title: || tr!("desk — pliki", "desk — files").into(),
    size: (900.0, 700.0),
    min: (360.0, 300.0),
    place: crate::window_place::files_file,
    said: ("files:said", || {
        serde_json::json!({ "op": "state", "open": false, "filesShown": false, "shown": null })
    }),
    visible_before_lock: &VISIBLE_BEFORE_LOCK,
};

/// Hide it and tell the main window, which keeps the toolbar's state.
pub fn hide(app: &AppHandle) {
    WINDOW.hide(app);
}

/// desk locked: the window goes out of sight, remembering if it was there.
pub fn on_lock(app: &AppHandle) {
    WINDOW.on_lock(app);
}

/// desk unlocked: an existing window comes back if it had been visible.
pub fn on_unlock(app: &AppHandle) {
    WINDOW.on_unlock(app);
}

/// Close the window for good (the mode is off, or the main window closed).
pub fn destroy(app: &AppHandle) {
    WINDOW.destroy(app);
}

/// Creates the window or shows and focuses it; refused while locked. Async: a
/// command that builds a window on the main thread deadlocks on Windows.
#[tauri::command(async)]
pub fn files_window_open(app: AppHandle) -> Result<(), String> {
    WINDOW.show(&app, true)
}

#[tauri::command]
pub fn files_window_hide(app: AppHandle) {
    hide(&app);
}

/// The mode was switched off: the window closes for good.
#[tauri::command(async)]
pub fn files_window_destroy(app: AppHandle) {
    destroy(&app);
}

/// The files window gives the focus back to desk's main window.
#[tauri::command]
pub fn focus_main_window(app: AppHandle) {
    if let Some(w) = crate::main_window(&app) {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn open_is_refused_while_locked() {
        assert!(may_show(true).is_err());
        assert!(may_show(false).is_ok());
    }

    #[test]
    fn unlock_shows_only_what_was_visible() {
        assert!(after_unlock(true));
        assert!(!after_unlock(false));
    }

    #[test]
    fn unlock_never_builds_a_window() {
        assert!(restore_on_unlock(true, true));
        assert!(!restore_on_unlock(true, false), "destroyed meanwhile: stays gone");
        assert!(!restore_on_unlock(false, true));
    }

    #[test]
    fn the_places_have_separate_files() {
        let dir = std::path::Path::new("support");
        assert_ne!(
            crate::window_place::files_file(dir),
            crate::window_place::file(dir)
        );
        assert!(crate::window_place::files_file(dir).ends_with("files-window.json"));
        let git = crate::window_place::git_file(dir);
        assert_ne!(git, crate::window_place::file(dir));
        assert_ne!(git, crate::window_place::files_file(dir));
        assert!(git.ends_with("git-window.json"));
    }
}
