// First: its tr! macro is used by the modules below.
#[macro_use]
pub mod i18n;
pub mod accounts;
pub mod admin;
pub mod agents;
pub mod antigravity;
pub mod aux_window;
pub mod backend;
pub mod browser;
pub mod busiest;
pub mod cpu;
pub mod claude_projects;
pub mod coffee;
pub mod conversations;
pub mod discovery;
pub mod docker;
pub mod drag;
pub mod dropdown;
pub mod env;
pub mod file_clipboard;
pub mod external_editor;
pub mod file_editor;
pub mod files_window;
pub mod core_temps;
pub mod fans;
pub mod fan_control;
pub mod git;
pub mod git_actions;
pub mod git_view;
pub mod git_window;
pub mod github;
pub mod grep;
pub mod hooks;
pub mod layout;
pub mod lock;
#[cfg(target_os = "macos")]
pub mod smc;
#[cfg(target_os = "macos")]
mod mac_keys;
#[cfg(target_os = "linux")]
mod linux_keys;
pub mod native;
pub mod new_project;
#[cfg(target_os = "linux")]
mod pam;
pub mod preview;
pub mod proc;
pub mod pricing;
pub mod project;
pub mod prompt_ai;
pub mod prompt_screen;
pub mod prompt_status;
pub mod pty;
pub mod state_watch;
pub mod thermal;
pub mod tile_name;
pub mod tmux;
pub mod wg_tunnel;
mod window_place;
pub mod update;
pub mod upload;
pub mod usage;
pub mod usage_history;
pub mod usage_sessions;
pub mod usage_share;
pub mod usage_transcripts;
pub mod worktrees;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::ipc::{Channel, Response};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};

/// Coffee state lives in its own managed value so the guard thread can reach it.
pub struct AppCoffee(pub coffee::Coffee);

struct App {
    sessions: backend::Backend,
    hooks: hooks::HookFiles,
    layout_path: PathBuf,
    /// Claude's `$VISUAL` wrapper for Ctrl+G (prompt_ai.rs); None if not written.
    prompt_editor: Option<PathBuf>,
    /// tmux's right-click menu is on (Options); see `Tmux::reload_config`.
    tmux_menu: AtomicBool,
    _watcher: Mutex<Option<notify::RecommendedWatcher>>,
    /// Limits and session costs over time (usage_history.rs).
    history: std::sync::Arc<Mutex<usage_history::Recorder>>,
    /// Reads Claude Code's transcripts on from where it stopped (usage_transcripts.rs).
    scanner: std::sync::Arc<Mutex<usage_transcripts::Scanner>>,
    /// The usage popover's last answers, by request, with when they were made.
    details: Mutex<std::collections::HashMap<DetailsKey, (u64, UsageDetails)>>,
}

/// What the usage popover shows beyond the chip.
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct UsageDetails {
    /// The agent's (and account's) limits over the last 8 days.
    history: Vec<usage_history::LimitSample>,
    /// When desk's oldest kept reading was taken.
    recording_since: Option<u64>,
    sessions: Vec<usage_sessions::SessionStatus>,
    share: Option<usage_share::Share>,
}

/// `usage_details`' arguments: agent, account, share mode.
type DetailsKey = (String, Option<String>, Option<String>);

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Bootstrap {
    layout: layout::Layout,
    sessions: Vec<tmux::SessionInfo>,
    states: Vec<hooks::SessionState>,
    home: String,
    /// layout.json as it really is on this system (Options' footer shows it).
    layout_path: String,
    /// Where "new project" suggests creating folders until one is chosen.
    projects_dir: String,
    /// Sessions outlive desk (tmux); false on Windows, where they end with it.
    persistent: bool,
    /// macOS or Linux without tmux: native sessions until it is installed.
    tmux_missing: bool,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct TileInfo {
    path: String,
    branch: Option<String>,
}

#[tauri::command]
fn bootstrap(app: State<App>) -> Bootstrap {
    let layout = layout::load(&app.layout_path);
    i18n::set(&layout.language);
    Bootstrap {
        layout,
        sessions: app.sessions.list(),
        persistent: app.sessions.persistent(),
        tmux_missing: app.sessions.tmux_missing(),
        states: state_watch::read_all(&app.hooks.state_dir),
        home: env::home().display().to_string(),
        layout_path: app.layout_path.display().to_string(),
        projects_dir: new_project::default_parent(&env::home())
            .display()
            .to_string(),
    }
}

#[tauri::command]
fn list_sessions(app: State<App>) -> Vec<tmux::SessionInfo> {
    app.sessions.list()
}

/// The ⏻ button or its shortcut (Options), after the page asked: ⌘Q closes a
/// tile and the menu is gone while docked. Not while locked.
#[tauri::command]
fn quit_desk(handle: AppHandle, lock: State<lock::Lock>) -> Result<(), String> {
    if lock.is_locked() {
        return Err(tr!("desk jest zablokowany", "desk is locked").into());
    }
    handle.exit(0);
    Ok(())
}

/// ⌘S: the project's newest Claude conversations and the ones saved under a
/// name (`saved`, their ids), to resume one: from every Claude account, each
/// marked with its account (it resumes on that one).
#[tauri::command(async)]
fn recent_conversations(app: State<App>, path: String, saved: Vec<String>) -> Vec<conversations::Conversation> {
    let home = env::home();
    let accounts = accounts::effective(&layout::load(&app.layout_path).claude_accounts);
    let mut all: Vec<conversations::Conversation> = accounts
        .iter()
        .flat_map(|a| {
            let dir = accounts::config_dir(&a.dir, &home).join("projects");
            conversations::recent(&dir, Path::new(&path), 40, &saved)
                .into_iter()
                .map(|c| conversations::Conversation { account: a.id.clone(), ..c })
        })
        .collect();
    all.sort_by_key(|c| std::cmp::Reverse(c.modified_ms));
    let mut kept = 0;
    all.retain(|c| {
        kept += 1;
        kept <= 40 || saved.contains(&c.id)
    });
    all
}

/// Each Claude account's folder and the email it is logged in with (Options).
#[tauri::command(async)]
fn claude_accounts(app: State<App>) -> Vec<accounts::AccountInfo> {
    accounts::info(&accounts::effective(&layout::load(&app.layout_path).claude_accounts), &env::home())
}

/// Ensure the tmux session for project + agent + sub-session exists; returns its slug.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn open_session(
    app: State<App>,
    path: String,
    agent: String,
    instance: u32,
    command: Option<String>,
    resume: Option<String>,
    restore: bool,
    account: Option<String>,
    start_deploy: bool,
) -> Result<String, String> {
    let dir = Path::new(&path);
    if !dir.is_dir() {
        return Err(format!("folder does not exist: {path}"));
    }
    // Match by what the session was started for, so a slug collision or an
    // older naming scheme never attaches to another project.
    if let Some(s) = app
        .sessions
        .list()
        .into_iter()
        .find(|s| s.path == path && s.agent == agent && s.instance == instance)
    {
        return Ok(s.slug);
    }
    let slug = tmux::session_slug(dir, &agent, instance);
    let layout = layout::load(&app.layout_path);
    let home = env::home();
    // The Claude account it runs on: its own config folder (accounts.rs).
    let account_dir = if agent == "claude" {
        accounts::find(&layout.claude_accounts, account.as_deref()).map_or("", |a| a.dir.as_str())
    } else {
        ""
    };
    // A tile of the saved layout whose session tmux lost (the computer
    // restarted): Claude carries on with the conversation it had.
    let resume = resume.or_else(|| {
        (restore && agent == "claude")
            .then(|| hooks::last_conversation(&app.hooks.state_dir, &slug))
            .flatten()
    });
    let command = if agent == docker::DOCKER_AGENT {
        // A command desk builds itself from a saved server and validated names.
        if restore {
            return Err(tr!(
                "kafelek Dockera nie wraca po restarcie",
                "a Docker tile does not come back after a restart"
            )
            .into());
        }
        let tile: docker::DockerTile = serde_json::from_str(&command.unwrap_or_default())
            .map_err(|e| {
                tr!(
                    format!("nieprawidłowy kafelek Dockera: {e}"),
                    format!("invalid Docker tile: {e}")
                )
            })?;
        // No live session (reattaching returned above): a deploy starts only
        // from a click confirmed in the Docker panel, whatever the UI believed.
        docker::may_start(&tile, start_deploy)?;
        docker::tile_command(&tile, &layout.docker_hosts, dir)?
    } else if agent == upload::UPLOAD_AGENT {
        // Like Docker: a command desk builds itself, never after a restart.
        if restore {
            return Err(tr!(
                "kafelek wysyłki nie wraca po restarcie",
                "an upload tile does not come back after a restart"
            )
            .into());
        }
        let tile: upload::UploadTile = serde_json::from_str(&command.unwrap_or_default())
            .map_err(|e| {
                tr!(
                    format!("nieprawidłowy kafelek wysyłki: {e}"),
                    format!("invalid upload tile: {e}")
                )
            })?;
        upload::may_start(start_deploy)?;
        upload::tile_command(&tile, &layout.upload_hosts, dir, &home)?
    } else if agent == RUN_AGENT {
        // Only a command the project itself defines (see project::run_targets).
        let command = command.unwrap_or_default();
        if !project::run_targets(dir)
            .iter()
            .any(|t| t.command == command)
        {
            return Err(tr!(
                format!("{path} nie definiuje polecenia „{command}”"),
                format!("{path} does not define the command “{command}”")
            ));
        }
        command
    } else if let Some(id) = resume {
        // ⌘S or a restored tile: a conversation picked up again; its id goes into the command line.
        if agent != "claude" || !conversations::is_session_id(&id) {
            return Err(format!("cannot resume {agent} {id}"));
        }
        format!("claude --resume {id}")
    } else {
        agents::command_for(&agent, &layout.agents).ok_or_else(|| format!("unknown agent: {agent}"))?
    };
    let command = if agent == "antigravity" {
        let path = app.hooks.settings.with_file_name("antigravity-settings.json");
        antigravity::settings(&path, &home).map_err(|err| err.to_string())?;
        let path = path.display().to_string();
        let quoted = if cfg!(windows) {
            agents::ps_quote(&path)
        } else {
            tmux::shell_quote(&path)
        };
        format!("{command} --settings {quoted}")
    } else {
        command
    };
    if app.sessions.has(&slug) {
        return Err(format!(
            "tmux session {slug} already belongs to another folder"
        ));
    }
    let mut env = vec![
        ("DESK_SLUG", slug.clone()),
        ("DESK_STATE_DIR", app.hooks.state_dir.display().to_string()),
        // desk's --settings replaces the status line; the wrapper runs this one.
        (
            "DESK_STATUSLINE",
            usage::user_statusline(&accounts::config_dir(account_dir, &home)).unwrap_or_default(),
        ),
        (
            "DESK_PROMPT_EDITOR",
            app.prompt_editor.as_ref().map(|p| p.display().to_string()).unwrap_or_default(),
        ),
    ];
    if let Some(config) = accounts::session_env(account_dir, &home) {
        env.push(("CLAUDE_CONFIG_DIR", config));
    }
    app.sessions.start(
        &slug,
        dir,
        &agent,
        &command,
        &app.hooks.settings,
        &env,
        instance,
    )?;
    Ok(slug)
}

