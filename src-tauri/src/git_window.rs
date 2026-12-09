//! One repository's branches and commits in a window of its own ("desk —
//! git"), made on demand, never at start; closing it only hides it, the main
//! window closing destroys it. Its page is `git.html`, and its capability
//! (capabilities/git.json) holds only the git commands. Lock and turns as for
//! the files window (aux_window.rs).

use crate::aux_window::AuxWindow;
use std::sync::atomic::AtomicBool;
use tauri::AppHandle;

/// The window's label (and the capability's webview).
pub const LABEL: &str = "git";

/// It was visible when desk locked: unlock shows it again.
static VISIBLE_BEFORE_LOCK: AtomicBool = AtomicBool::new(false);

pub static WINDOW: AuxWindow = AuxWindow {
    label: LABEL,
    page: "git.html",
    title: || tr!("desk — git", "desk — git").into(),
    size: (1200.0, 600.0),
    min: (600.0, 300.0),
    place: crate::window_place::git_file,
    said: ("git:said", || serde_json::json!({ "op": "state", "open": false })),
    visible_before_lock: &VISIBLE_BEFORE_LOCK,
};

/// Creates the window or shows and focuses it; refused while locked. Async: a
/// command that builds a window on the main thread deadlocks on Windows.
#[tauri::command(async)]
pub fn git_window_open(app: AppHandle) -> Result<(), String> {
    WINDOW.show(&app, true)
}

#[tauri::command]
pub fn git_window_hide(app: AppHandle) {
    WINDOW.hide(&app);
}

#[tauri::command(async)]
pub fn git_window_destroy(app: AppHandle) {
    WINDOW.destroy(&app);
}
