//! desk's extra windows (the files window, the git window): each is made on
//! demand, never at start, from one `AuxWindow` that says its label, page,
//! title, size and where its place is kept. Closing it only hides it (its
//! page keeps its state); the main window closing destroys it.
//!
//! Lock: it is hidden while desk is locked and showing it is refused;
//! unlocking shows it again only if it was visible before.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub struct AuxWindow {
    /// The window's label (and its capability's webview).
    pub label: &'static str,
    /// The page it loads, e.g. `files.html`.
    pub page: &'static str,
    pub title: fn() -> String,
    /// Default inner size, and the smallest it may get.
    pub size: (f64, f64),
    pub min: (f64, f64),
    /// Its place file in desk's support directory.
    pub place: fn(&Path) -> PathBuf,
    /// The event and payload sent to the main window when it hides.
    pub said: (&'static str, fn() -> serde_json::Value),
    /// It was visible when desk locked: unlock shows it again.
    pub visible_before_lock: &'static AtomicBool,
}

/// Showing or making the window is refused while desk is locked.
pub fn may_show(locked: bool) -> Result<(), String> {
    if locked {
        return Err(tr!("desk jest zablokowany", "desk is locked").into());
    }
    Ok(())
}

/// Unlock brings the window back only if it was up when desk locked.
pub fn after_unlock(was_visible: bool) -> bool {
    was_visible
}

/// Unlock shows the window again only if it was visible before the lock and
/// still exists: it never builds one (it may have been destroyed meanwhile).
pub fn restore_on_unlock(was_visible: bool, exists: bool) -> bool {
    after_unlock(was_visible) && exists
}

/// Open, lock, unlock and destroy take turns, for every extra window: the lock
/// check and the show are one step, so a window cannot appear while desk
/// locks. Building a window waits for the main thread on some systems, so
/// nothing that holds this may run on it (`lock_desk` and the open and
/// destroy commands are async; `hide` does not take a turn).
static GUARD: Mutex<()> = Mutex::new(());

fn guard() -> MutexGuard<'static, ()> {
    GUARD.lock().unwrap_or_else(|e| e.into_inner())
}

impl AuxWindow {
    /// Not `get_webview_window`: it finds nothing once the window holds a
    /// second webview (the page preview), as with the main window (see
    /// `main_window`).
    fn window(&self, app: &AppHandle) -> Option<tauri::Window> {
        app.get_window(self.label)
    }

    /// Create the window (at its saved place) or show the existing one;
    /// refused while desk is locked.
    pub fn show(&self, app: &AppHandle, focus: bool) -> Result<(), String> {
        let _turn = guard();
        may_show(app.state::<crate::lock::Lock>().is_locked())?;
        if let Some(w) = self.window(app) {
            let _ = w.unminimize();
            w.show().map_err(|e| e.to_string())?;
            if focus {
                let _ = w.set_focus();
            }
            return Ok(());
        }
        let built = WebviewWindowBuilder::new(app, self.label, WebviewUrl::App(self.page.into()))
            .title((self.title)())
            .inner_size(self.size.0, self.size.1)
            .min_inner_size(self.min.0, self.min.1)
            .background_color(tauri::window::Color(11, 13, 16, 255))
            .visible(false)
            .build()
            .map_err(|e| e.to_string())?;
        let w = built.as_ref().window();
        crate::window_place::restore(&w, &(self.place)(&crate::env::support_dir()));
        w.show().map_err(|e| e.to_string())?;
        if focus {
            let _ = w.set_focus();
        }
        Ok(())
    }

    /// Hide it and tell the main window, which keeps the toolbar's state.
    /// Runs on the main thread (closing the window), so it takes no turn.
    pub fn hide(&self, app: &AppHandle) {
        if let Some(w) = self.window(app) {
            let _ = w.hide();
        }
        let (event, payload) = self.said;
        let _ = app.emit_to("main", event, payload());
    }

    /// desk locked: the window goes out of sight, remembering if it was there.
    pub fn on_lock(&self, app: &AppHandle) {
        let _turn = guard();
        let visible = self.window(app).is_some_and(|w| w.is_visible().unwrap_or(false));
        self.visible_before_lock.store(visible, Ordering::SeqCst);
        if visible && let Some(w) = self.window(app) {
            let _ = w.hide();
        }
    }

    /// desk unlocked: an existing window comes back if it had been visible.
    pub fn on_unlock(&self, app: &AppHandle) {
        let _turn = guard();
        let was_visible = self.visible_before_lock.swap(false, Ordering::SeqCst);
        if let Some(w) = self.window(app)
            && restore_on_unlock(was_visible, true)
        {
            let _ = w.show();
        }
    }

    /// Close the window for good.
    pub fn destroy(&self, app: &AppHandle) {
        let _turn = guard();
        self.visible_before_lock.store(false, Ordering::SeqCst);
        if let Some(w) = self.window(app) {
            let _ = w.destroy();
        }
    }
}