/// The server of the VPN config saved for prompt rewriting (never the key).
#[tauri::command]
fn prompt_ai_vpn(app: State<App>) -> Option<String> {
    prompt_ai::vpn_endpoint(&app.layout_path)
}

/// Saves (or with "" removes) the WireGuard config pasted in Options.
#[tauri::command]
fn set_prompt_ai_vpn(app: State<App>, conf: String) -> Result<Option<String>, String> {
    prompt_ai::save_vpn(&app.layout_path, &conf)
}

/// A name for the Claude tile whose conversation is in `transcript`, after
/// `prompt` was typed there (None: only the title the conversation already
/// has); `name` is the tile's own, `topic` the last name suggested for this
/// conversation. Waits for Claude Code's title, so off the main thread.
#[tauri::command]
async fn suggest_tile_name(
    app: State<'_, App>,
    transcript: String,
    prompt: Option<String>,
    name: Option<String>,
    topic: Option<String>,
) -> Result<Option<tile_name::Suggestion>, String> {
    let layout_path = app.layout_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let transcript = Path::new(&transcript);
        if !tile_name::is_transcript(transcript) {
            return None;
        }
        let saved = layout::load(&layout_path);
        if !saved.name_suggestions {
            return None;
        }
        let ask = |body: &serde_json::Value| tile_name::ask_llm(&layout_path, body);
        let src = tile_name::Sources {
            cfg: tile_name::llm(&saved.prompt_ai),
            ask: &ask,
            title_wait: tile_name::TITLE_WAIT,
        };
        tile_name::suggest(transcript, prompt.as_deref(), name.as_deref(), topic.as_deref(), &src)
    })
    .await
    .map_err(|e| e.to_string())
}

/// The prompt pill's "Cofnij": the next Ctrl+G in that session puts back the
/// draft from before the rewrite (prompt_status.rs).
#[tauri::command]
fn prompt_ai_undo(app: State<App>, slug: String) -> Result<(), String> {
    prompt_status::request_undo(&app.hooks.state_dir, &slug)
}

#[tauri::command]
fn list_agents(app: State<App>) -> Vec<agents::AgentInfo> {
    agents::list(&layout::load(&app.layout_path).agents)
}

#[tauri::command]
fn create_project(parent: String, name: String, git: bool) -> Result<String, String> {
    new_project::create(Path::new(&parent), &name, git).map(|p| p.display().to_string())
}

