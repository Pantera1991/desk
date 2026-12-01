//! Where sessions live: tmux on macOS and Linux (they outlive desk), or
//! desk's own pseudo terminals on Windows (see native.rs; they end with desk).
//! Without tmux in PATH desk runs the tmux it ships (see `tmux::find`); with
//! none at all macOS and Linux use the native backend too, and the window says
//! so. `DESK_NATIVE_SESSIONS=1` picks it for testing.

use crate::native::Native;
use crate::pty::{PtyExit, PtyManager};
use crate::tmux::{SearchFound, SearchStep, SessionInfo, Tmux};
use std::path::Path;
use std::sync::Arc;
use tauri::ipc::{Channel, Response};
use tauri::{AppHandle, Emitter};

pub enum Backend {
    Tmux { tmux: Tmux, ptys: PtyManager },
    Native(Native),
}

impl Backend {
    pub fn new(app: &AppHandle, support_dir: &Path) -> std::io::Result<Self> {
        let tmux = if cfg!(windows) || native_by_choice() {
            None
        } else {
            crate::tmux::find(support_dir)
        };
        let Some(bin) = tmux else {
            let app = app.clone();
            return Ok(Self::Native(Native::new(Arc::new(move |slug, ids| {
                for id in ids {
                    let slug = slug.to_string();
                    let _ = app.emit("pty-exit", PtyExit { id, slug });
                }
            }))));
        };
        Ok(Self::Tmux {
            tmux: Tmux::new(support_dir, bin)?,
            ptys: PtyManager::default(),
        })
    }

    /// Sessions survive closing desk (tmux) or end with it (native).
    pub fn persistent(&self) -> bool {
        matches!(self, Self::Tmux { .. })
    }

    /// macOS or Linux without tmux: sessions end with desk until it is installed.
    pub fn tmux_missing(&self) -> bool {
        !cfg!(windows) && !self.persistent() && !native_by_choice()
    }

    pub fn list(&self) -> Vec<SessionInfo> {
        match self {
            Self::Tmux { tmux, .. } => tmux.list_sessions(),
            Self::Native(n) => n.list(),
        }
    }

    pub fn has(&self, slug: &str) -> bool {
        match self {
            Self::Tmux { tmux, .. } => tmux.has_session(slug),
            Self::Native(n) => n.has(slug),
        }
    }

    /// Start agent `id` (command `command`) in `dir` as session `slug`.
    #[allow(clippy::too_many_arguments)]
    pub fn start(
        &self,
        slug: &str,
        dir: &Path,
        id: &str,
        command: &str,
        hooks_settings: &Path,
        env: &[(&str, String)],
        instance: u32,
    ) -> Result<(), String> {
        match self {
            Self::Tmux { tmux, .. } => {
                let script = crate::agents::launch_script(id, command, hooks_settings);
                tmux.new_session(slug, dir, &script, env, id, instance)
            }
            Self::Native(n) => {
                let argv = crate::agents::launch_argv(id, command, hooks_settings);
                n.start(slug, dir, &argv, env, id, instance)
            }
        }
    }

    pub fn kill(&self, slug: &str) -> Result<(), String> {
        match self {
            Self::Tmux { tmux, .. } => tmux.kill_session(slug),
            Self::Native(n) => n.kill(slug),
        }
    }

    /// See `Tmux::clean_global_env`; native sessions use desk's own environment.
    pub fn clean_env(&self) {
        if let Backend::Tmux { tmux, .. } = self {
            tmux.clean_global_env();
        }
    }

    /// See `Tmux::reload_config`.
    pub fn reload_config(&self, menu: bool) {
        if let Backend::Tmux { tmux, .. } = self {
            tmux.reload_config(menu);
        }
    }

    /// See `Tmux::retag_untagged`; native sessions are always tagged.
    pub fn retag_untagged(&self, agents: &[String]) {
        if let Self::Tmux { tmux, .. } = self {
            tmux.retag_untagged(agents);
        }
    }

    pub fn attach(
        &self,
        app: AppHandle,
        slug: &str,
        cols: u16,
        rows: u16,
        on_data: Channel<Response>,
    ) -> Result<u32, String> {
        match self {
            Self::Tmux { tmux, ptys } => ptys.attach(app, tmux, slug, cols, rows, on_data),
            Self::Native(n) => n.attach(
                slug,
                cols,
                rows,
                Box::new(move |bytes| on_data.send(Response::new(bytes)).is_ok()),
            ),
        }
    }

    pub fn write(&self, id: u32, data: &[u8]) -> Result<(), String> {
        match self {
            Self::Tmux { ptys, .. } => ptys.write(id, data),
            Self::Native(n) => n.write(id, data),
        }
    }

    pub fn resize(&self, id: u32, cols: u16, rows: u16) -> Result<(), String> {
        match self {
            Self::Tmux { ptys, .. } => ptys.resize(id, cols, rows),
            Self::Native(n) => n.resize(id, cols, rows),
        }
    }

    /// The terminal search in a session's history (see `Tmux::search`).
    /// Native sessions have theirs in the tile's terminal (term-search.ts).
    pub fn search(&self, slug: &str, text: &str, step: SearchStep) -> Result<SearchFound, String> {
        match self {
            Self::Tmux { tmux, .. } => tmux.search(slug, text, step),
            Self::Native(_) => Err("native sessions are searched in the terminal".into()),
        }
    }

    /// See `Tmux::end_search`.
    pub fn end_search(&self, slug: &str) {
        if let Self::Tmux { tmux, .. } = self {
            tmux.end_search(slug);
        }
    }

    /// Close a tile; the session keeps running.
    pub fn close(&self, id: u32) {
        match self {
            Self::Tmux { ptys, .. } => ptys.close(id),
            Self::Native(n) => n.detach(id),
        }
    }

    /// The process each session runs (tmux: each pane's), for slowing them
    /// when the computer is hot (thermal.rs).
    pub fn pids(&self) -> Vec<u32> {
        match self {
            Self::Tmux { tmux, .. } => tmux.pane_pids(),
            Self::Native(n) => n.pids(),
        }
    }

    /// Each session with the processes it runs (tmux: its panes'), for the
    /// busiest session (busiest.rs).
    pub fn roots(&self) -> Vec<(SessionInfo, Vec<u32>)> {
        match self {
            Self::Tmux { tmux, .. } => tmux.session_roots(),
            Self::Native(n) => n.roots(),
        }
    }

    /// The processes a session runs (tmux: its panes'); empty when unknown.
    pub fn roots_of(&self, slug: &str) -> Vec<u32> {
        self.roots()
            .into_iter()
            .filter(|(info, _)| info.slug == slug)
            .flat_map(|(_, pids)| pids)
            .collect()
    }

    /// Whether a process whose name `is` matches (e.g. rsync) still runs in
    /// the session. No process table (ps failed) reads as not running.
    pub fn runs(&self, slug: &str, is: impl Fn(&str) -> bool) -> bool {
        crate::upload::runs_in(&self.roots_of(slug), &crate::thermal::processes(), is)
    }

    /// desk is quitting: tmux sessions stay, native ones end.
    pub fn shutdown(&self) {
        match self {
            Self::Tmux { ptys, .. } => ptys.close_all(),
            Self::Native(n) => n.kill_all(),
        }
    }
}

fn native_by_choice() -> bool {
    std::env::var_os("DESK_NATIVE_SESSIONS").is_some_and(|v| v == "1")
}