#[tauri::command]
async fn github_repos() -> Result<Vec<github::Repo>, String> {
    tauri::async_runtime::spawn_blocking(github::repos)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn github_status() -> Result<github::Status, String> {
    tauri::async_runtime::spawn_blocking(github::status)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn github_login_start() -> Result<github::LoginCode, String> {
    tauri::async_runtime::spawn_blocking(github::login_start)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn github_login_wait(id: u64) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || github::login_wait(id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn github_login_cancel() {
    github::login_cancel();
}

#[tauri::command]
async fn clone_project(parent: String, name: String, repo: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        github::clone(Path::new(&parent), &name, &repo).map(|p| p.display().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn kill_session(app: State<App>, slug: String) -> Result<(), String> {
    app.sessions.kill(&slug)?;
    let _ = std::fs::remove_file(app.hooks.state_dir.join(format!("{slug}.json")));
    Ok(())
}

#[tauri::command]
fn pty_attach(
    handle: AppHandle,
    app: State<App>,
    slug: String,
    cols: u16,
    rows: u16,
    on_data: Channel<Response>,
) -> Result<u32, String> {
    app.sessions.attach(handle, &slug, cols, rows, on_data)
}

#[tauri::command(async)]
fn pty_write(
    app: State<App>,
    lock: State<lock::Lock>,
    id: u32,
    data: String,
) -> Result<(), String> {
    if lock.is_locked() {
        return Err(tr!("desk jest zablokowany", "desk is locked").into());
    }
    app.sessions.write(id, data.as_bytes())
}

/// Async: locking waits for the extra windows' turn (aux_window.rs), which
/// must never be on the main thread.
#[tauri::command(async)]
fn lock_desk(handle: AppHandle, lock: State<lock::Lock>) -> Result<(), String> {
    lock.lock(&handle)
}

/// Shows the system's dialog (Touch ID, Windows Hello) or checks the typed
/// password (Linux), so it runs off the main thread.
#[tauri::command(async)]
fn unlock_desk(
    handle: AppHandle,
    lock: State<lock::Lock>,
    password: Option<String>,
) -> Result<(), String> {
    lock.unlock(&handle, password.as_deref())
}

/// Show a link in the side panel at `bounds`; returns what the address bar shows.
#[tauri::command]
fn open_preview(
    handle: AppHandle,
    window: tauri::Window,
    url: String,
    bounds: preview::Bounds,
) -> Result<String, String> {
    preview::open(&handle, window.label(), &url, bounds)
}

#[tauri::command]
fn preview_bounds(handle: AppHandle, bounds: preview::Bounds) {
    preview::set_bounds(&handle, bounds);
}

#[tauri::command]
fn preview_visible(handle: AppHandle, visible: bool) {
    preview::set_visible(&handle, visible);
}

#[tauri::command]
fn preview_close(handle: AppHandle) {
    preview::close(&handle);
}

#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    preview::read_text(Path::new(&path))
}

#[tauri::command]
fn write_text(path: String, text: String) -> Result<(), String> {
    preview::write_text(Path::new(&path), &text)
}

#[tauri::command]
fn preview_nav(handle: AppHandle, action: String) -> Result<(), String> {
    preview::navigate(&handle, &action)
}

/// Plan limits for the given agents: local files, plus Claude's account usage every 5 minutes.
#[tauri::command(async)]
async fn usage(app: State<'_, App>, agents: Vec<String>) -> Result<Vec<usage::Usage>, String> {
    // Off the main thread: every 5 minutes this asks Anthropic (up to 10 s).
    let state = app.hooks.state_dir.clone();
    let accounts = layout::load(&app.layout_path).claude_accounts;
    let history = app.history.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let home = env::home();
        let u = usage::usage(&agents, &accounts, &state, &home);
        let now = usage::now();
        let costs = if agents.iter().any(|a| a == "claude") {
            let split = accounts::effective(&accounts).len() > 1;
            usage_history::cost_samples(now, &usage_sessions::read(&state, &accounts, &home), split)
        } else {
            Vec::new()
        };
        let recorded = history
            .lock()
            .map_err(|e| e.to_string())
            .and_then(|mut h| h.record(now, &usage_history::limit_samples(now, &u), &costs).map_err(|e| e.to_string()));
        // History must never cost the chip its numbers: say it once and go on.
        static SAID: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        if let Err(e) = recorded
            && !SAID.swap(true, std::sync::atomic::Ordering::Relaxed)
        {
            eprintln!("desk: usage history: {e}");
        }
        u
    })
    .await
    .map_err(|e| e.to_string())
}

/// History, sessions and share of the 5-hour window for the usage popover;
/// the same request within 30 s gets the same answer. `share` None leaves
/// the share out, "transcripts" counts it from Claude Code's transcripts,
/// anything else from the sessions' cost in desk's history.
#[tauri::command(async)]
async fn usage_details(
    app: State<'_, App>,
    agent: String,
    account: Option<String>,
    share: Option<String>,
) -> Result<UsageDetails, String> {
    let key = (agent.clone(), account.clone(), share.clone());
    let now = usage::now();
    if let Some((at, d)) = app.details.lock().map_err(|e| e.to_string())?.get(&key)
        && now.saturating_sub(*at) < 30
    {
        return Ok(d.clone());
    }
    let state = app.hooks.state_dir.clone();
    let accounts = layout::load(&app.layout_path).claude_accounts;
    let history = app.history.clone();
    let scanner = app.scanner.clone();
    // The tiles' sessions: only theirs show in the popover.
    let live: std::collections::HashSet<String> = app.sessions.list().into_iter().map(|s| s.slug).collect();
    let d = tauri::async_runtime::spawn_blocking(move || -> Result<UsageDetails, String> {
        let home = env::home();
        let (limits, costs) = history.lock().map_err(|e| e.to_string())?.load(0);
        let recording_since = limits.iter().map(|l| l.t).chain(costs.iter().map(|c| c.t)).min();
        let limits: Vec<_> = limits.into_iter().filter(|l| l.agent == agent && l.account == account).collect();
        let effective = accounts::effective(&accounts);
        let owner = accounts::find(&effective, account.as_deref()).filter(|_| agent == "claude");
        let Some(owner) = owner else {
            return Ok(UsageDetails { history: limits, recording_since, sessions: Vec::new(), share: None });
        };
        let mut sessions: Vec<_> =
            usage_sessions::read(&state, &accounts, &home).into_iter().filter(|s| s.account == owner.id).collect();
        // Which models each open session used (Fable from a subagent, or before a switch to Opus).
        scanner.lock().map_err(|e| e.to_string())?.fill(&mut sessions, &live);
        let start = usage_share::window_start(&limits, now);
        let share = match (share.as_deref(), start) {
            (None, _) | (_, None) => None,
            (Some("transcripts"), Some(start)) => {
                let projects = accounts::config_dir(&owner.dir, &home).join("projects");
                let costs = scanner.lock().map_err(|e| e.to_string())?.scan(&projects, start);
                Some(usage_share::from_transcripts(&costs, &sessions, &owner.id))
            }
            (Some(_), Some(start)) => Some(usage_share::from_costs(&costs, account.as_deref(), start, recording_since)),
        };
        Ok(UsageDetails { history: limits, recording_since, sessions, share })
    })
    .await
    .map_err(|e| e.to_string())??;
    app.details.lock().map_err(|e| e.to_string())?.insert(key, (now, d.clone()));
    Ok(d)
}

/// Cost and tokens per model from `from` to `to` (seconds), from the
/// account's Claude Code transcripts: the usage chart's breakdown of a bar.
/// Other agents have no transcripts desk reads: an empty list.
#[tauri::command(async)]
async fn usage_models(
    app: State<'_, App>,
    agent: String,
    account: Option<String>,
    from: u64,
    to: u64,
) -> Result<Vec<usage_transcripts::ModelCost>, String> {
    let accounts = layout::load(&app.layout_path).claude_accounts;
    let scanner = app.scanner.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<usage_transcripts::ModelCost>, String> {
        let effective = accounts::effective(&accounts);
        let Some(owner) = accounts::find(&effective, account.as_deref()).filter(|_| agent == "claude") else {
            return Ok(Vec::new());
        };
        let projects = accounts::config_dir(&owner.dir, &env::home()).join("projects");
        Ok(scanner.lock().map_err(|e| e.to_string())?.models(&projects, from, to))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Folder for plain conversations (⌘R) that belong to no project.
#[tauri::command]
fn chat_dir() -> Result<String, String> {
    let dir = env::support_dir().join("rozmowa");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // Claude reads this as the folder's instructions; yours to edit, never overwritten.
    let md = dir.join("CLAUDE.md");
    if !md.exists() {
        std::fs::write(&md, CHAT_MD).map_err(|e| e.to_string())?;
    }
    Ok(dir.display().to_string())
}

const CHAT_MD: &str = "# Rozmowa

To nie jest projekt, tylko zwykła rozmowa, jak w czacie. Rozmawiamy o czymkolwiek.
Odpowiadaj wprost i zwięźle. Nie przeglądaj tego folderu, nie twórz plików i nie
uruchamiaj poleceń, chyba że wyraźnie o to poproszę.
";

#[tauri::command]
fn open_external(app: State<'_, App>, url: String, browser: Option<String>) -> Result<(), String> {
    let editors = layout::load(&app.layout_path).external_editors;
    preview::open_external(&url, browser.as_deref().unwrap_or("auto"), &editors)
}

/// desk's window. Not `get_webview_window("main")`: that finds nothing once
/// the side panel's preview (a second webview) is inside the window, which
/// left the dropdown, the lock and the window's place without a window until
/// desk restarted.
pub(crate) fn main_window<R: tauri::Runtime, M: Manager<R>>(app: &M) -> Option<tauri::Window<R>> {
    app.get_window("main")
}

/// Options: on Linux, desk's shortcuts on Start (Super); see linux_keys.rs.
#[tauri::command]
fn set_super_keys(on: bool) {
    #[cfg(target_os = "linux")]
    linux_keys::set(on);
    let _ = on;
}

/// Options changed the dropdown (⌘`): register or drop the shortcut, refit the window.
#[tauri::command]
fn dropdown_apply(handle: AppHandle) -> Result<(), String> {
    dropdown::apply(&handle)
}

/// The button in place of the traffic lights: from the dropdown back to the window.
#[tauri::command]
fn dropdown_leave(handle: AppHandle) {
    dropdown::leave(&handle);
}

#[tauri::command]
fn is_locked(lock: State<lock::Lock>) -> bool {
    lock.is_locked()
}

#[tauri::command]
fn pty_resize(app: State<App>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    app.sessions.resize(id, cols, rows)
}

#[tauri::command]
fn pty_close(app: State<App>, id: u32) {
    app.sessions.close(id);
}

/// The terminal search (⌃⌘F) in a tmux session's history. Async: it runs
/// tmux, which must not hold up the main thread.
#[tauri::command(async)]
fn term_search(
    app: State<App>,
    lock: State<lock::Lock>,
    slug: String,
    text: String,
    step: tmux::SearchStep,
) -> Result<tmux::SearchFound, String> {
    if lock.is_locked() {
        return Err(tr!("desk jest zablokowany", "desk is locked").into());
    }
    app.sessions.search(&slug, &text, step)
}

#[tauri::command(async)]
fn term_search_end(app: State<App>, slug: String) {
    app.sessions.end_search(&slug);
}

#[tauri::command]
fn save_layout(app: State<App>, guard: State<thermal::Guard>, layout: layout::Layout) -> Result<(), String> {
    guard.configure(
        thermal::Mode::parse(&layout.thermal_mode),
        layout.thermal_limit,
        thermal::normalize_steps(layout.fan_steps.clone()),
        thermal::StepDown::new(layout.fan_margin, layout.fan_wait),
    );
    guard.set_emergency(thermal::emergency_limit(layout.emergency_on, layout.emergency_at));
    if app.tmux_menu.swap(layout.tmux_menu, Ordering::Relaxed) != layout.tmux_menu {
        app.sessions.reload_config(layout.tmux_menu);
    }
    i18n::set(&layout.language);
    layout::save(&app.layout_path, &layout).map_err(|e| e.to_string())
}

/// Sessions started with ⌘U: a project command (dev server, tests...).
const RUN_AGENT: &str = "run";

#[tauri::command]
async fn project_files(path: String) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || project::files(Path::new(&path)))
        .await
        .unwrap_or_default()
}

/// Containers, images, networks and volumes of the saved Docker servers.
#[tauri::command(async)]
fn docker_overview(app: State<'_, App>) -> docker::Overview {
    docker::overview(&layout::load(&app.layout_path).docker_hosts)
}

#[tauri::command(async)]
fn docker_image_rm(app: State<'_, App>, host: String, image: String) -> Result<(), String> {
    docker::image_rm(&layout::load(&app.layout_path).docker_hosts, &host, &image)
}

#[tauri::command(async)]
fn docker_restart(app: State<'_, App>, host: String, container: String) -> Result<(), String> {
    docker::restart(&layout::load(&app.layout_path).docker_hosts, &host, &container)
}

#[tauri::command]
fn upload_tools() -> upload::UploadTools {
    upload::tools()
}

#[tauri::command(async)]
fn upload_suggestions() -> Vec<String> {
    upload::suggestions()
}

/// Size in bytes of a project file and its name on the server, refused when it leaves the project.
#[tauri::command(async)]
fn upload_file_size(path: String, file: String) -> Result<upload::UploadFile, String> {
    upload::file_info(Path::new(&path), &file)
}

/// Whether the session still has a running rsync (closing it asks first).
#[tauri::command(async)]
fn upload_running(app: State<'_, App>, slug: String) -> bool {
    app.sessions.runs(&slug, upload::is_transfer)
}

/// The folders (of open cards) that hold a compose file: a deploy may run there.
#[tauri::command(async)]
fn compose_dirs(paths: Vec<String>) -> Vec<String> {
    docker::compose_dirs(&paths)
}

/// One folder of the project, opened in the tree (`node_modules/`...).
#[tauri::command]
async fn project_dir(path: String, rel: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || project::dir(Path::new(&path), &rel))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn search_files(path: String, query: String) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || project::search(Path::new(&path), &query))
        .await
        .unwrap_or_default()
}

/// Find in Files: matching lines of the project's files, matches marked.
#[tauri::command]
async fn grep_files(
    path: String,
    query: String,
    case: bool,
    word: bool,
    regex: bool,
) -> Result<grep::GrepResult, String> {
    let opts = grep::GrepOptions { case, word, regex };
    tauri::async_runtime::spawn_blocking(move || grep::grep(Path::new(&path), &query, opts))
        .await
        .map_err(|e| e.to_string())?
}

/// Find in Files: the text of a project file for the read-only preview.
#[tauri::command]
async fn read_project_text(path: String, file: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || grep::read_project_text(Path::new(&path), &file))
        .await
        .map_err(|e| e.to_string())?
}

/// Open a project file at a line in the program Options give its extension
/// (external_editor.rs), else in the file editor chosen there; no shell.
#[tauri::command]
fn open_file_at(app: State<'_, App>, path: String, file: String, line: u32) -> Result<(), String> {
    let layout = layout::load(&app.layout_path);
    if let Some(editor) = external_editor::for_file(&layout.external_editors, Path::new(&file)) {
        let full = project::inside(Path::new(&path), &file)?;
        return external_editor::open(editor, &env::home(), &full, Some(line));
    }
    let cmd = layout.file_editor;
    // The command first: an empty or refused one says so whatever the file.
    file_editor::program(&cmd, &env::home())?;
    let full = project::inside(Path::new(&path), &file)?;
    file_editor::open(&cmd, &env::home(), &full, line)
}

/// "Open in editor": a project folder in the file editor chosen in Options,
/// as a project (`subl dir`); no shell.
#[tauri::command]
fn open_folder_in_editor(app: State<'_, App>, path: String) -> Result<(), String> {
    let cmd = layout::load(&app.layout_path).file_editor;
    file_editor::open_folder(&cmd, &env::home(), Path::new(&path))
}

/// The tree's "Open in …": a project file in the external editor `editor` (by name).
#[tauri::command]
fn open_with_editor(app: State<'_, App>, editor: String, path: String, file: String) -> Result<(), String> {
    let editors = layout::load(&app.layout_path).external_editors;
    let editor = external_editor::named(&editors, &editor)
        .ok_or_else(|| tr!(format!("nie ma edytora {editor}"), format!("no editor {editor}")))?;
    let full = project::inside(Path::new(&path), &file)?;
    external_editor::open(editor, &env::home(), &full, None)
}

/// Options: the external editors, checked as a whole before they are saved.
#[tauri::command]
fn check_external_editors(editors: Vec<external_editor::ExternalEditor>) -> Result<(), String> {
    external_editor::check(&editors, &env::home())
}

/// Options: is this editor command safe and present? (checked before saving,
/// by the same rules as opening a file)
#[tauri::command]
fn check_file_editor(cmd: String) -> Result<(), String> {
    file_editor::program(&cmd, &env::home()).map(|_| ())
}

/// The browser web pages go to ("Brave", "Chrome"), or None for the system's.
#[tauri::command]
fn browser_name(browser: String) -> Option<&'static str> {
    browser::find(&browser).map(|b| b.name)
}

/// A newer desk release, if any (an error without the GitHub CLI).
#[tauri::command]
async fn update_check() -> Result<Option<update::Update>, String> {
    tauri::async_runtime::spawn_blocking(update::check)
        .await
        .map_err(|e| e.to_string())?
}

/// Download and put `version` in place, start it and quit.
#[tauri::command]
async fn update_install(handle: AppHandle, version: String) -> Result<(), String> {
    let start = tauri::async_runtime::spawn_blocking(move || update::install(&version))
        .await
        .map_err(|e| e.to_string())??;
    let mut cmd = if cfg!(windows) {
        let (exe, args) = start.split_first().ok_or(tr!("nic do uruchomienia", "nothing to run"))?;
        let mut c = std::process::Command::new(exe);
        c.args(args);
        c
    } else {
        // Start the new desk once this one is gone (arguments stay arguments).
        let mut c = std::process::Command::new("/bin/sh");
        c.arg("-c")
            .arg(r#"while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; shift; exec "$@""#)
            .arg("sh")
            .arg(std::process::id().to_string())
            .args(&start);
        c
    };
    cmd.spawn().map_err(|e| format!("start: {e}"))?;
    handle.exit(0);
    Ok(())
}

#[tauri::command]
fn dropped_paths() -> Vec<String> {
    drag::paths()
}

#[tauri::command]
fn reveal_path(path: String) -> Result<(), String> {
    project::reveal(Path::new(&path))
}

/// A file of the project at `path` to the clipboard, as a file to paste.
#[tauri::command]
fn copy_file(path: String, file: String) -> Result<(), String> {
    file_clipboard::copy(Path::new(&path), &file)
}

/// The files in the clipboard into `dir` of the project at `path`; off the
/// main thread, a folder may take a while. Returns where they went.
#[tauri::command(async)]
fn paste_files(path: String, dir: String) -> Result<Vec<String>, String> {
    file_clipboard::paste(Path::new(&path), &dir)
}

#[tauri::command]
fn preview_file(
    handle: AppHandle,
    window: tauri::Window,
    path: String,
    file: String,
    bounds: preview::Bounds,
) -> Result<String, String> {
    let full = project::inside(Path::new(&path), &file)?;
    preview::open(&handle, window.label(), &full.display().to_string(), bounds)
}

#[tauri::command]
fn run_targets(path: String) -> Vec<project::RunTarget> {
    project::run_targets(Path::new(&path))
}

#[tauri::command]
fn git_branches(path: String) -> Result<Vec<String>, String> {
    git::branches(Path::new(&path))
}

#[tauri::command(async)]
fn git_status_summary(path: String) -> Option<git::GitSummary> {
    git::summary(Path::new(&path))
}

#[tauri::command(async)]
fn git_refs(path: String) -> Result<git_view::RepoRefs, String> {
    git_view::refs(Path::new(&path))
}

#[tauri::command(async)]
fn git_log(path: String, skip: usize) -> Result<Vec<git_view::Commit>, String> {
    git_view::log(Path::new(&path), skip)
}

#[tauri::command(async)]
fn git_checkout(path: String, refname: String) -> git_actions::Outcome {
    git_actions::checkout(Path::new(&path), &refname)
}

#[tauri::command(async)]
fn git_merge(path: String, refname: String) -> git_actions::Outcome {
    git_actions::merge(Path::new(&path), &refname)
}

#[tauri::command(async)]
fn git_create_branch(path: String, name: String) -> git_actions::Outcome {
    git_actions::create_branch(Path::new(&path), &name)
}

#[tauri::command(async)]
fn git_push(path: String, tags: git_actions::PushTags) -> git_actions::Outcome {
    git_actions::push(Path::new(&path), tags)
}

#[tauri::command(async)]
fn git_fetch(path: String) -> git_actions::Outcome {
    git_actions::fetch(Path::new(&path))
}

#[tauri::command(async)]
fn git_push_command(path: String, tags: git_actions::PushTags) -> Result<String, String> {
    git_actions::push_command(Path::new(&path), tags)
}

#[tauri::command(async)]
fn git_push_preview(path: String) -> Result<git_actions::PushPreview, String> {
    git_actions::push_preview(Path::new(&path))
}

#[tauri::command]
fn git_switch(path: String, branch: String) -> Result<(), String> {
    git::switch(Path::new(&path), &branch)
}

/// What the palette shows about worktrees: branch, changes, merged or not.
#[tauri::command(async)]
fn worktree_states(paths: Vec<String>) -> Vec<Option<worktrees::WorktreeState>> {
    worktrees::states(&paths.into_iter().map(PathBuf::from).collect::<Vec<_>>())
}

/// Bytes a worktree takes on disk; only for a linked worktree.
#[tauri::command(async)]
fn worktree_size(path: String) -> Option<u64> {
    let path = Path::new(&path);
    git::main_repo_of(path)?;
    worktrees::dir_size(path, std::time::Duration::from_secs(20))
}

/// Bytes a project folder takes on disk, without the folders in `skip` (its
/// worktrees inside it, counted on their own). A big build folder takes a
/// minute to count, so the limit is long and the count runs on the blocking
/// pool, where it holds no runtime worker the other commands need.
#[tauri::command]
async fn project_size(path: String, skip: Vec<String>) -> Option<u64> {
    let skip: Vec<PathBuf> = skip.into_iter().map(PathBuf::from).collect();
    tauri::async_runtime::spawn_blocking(move || {
        worktrees::dir_size_skipping(Path::new(&path), &skip, std::time::Duration::from_secs(300))
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command(async)]
fn worktree_remove(path: String, expect_merged: bool, changes: worktrees::Changes, shown: Option<String>) -> Result<worktrees::Removed, worktrees::RemoveFailure> {
    worktrees::remove(Path::new(&path), expect_merged, changes, shown.as_deref())
}

#[tauri::command]
fn tile_info(paths: Vec<String>) -> Vec<TileInfo> {
    paths
        .into_iter()
        .map(|path| TileInfo {
            branch: git::branch(Path::new(&path)),
            path,
        })
        .collect()
}

/// Can this Mac's fans be driven, and is the permission installed (Options).
#[tauri::command]
fn fans_info() -> fans::Info {
    fans::info()
}

/// The one admin password prompt for the fans (fans.rs).
#[tauri::command]
async fn fans_install() -> Result<fans::Info, String> {
    tauri::async_runtime::spawn_blocking(fans::install)
        .await
        .map_err(|e| e.to_string())?
}

/// Fans back to auto and held there while the password prompt is open, then
/// the helper and its rule removed and the mode without fans.
#[tauri::command]
async fn fans_uninstall(guard: State<'_, thermal::Guard>) -> Result<fans::Info, String> {
    guard.pause_fans();
    let support = env::support_dir();
    let result = tauri::async_runtime::spawn_blocking(move || fans::uninstall(&support))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    if result.is_ok() {
        guard.drop_fan_mode();
    }
    guard.resume_fans();
    result
}

#[tauri::command]
fn thermal_status(guard: State<thermal::Guard>) -> thermal::Status {
    guard.status()
}

/// The top bar's "resume" after an emergency stop: refused, with the reason,
/// while macOS is critical or until the CPU has cooled down
/// (thermal::RESUME_MARGIN).
#[tauri::command]
fn thermal_resume(guard: State<thermal::Guard>) -> Result<thermal::Status, String> {
    guard.resume().map_err(|why| match why {
        thermal::Refusal::Hot(avg) => {
            let (c, at) = (avg.round(), guard.status().emergency as f32 - thermal::RESUME_MARGIN);
            tr!(
                format!("Najgorętszy czujnik ma jeszcze {c}°C: karty wznowisz od {at}°C (albo wyłącz awaryjne zatrzymanie w Opcjach)."),
                format!("The hottest sensor is still at {c}°C: the tiles can resume from {at}°C (or turn the emergency stop off in Options).")
            )
        }
        thermal::Refusal::Critical => tr!(
            "macOS wciąż zgłasza krytyczną temperaturę: karty wznowisz, gdy to minie (albo wyłącz awaryjne zatrzymanie w Opcjach).".to_string(),
            "macOS still reports a critical temperature: the tiles can resume once it passes (or turn the emergency stop off in Options).".to_string()
        ),
    })
}

/// The temperature chip's panel, every 2 s while it is open (cpu.rs): CPU
/// use and its history, the load average, and with `processes` the top
/// processes and the busiest session (the first such call measures over
/// 0.4 s). Without: the panel hides them, so no process is read.
#[tauri::command(async)]
fn cpu_details(app: State<App>, monitor: State<cpu::Monitor>, processes: bool) -> cpu::Details {
    let roots = processes.then(|| app.sessions.roots());
    monitor.details(roots.as_deref())
}

#[tauri::command]
fn coffee_status(coffee: State<AppCoffee>) -> coffee::Status {
    coffee.0.status()
}

/// May show the macOS admin password dialog, so it runs off the main thread.
#[tauri::command(async)]
fn coffee_set(coffee: State<AppCoffee>, level: coffee::Level) -> Result<coffee::Status, String> {
    coffee.0.set(level)
}

#[tauri::command(async)]
fn coffee_uninstall(coffee: State<AppCoffee>) -> Result<coffee::Status, String> {
    coffee.0.uninstall_helper()
}

#[tauri::command(async)]
fn coffee_restore(coffee: State<AppCoffee>) -> Result<coffee::Status, String> {
    coffee.0.restore_sleep()
}

/// Git repos under ~ (3 levels) plus projects from every Claude account's
/// `projects` folder and hand-added folders. Read-only and local; runs off the main thread.
#[tauri::command]
async fn list_projects(app: State<'_, App>, extra: Vec<String>) -> Result<Vec<discovery::Project>, String> {
    let home = env::home();
    // Projects Claude was used in, on every account.
    let claude_projects_dirs = accounts::effective(&layout::load(&app.layout_path).claude_accounts)
        .iter()
        .map(|a| accounts::config_dir(&a.dir, &home).join("projects"))
        .collect();
    Ok(tauri::async_runtime::spawn_blocking(move || {
        discovery::discover(&discovery::DiscoverOptions {
            claude_projects_dirs,
            home,
            max_depth: 3,
            extra: extra.into_iter().map(PathBuf::from).collect(),
        })
    })
    .await
    .unwrap_or_default())
}

/// While locked only Edit remains: no Hide, Minimize, Full Screen or Quit
/// that could take the window off screen.
pub(crate) fn menu(app: &AppHandle, locked: bool) -> tauri::Result<Menu<tauri::Wry>> {
    if locked {
        let edit =
            Submenu::with_items(app, "Edit", true, &[&PredefinedMenuItem::copy(app, None)?])?;
        return Menu::with_items(app, &[&edit]);
    }
    // No "Close Window" (⌘W closes a tile) and no Select All / Undo, which
    // would act on the page instead of the focused terminal.
    let app_menu = Submenu::with_items(
        app,
        "desk",
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            // No ⌘Q: that closes a tile (see mac_keys.rs).
            &MenuItem::with_id(app, "quit", "Quit desk", true, None::<&str>)?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
        ],
    )?;
    // Full screen without a key: macOS's own (⌃⌘F) is desk's terminal search
    // (keys.ts), and the menu would take it before the page sees it.
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &MenuItem::with_id(app, "fullscreen", "Toggle Full Screen", true, None::<&str>)?,
        ],
    )?;
    Menu::with_items(app, &[&app_menu, &edit, &window])
}

/// One expansion only: it embeds Info.plist, which may be defined once.
fn context<R: tauri::Runtime>() -> tauri::Context<R> {
    tauri::generate_context!()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    env::init();
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        // The system clipboard for the terminals: the webview refuses script
        // writes (OSC 52 from tmux) and reads outside a click.
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        dropdown::toggle(app);
                    }
                })
                .build(),
        )
        .register_uri_scheme_protocol(preview::SCHEME, |_ctx, req| preview::serve(&req));
    // A menu only on macOS: on Windows and Linux it is a bar in the window whose
    // Edit > Copy (Ctrl+C) would take Ctrl+C away from the terminals.
    let builder = if cfg!(target_os = "macos") {
        builder.menu(|app| menu(app, false)).on_menu_event(|app, event| {
            if event.id() == "quit" {
                app.exit(0);
            } else if event.id() == "fullscreen" {
                // The window in front, as macOS's own item did: desk or the files window.
                if let Some(w) = app.webview_windows().into_values().find(|w| w.is_focused().unwrap_or(false)) {
                    let _ = w.set_fullscreen(!w.is_fullscreen().unwrap_or(false));
                }
            }
        })
    } else {
        builder
    };
    builder
        .setup(|app| {
            let support = env::support_dir();
            let sessions = backend::Backend::new(app.handle(), &support)?;
            let saved = layout::load(&support.join("layout.json"));
            i18n::set(&saved.language);
            let ids: Vec<String> = agents::list(&saved.agents)
                .into_iter()
                .map(|a| a.id)
                .collect();
            sessions.retag_untagged(&ids);
            sessions.clean_env();
            sessions.reload_config(saved.tmux_menu);
            let hooks = hooks::install(&support)?;
            let watcher = state_watch::watch(app.handle().clone(), &hooks.state_dir).ok();
            app.manage(lock::Lock::default());
            #[cfg(target_os = "macos")]
            mac_keys::install(app.handle());
            if let Some(w) = crate::main_window(app) {
                window_place::restore(&w, &window_place::file(&support));
                #[cfg(target_os = "linux")]
                {
                    linux_keys::set(saved.super_keys);
                    linux_keys::install(&w);
                }
            }
            app.manage(AppCoffee(coffee::Coffee::new(&support)));
            coffee::spawn_guard(app.handle().clone());
            app.manage(App {
                sessions,
                hooks,
                layout_path: support.join("layout.json"),
                prompt_editor: prompt_ai::install(&support).ok(),
                tmux_menu: AtomicBool::new(saved.tmux_menu),
                _watcher: Mutex::new(watcher),
                history: std::sync::Arc::new(Mutex::new(usage_history::Recorder::open(
                    support.join("usage-history.jsonl"),
                ))),
                scanner: Default::default(),
                details: Default::default(),
            });
            app.manage(thermal::Guard::new(
                thermal::Mode::parse(&saved.thermal_mode),
                saved.thermal_limit,
                saved.fan_steps.clone(),
                thermal::StepDown::new(saved.fan_margin, saved.fan_wait),
                thermal::emergency_limit(saved.emergency_on, saved.emergency_at),
                &support,
            ));
            app.manage(cpu::Monitor::default());
            let handle = app.handle().clone();
            thermal::spawn(move |reading| {
                // The panel's history: one point with each reading.
                handle.state::<cpu::Monitor>().tick();
                let roots = || handle.state::<App>().sessions.pids();
                if let Some(s) = handle.state::<thermal::Guard>().tick(reading, roots) {
                    let _ = handle.emit("thermal", s);
                }
            });
            app.manage(dropdown::Dropdown::new(support.join("layout.json")));
            // Taken by another app: desk still starts, Options shows why.
            if let Err(e) = dropdown::apply(app.handle()) {
                eprintln!("dropdown: {e}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            prompt_ai_vpn,
            set_prompt_ai_vpn,
            set_super_keys,
            prompt_ai_undo,
            suggest_tile_name,
            open_session,
            kill_session,
            pty_attach,
            pty_write,
            pty_resize,
            pty_close,
            term_search,
            term_search_end,
            save_layout,
            tile_info,
            git_branches,
            project_files,
            project_dir,
            search_files,
            grep_files,
            read_project_text,
            open_file_at,
            check_file_editor,
            open_folder_in_editor,
            reveal_path,
            copy_file,
            paste_files,
            browser_name,
            update_check,
            update_install,
            preview_file,
            run_targets,
            git_switch,
            worktree_states,
            worktree_size,
            project_size,
            worktree_remove,
            git_refs,
            git_log,
            git_checkout,
            git_merge,
            git_create_branch,
            git_push,
            git_push_preview,
            git_fetch,
            git_push_command,
            git_status_summary,
            list_projects,
            list_sessions,
            thermal_status,
            thermal_resume,
            cpu_details,
            fans_info,
            fans_install,
            fans_uninstall,
            coffee_status,
            coffee_set,
            coffee_restore,
            coffee_uninstall,
            lock_desk,
            unlock_desk,
            is_locked,
            dropdown_apply,
            dropdown_leave,
            open_preview,
            preview_bounds,
            preview_visible,
            preview_close,
            preview_nav,
            read_text,
            write_text,
            open_external,
            open_with_editor,
            check_external_editors,
            chat_dir,
            usage,
            list_agents,
            create_project,
            github_repos,
            github_status,
            github_login_start,
            github_login_wait,
            github_login_cancel,
            clone_project,
            dropped_paths,
            recent_conversations,
            claude_accounts,
            usage_details,
            usage_models,
            docker_overview,
            docker_image_rm,
            docker_restart,
            upload_tools,
            upload_suggestions,
            upload_file_size,
            upload_running,
            compose_dirs,
            quit_desk,
            files_window::files_window_open,
            files_window::files_window_hide,
            files_window::files_window_destroy,
            files_window::focus_main_window,
            git_window::git_window_open,
            git_window::git_window_hide,
            git_window::git_window_destroy,
        ])
        .on_window_event(|window, event| {
            for aux in [&files_window::WINDOW, &git_window::WINDOW] {
                if window.label() != aux.label {
                    continue;
                }
                match event {
                    // Closing only hides it: its state and edits stay.
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        aux.hide(window.app_handle());
                    }
                    tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => window_place::save_soon(
                        window.app_handle(),
                        aux.label,
                        (aux.place)(&env::support_dir()),
                    ),
                    _ => {}
                }
                return;
            }
            if window.label() != "main" {
                return;
            }
            if matches!(event, tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)) {
                window_place::save_soon(window.app_handle(), "main", window_place::file(&env::support_dir()));
            }
            let locked = window.state::<lock::Lock>().is_locked();
            // The main window goes: the files and git windows (maybe hidden,
            // which would keep desk running without a UI) go with it. Off
            // this thread: it waits for their turn.
            if !locked && matches!(event, tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed) {
                let app = window.app_handle().clone();
                std::thread::spawn(move || {
                    files_window::destroy(&app);
                    git_window::WINDOW.destroy(&app);
                });
            }
            if matches!(event, tauri::WindowEvent::Focused(false)) && !locked {
                dropdown::blurred(window.app_handle());
            }
            if matches!(event, tauri::WindowEvent::Resized(_)) {
                dropdown::resized(window.app_handle());
            }
            if matches!(event, tauri::WindowEvent::Moved(_)) {
                dropdown::moved(window.app_handle());
            }
            if !locked {
                return;
            }
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => api.prevent_close(),
                // Locked: keep the window up front, whatever tried to move it away
                // (except the unlock dialog itself).
                tauri::WindowEvent::Focused(false) | tauri::WindowEvent::Resized(_)
                    if window.state::<lock::Lock>().holds_focus() =>
                {
                    if let Some(w) = crate::main_window(window.app_handle()) {
                        let _ = w.unminimize();
                        let _ = w.set_focus();
                    }
                }
                _ => {}
            }
        })
        .build(context())
        .expect("error while building desk")
        .run(|handle, event| {
            if let RunEvent::ExitRequested { api, .. } = &event
                && handle.state::<lock::Lock>().is_locked()
            {
                api.prevent_exit();
            }
            if let RunEvent::Exit = event {
                // Sessions slowed while hot get full speed back (tmux keeps them).
                let app = handle.state::<App>();
                handle.state::<thermal::Guard>().shutdown(&app.sessions.pids());
                // Detach every tile; tmux sessions keep running, native ones end.
                app.sessions.shutdown();
                // Sleep goes back to normal (the lid watchdog also notices desk is gone).
                handle.state::<AppCoffee>().0.shutdown(None);
                // A GitHub login still waiting for its code would poll on for 15 minutes.
                github::login_cancel();
            }
        });
}

#[cfg(test)]
mod acl_tests {
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{INVOKE_KEY, get_ipc_response, mock_builder};
    use tauri::webview::InvokeRequest;
    use tauri::{WebviewUrl, WebviewWindowBuilder};

    fn call(label: &str, url: &str, cmd: &str) -> Result<String, String> {
        let app = mock_builder()
            .manage(super::lock::Lock::default())
            .invoke_handler(tauri::generate_handler![super::is_locked])
            .build(super::context())
            .unwrap();
        let url: url::Url = url.parse().unwrap();
        let w = WebviewWindowBuilder::new(&app, label, WebviewUrl::External(url.clone()))
            .build()
            .unwrap();
        invoke(&w, url, cmd)
    }

    /// The side panel: a second webview inside the main window.
    fn call_panel(url: &str, cmd: &str) -> Result<String, String> {
        call_child("main", url, cmd)
    }

    /// The preview webview as a child of the window `host` (main, or files).
    fn call_child(host: &str, url: &str, cmd: &str) -> Result<String, String> {
        let app = mock_builder()
            .manage(super::lock::Lock::default())
            .invoke_handler(tauri::generate_handler![super::is_locked])
            .build(super::context())
            .unwrap();
        let main: url::Url = "tauri://localhost".parse().unwrap();
        let w = WebviewWindowBuilder::new(&app, host, WebviewUrl::External(main))
            .build()
            .unwrap();
        let url: url::Url = url.parse().unwrap();
        let panel = w
            .as_ref()
            .window()
            .add_child(
                tauri::webview::WebviewBuilder::new(
                    crate::preview::LABEL,
                    WebviewUrl::External(url.clone()),
                ),
                tauri::LogicalPosition::new(0.0, 0.0),
                tauri::LogicalSize::new(100.0, 100.0),
            )
            .unwrap();
        invoke(&Panel(panel), url, cmd)
    }

    struct Panel(tauri::Webview<tauri::test::MockRuntime>);
    impl AsRef<tauri::Webview<tauri::test::MockRuntime>> for Panel {
        fn as_ref(&self) -> &tauri::Webview<tauri::test::MockRuntime> {
            &self.0
        }
    }

    fn invoke<W: AsRef<tauri::Webview<tauri::test::MockRuntime>>>(
        w: &W,
        url: url::Url,
        cmd: &str,
    ) -> Result<String, String> {
        get_ipc_response(
            w,
            InvokeRequest {
                cmd: cmd.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url,
                body: InvokeBody::default(),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            },
        )
        .map(|b| format!("{:?}", b.deserialize::<serde_json::Value>().ok()))
        .map_err(|e| e.to_string())
    }

    /// The preview window loads untrusted pages: none of desk's commands
    /// (pty_write would type into a terminal) may be reachable from it.
    /// The app's own origin: tauri://localhost, http://tauri.localhost on Windows.
    const LOCAL: &str = if cfg!(windows) {
        "http://tauri.localhost"
    } else {
        "tauri://localhost"
    };

    /// Pages that are not desk's: a previewed file, a web page.
    const UNTRUSTED: [&str; 2] = ["deskpreview://localhost/t/mock.html", "https://example.com/"];

    #[test]
    fn only_the_main_window_can_call_desk_commands() {
        assert!(call("main", LOCAL, "is_locked").is_ok());
        // Granted by webview, not window: the panel shares the main window.
        assert!(call_panel(LOCAL, "is_locked").is_err());
        for url in UNTRUSTED {
            let denied = call("preview", url, "is_locked");
            assert!(denied.is_err(), "{url}: {denied:?}");
            let denied = call_panel(url, "is_locked");
            assert!(denied.is_err(), "panel {url}: {denied:?}");
        }
    }

    /// The usage chart asks which models filled a stretch of time; a command
    /// missing from build.rs and capabilities is refused and the panel waits forever.
    /// The mock above registers only is_locked, so any other command reads as
    /// "not found" before the ACL looks at it; this one registers the command.
    #[test]
    fn the_main_window_can_ask_for_models() {
        let app = mock_builder().invoke_handler(tauri::generate_handler![super::usage_models]).build(super::context()).unwrap();
        let url: url::Url = LOCAL.parse().unwrap();
        let w = WebviewWindowBuilder::new(&app, "main", WebviewUrl::External(url.clone())).build().unwrap();
        // Past the ACL it fails on the missing state or arguments, never "not allowed".
        let r = invoke(&w, url, "usage_models");
        assert!(!r.as_ref().is_err_and(|e| e.contains("not allowed")), "{r:?}");
    }

    /// dropdown_apply registers a global shortcut (a key taken from every
    /// app) and dropdown_leave moves the window: the ACL lets only desk's own
    /// page ask for them.
    #[test]
    fn only_the_main_window_can_set_the_dropdown_shortcut() {
        let denied = |r: Result<String, String>| r.is_err_and(|e| e.contains("not allowed"));
        for cmd in ["dropdown_apply", "dropdown_leave"] {
            // Past the ACL (this mock app has no handler for it, so "not found").
            let main = call("main", LOCAL, cmd);
            assert!(main.as_ref().is_err_and(|e| e.contains("not found")), "{cmd}: {main:?}");
            assert!(denied(call_panel(LOCAL, cmd)), "{cmd}");
            for url in UNTRUSTED {
                assert!(denied(call("preview", url, cmd)), "{cmd} {url}");
                assert!(denied(call_panel(url, cmd)), "{cmd} panel {url}");
            }
        }
    }

    /// Every command `run` registers passes the ACL from desk's own page. One
    /// missing from build.rs and capabilities/default.json is refused, and
    /// the page waits for it forever (the usage popover stayed "loading…").
    #[test]
    fn the_main_window_can_call_every_registered_command() {
        let src = include_str!("lib.rs");
        let start = src.find("generate_handler![").unwrap() + "generate_handler![".len();
        let list = &src[start..start + src[start..].find(']').unwrap()];
        let cmds: Vec<&str> = list
            .split(',')
            .map(str::trim)
            .filter(|c| !c.is_empty())
            .map(|c| c.rsplit("::").next().unwrap())
            .collect();
        assert!(cmds.contains(&"bootstrap") && cmds.contains(&"quit_desk"), "{cmds:?}");
        for cmd in cmds {
            // Past the ACL: this mock app has only is_locked, the rest are
            // "Command x not found". The ACL refuses with "x not allowed".
            let main = call("main", LOCAL, cmd);
            assert!(!main.as_ref().is_err_and(|e| e.contains("not allowed")), "{cmd}: {main:?}");
        }
    }

    /// How the ACL resolves the files webview, not just what the JSON lists:
    /// the panel's commands pass, desk's do not, and the preview that is a
    /// child of the files window (or an untrusted page there) gets nothing.
    #[test]
    fn the_files_webview_and_its_preview_resolve_as_granted() {
        let denied = |r: &Result<String, String>| r.as_ref().is_err_and(|e| e.contains("not allowed"));
        for cmd in ["pty_write", "quit_desk", "save_layout", "is_locked"] {
            let r = call("files", LOCAL, cmd);
            assert!(denied(&r), "files {cmd}: {r:?}");
        }
        // Past the ACL: this mock app has no handler for it, so "not found".
        let r = call("files", LOCAL, "read_text");
        assert!(!denied(&r), "files read_text: {r:?}");
        // The page listens and emits: core:event:default is enough.
        for cmd in ["plugin:event|listen", "plugin:event|emit_to"] {
            let r = call("files", LOCAL, cmd);
            assert!(!denied(&r), "files {cmd}: {r:?}");
        }
        for url in [LOCAL, UNTRUSTED[0], UNTRUSTED[1]] {
            for cmd in ["is_locked", "plugin:event|emit", "plugin:event|emit_to", "plugin:event|listen"] {
                let r = call_child("files", url, cmd);
                assert!(denied(&r), "preview under files {url} {cmd}: {r:?}");
            }
        }
    }

    /// The commands a capability allows (`allow-x-y` as `x-y`), after checking
    /// it is for `webview` alone and allows only commands `run` registers.
    fn granted(caps: &str, webview: &str) -> Vec<String> {
        let src = include_str!("lib.rs");
        let start = src.find("generate_handler![").unwrap() + "generate_handler![".len();
        let list = &src[start..start + src[start..].find(']').unwrap()];
        let cmds: Vec<String> = list
            .split(',')
            .map(str::trim)
            .filter(|c| !c.is_empty())
            .map(|c| c.rsplit("::").next().unwrap().replace('_', "-"))
            .collect();
        let caps: serde_json::Value = serde_json::from_str(caps).unwrap();
        assert_eq!(caps["webviews"], serde_json::json!([webview]));
        let allowed: Vec<String> = caps["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|p| p.as_str())
            .filter_map(|p| p.strip_prefix("allow-"))
            .map(String::from)
            .collect();
        for p in &allowed {
            assert!(cmds.contains(p), "allow-{p} is not a registered command");
        }
        allowed
    }

    /// The files window shows the panel only: its capability lists registered
    /// commands and none that type into a terminal, quit, or change the layout
    /// or sessions.
    #[test]
    fn the_files_window_gets_only_panel_commands() {
        let allowed = granted(include_str!("../capabilities/files.json"), "files");
        for must in ["files-window-hide", "preview-file", "read-text"] {
            assert!(allowed.iter().any(|a| a == must), "missing allow-{must}");
        }
        for never in ["pty-write", "quit-desk", "save-layout", "open-session", "kill-session"] {
            assert!(!allowed.iter().any(|a| a == never), "allow-{never} must not be granted");
        }
    }

    /// The git window shows one repository's branches and commits: its
    /// capability holds the git commands and nothing that types into a
    /// terminal, quits, changes the layout or sessions, or hands out the push
    /// command line (that one stays the main window's).
    #[test]
    fn the_git_window_gets_only_git_commands() {
        let allowed = granted(include_str!("../capabilities/git.json"), "git");
        for must in [
            "git-refs",
            "git-log",
            "git-checkout",
            "git-merge",
            "git-create-branch",
            "git-push",
            "git-push-preview",
            "git-fetch",
            "git-window-hide",
            "bootstrap",
        ] {
            assert!(allowed.iter().any(|a| a == must), "missing allow-{must}");
        }
        for never in ["pty-write", "quit-desk", "save-layout", "open-session", "kill-session", "git-push-command"] {
            assert!(!allowed.iter().any(|a| a == never), "allow-{never} must not be granted");
        }
    }

    /// How the ACL resolves the git webview, not just what the JSON lists.
    #[test]
    fn the_git_webview_resolves_as_granted() {
        let denied = |r: &Result<String, String>| r.as_ref().is_err_and(|e| e.contains("not allowed"));
        for cmd in ["pty_write", "quit_desk", "save_layout", "is_locked", "git_push_command", "read_text"] {
            let r = call("git", LOCAL, cmd);
            assert!(denied(&r), "git {cmd}: {r:?}");
        }
        // Past the ACL: this mock app has no handler for them, so "not found".
        for cmd in ["git_refs", "git_log", "git_push", "git_window_hide"] {
            let r = call("git", LOCAL, cmd);
            assert!(!denied(&r), "git {cmd}: {r:?}");
        }
        // The page listens and emits: core:event:default is enough.
        for cmd in ["plugin:event|listen", "plugin:event|emit_to"] {
            let r = call("git", LOCAL, cmd);
            assert!(!denied(&r), "git {cmd}: {r:?}");
        }
    }
}

#[cfg(test)]
mod main_window_tests {
    use tauri::test::mock_builder;
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

    /// A link opened in the side panel puts a second webview in the window;
    /// ⌘` then did nothing until desk restarted.
    #[test]
    fn the_window_is_found_with_a_preview_open() {
        let app = mock_builder().build(super::context()).unwrap();
        let main = WebviewWindowBuilder::new(&app, "main", WebviewUrl::default())
            .build()
            .unwrap();
        main.as_ref()
            .window()
            .add_child(
                tauri::webview::WebviewBuilder::new(crate::preview::LABEL, WebviewUrl::default()),
                tauri::LogicalPosition::new(0.0, 0.0),
                tauri::LogicalSize::new(100.0, 100.0),
            )
            .unwrap();
        assert!(app.get_webview_window("main").is_none(), "the trap main_window avoids");
        assert_eq!(super::main_window(&app).map(|w| w.label().to_string()), Some("main".into()));
    }
}

#[cfg(test)]
mod project_size_tests {
    /// A big folder takes minutes to count: the command must be a future whose
    /// count runs on the blocking pool, not on a runtime worker it would hold.
    #[test]
    fn project_size_counts_on_the_blocking_pool() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir(tmp.path().join("wt")).unwrap();
        std::fs::write(tmp.path().join("one"), "123").unwrap();
        std::fs::write(tmp.path().join("wt/two"), "12345").unwrap();
        let path = tmp.path().to_string_lossy().into_owned();
        let skip = vec![tmp.path().join("wt").to_string_lossy().into_owned()];
        assert_eq!(tauri::async_runtime::block_on(super::project_size(path, skip)), Some(3));
    }
}
