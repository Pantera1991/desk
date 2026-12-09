//! Claude Code hooks injected with `claude --settings <file>` (merged with the
//! user's own hooks, see docs/hooks.md). Each hook runs `desk-hook.sh` (on
//! Windows `desk.exe --desk-hook`, see `record`), which writes the event
//! payload to `state/<DESK_SLUG>.json`; desk watches that dir.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const SCRIPT: &str = r#"#!/bin/sh
# Written by desk. Records the Claude Code session state for the desk app.
# Does nothing for sessions not started by desk.
[ -n "$DESK_SLUG" ] && [ -n "$DESK_STATE_DIR" ] || { cat >/dev/null; exit 0; }
payload=$(cat)
[ -n "$payload" ] || payload=null
mkdir -p "$DESK_STATE_DIR" || exit 0
tmp="$DESK_STATE_DIR/.$DESK_SLUG.$$"
printf '{"event":"%s","ts":%s,"payload":%s}\n' "$1" "$(date +%s)" "$payload" > "$tmp" &&
  mv -f "$tmp" "$DESK_STATE_DIR/$DESK_SLUG.json"
exit 0
"#;

/// Events desk listens to.
pub const EVENTS: &[&str] = &[
    "SessionStart",
    "UserPromptSubmit",
    "PostToolUse",
    "PermissionRequest",
    "Notification",
    "Stop",
    "SessionEnd",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Working,
    Waiting,
    Idle,
    /// Claude exited; the pane is back at the shell.
    Exited,
}

pub fn state_for(event: &str, notification_type: Option<&str>) -> Option<State> {
    Some(match event {
        "UserPromptSubmit" | "PostToolUse" => State::Working,
        "PermissionRequest" => State::Waiting,
        "Notification" if notification_type == Some("idle_prompt") => State::Idle,
        "Notification" => State::Waiting,
        "SessionStart" | "Stop" => State::Idle,
        "SessionEnd" => State::Exited,
        _ => return None,
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionState {
    pub slug: String,
    pub state: State,
    pub event: String,
    /// Unix seconds.
    pub ts: u64,
    pub message: Option<String>,
    /// One line on what the state is about: the tool and its input, or what Claude said last.
    pub detail: Option<String>,
    /// How much Claude left running when its turn ended (`Stop`): shells, agents.
    /// Claude goes on by itself when they end.
    pub background: usize,
    /// The first of them, named: "shell · gh run watch", and how many more.
    pub running: Option<String>,
    /// Each of them by a name of its own, so the page can tell a task the next turn's end
    /// still lists from one started since.
    pub tasks: Vec<String>,
    /// The Claude Code conversation in the tile (⌘S shows it as open).
    pub session_id: Option<String>,
    /// What was typed (`UserPromptSubmit` only), for a name suggestion (tile_name.rs).
    pub prompt: Option<String>,
    /// The conversation's transcript, where Claude Code writes its title.
    pub transcript: Option<String>,
}

/// How much of a prompt goes to the page: enough to name the job.
const PROMPT_CHARS: usize = 4000;

#[derive(Deserialize)]
struct Record {
    event: String,
    #[serde(default)]
    ts: u64,
    #[serde(default)]
    payload: serde_json::Value,
}

pub fn parse_state(slug: &str, text: &str) -> Option<SessionState> {
    let r: Record = serde_json::from_str(text.trim()).ok()?;
    let field = |k: &str| {
        r.payload
            .get(k)
            .and_then(|v| v.as_str())
            .map(str::to_string)
    };
    let event = field("hook_event_name").unwrap_or(r.event);
    let state = state_for(&event, field("notification_type").as_deref())?;
    Some(SessionState {
        slug: slug.to_string(),
        state,
        ts: r.ts,
        message: field("message"),
        detail: detail(&event, &r.payload),
        background: if event == "Stop" { background_tasks(&r.payload).len() } else { 0 },
        running: if event == "Stop" { running(&background_tasks(&r.payload)) } else { None },
        tasks: if event == "Stop" { background_tasks(&r.payload).into_iter().map(task_name).collect() } else { Vec::new() },
        session_id: field("session_id"),
        prompt: (event == "UserPromptSubmit")
            .then(|| field("prompt"))
            .flatten()
            .map(|p| p.chars().take(PROMPT_CHARS).collect()),
        transcript: field("transcript_path"),
        event,
    })
}

/// How much of a line the tile's header may get.
const DETAIL_CHARS: usize = 200;

/// The fields of a tool's input that say what it is run on, the most telling first.
const TOOL_ARGS: &[&str] = &["command", "file_path", "pattern", "url", "query", "description", "prompt"];

/// The kinds of background task that are the session's own work: each ends by itself and wakes
/// Claude with its result. Anything else in the list only stands by (a watch an MCP server
/// keeps on a page, a kind desk does not know) and may stay there for the session's whole life.
const WORK: &[&str] = &["shell", "subagent", "workflow", "teammate", "cloud session", "MCP task"];

/// A monitor is work when Claude set it on a command, and not when a server keeps it.
fn works(task: &serde_json::Value) -> bool {
    match task.get("type").and_then(|v| v.as_str()) {
        Some("monitor") => task.get("command").is_some_and(|c| c.is_string()) && task.get("server").is_none(),
        Some(kind) => WORK.contains(&kind),
        None => false,
    }
}

/// What the turn leaves working, of all it leaves in `background_tasks`.
fn background_tasks(payload: &serde_json::Value) -> Vec<&serde_json::Value> {
    let all = payload.get("background_tasks").and_then(|v| v.as_array());
    all.map_or_else(Vec::new, |tasks| tasks.iter().filter(|t| works(t)).collect())
}

/// What tells one task from another over the turns it runs: its id, else what it is.
fn task_name(task: &serde_json::Value) -> String {
    let text = |k: &str| task.get(k).and_then(|v| v.as_str()).filter(|v| !v.is_empty());
    match text("id") {
        Some(id) => id.to_string(),
        None => [text("type"), text("command").or_else(|| text("description"))].into_iter().flatten().collect::<Vec<_>>().join(" "),
    }
}

/// What is left running, by its first task: "shell · gh run watch", and how many more.
fn running(tasks: &[&serde_json::Value]) -> Option<String> {
    let first = tasks.first()?;
    let text = |k: &str| first.get(k).and_then(|v| v.as_str()).and_then(one_line);
    let about = text("command").or_else(|| text("description")).or_else(|| text("name"));
    let named = match (text("type"), about) {
        (Some(kind), Some(about)) => format!("{kind} · {about}"),
        (Some(one), None) | (None, Some(one)) => one,
        (None, None) => return None,
    };
    let named: String = named.chars().take(DETAIL_CHARS).collect();
    Some(if tasks.len() > 1 { format!("{named} +{}", tasks.len() - 1) } else { named })
}

fn detail(event: &str, payload: &serde_json::Value) -> Option<String> {
    let text = match event {
        "PostToolUse" | "PermissionRequest" => {
            let tool = payload.get("tool_name")?.as_str()?;
            let input = payload.get("tool_input");
            let arg = TOOL_ARGS.iter().find_map(|k| {
                let v = input?.get(k)?.as_str()?;
                // A file by its name: the folder is the tile's own.
                let v = if *k == "file_path" { v.rsplit(['/', '\\']).next().unwrap_or(v) } else { v };
                one_line(v)
            });
            match arg {
                Some(arg) => format!("{tool} · {arg}"),
                None => tool.to_string(),
            }
        }
        "Stop" => payload.get("last_assistant_message")?.as_str()?.to_string(),
        _ => return None,
    };
    one_line(&text)
}

/// The first line with text, without Markdown's heading and emphasis marks around it.
fn one_line(text: &str) -> Option<String> {
    let line = text
        .lines()
        .map(|l| l.trim().trim_start_matches('#').trim_matches(|c: char| c == '*' || c == '_' || c.is_whitespace()))
        .find(|l| !l.is_empty())?;
    Some(line.chars().take(DETAIL_CHARS).collect())
}

pub fn read_state(path: &Path) -> Option<SessionState> {
    let slug = state_slug(path)?;
    parse_state(&slug, &std::fs::read_to_string(path).ok()?)
}

/// The Claude conversation session `slug` had last, while Claude still keeps
/// its transcript: what a session tmux lost (a restart) resumes.
pub fn last_conversation(state_dir: &Path, slug: &str) -> Option<String> {
    let text = std::fs::read_to_string(state_dir.join(format!("{slug}.json"))).ok()?;
    let r: Record = serde_json::from_str(text.trim()).ok()?;
    let id = r.payload.get("session_id")?.as_str()?;
    let transcript = r.payload.get("transcript_path")?.as_str()?;
    (crate::conversations::is_session_id(id) && Path::new(transcript).is_file()).then(|| id.to_string())
}

/// `state/<slug>.json` -> slug; temp files (leading dot) are ignored.
pub fn state_slug(path: &Path) -> Option<String> {
    if path.extension()? != "json" {
        return None;
    }
    let stem = path.file_stem()?.to_str()?;
    (!stem.starts_with('.')).then(|| stem.to_string())
}

pub struct HookFiles {
    pub settings: PathBuf,
    pub state_dir: PathBuf,
}

/// (Re)write the hook script and the settings file passed to `--settings`.
pub fn install(support_dir: &Path) -> std::io::Result<HookFiles> {
    let state_dir = support_dir.join("state");
    std::fs::create_dir_all(&state_dir)?;
    let settings = support_dir.join("claude-hooks.json");
    if cfg!(windows) {
        // No sh: hooks run desk.exe itself (exec form, no shell involved).
        let exe = std::env::current_exe()?;
        std::fs::write(&settings, settings_json_exe(&exe, git_bash()).to_string())?;
        return Ok(HookFiles {
            settings,
            state_dir,
        });
    }
    let script = support_dir.join("desk-hook.sh");
    let statusline = support_dir.join("desk-statusline.sh");
    for (path, text) in [
        (&script, SCRIPT),
        (&statusline, crate::usage::STATUSLINE_SCRIPT),
    ] {
        std::fs::write(path, text)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755))?;
        }
    }
    std::fs::write(&settings, settings_json(&script, &statusline).to_string())?;
    Ok(HookFiles {
        settings,
        state_dir,
    })
}

/// Hooks for session state, plus a status line wrapper that records the plan's
/// rate limits and then runs the user's own status line (see usage.rs).
pub fn settings_json(script: &Path, statusline: &Path) -> serde_json::Value {
    let quoted = crate::tmux::shell_quote(&script.display().to_string());
    let hooks: serde_json::Map<String, serde_json::Value> = EVENTS
        .iter()
        .map(|e| {
            let entry = serde_json::json!([{
                "hooks": [{ "type": "command", "command": format!("{quoted} {e}"), "timeout": 5 }]
            }]);
            (e.to_string(), entry)
        })
        .collect();
    serde_json::json!({
        "hooks": hooks,
        "statusLine": {
            "type": "command",
            "command": crate::tmux::shell_quote(&statusline.display().to_string()),
            "refreshInterval": 10
        }
    })
}

/// Hooks and status line that run desk's own executable (Windows). Hooks use
/// the exec form (`command` + `args`), so no shell parses the path. The status
/// line has no exec form: Claude Code runs it with Git Bash when installed,
/// else PowerShell, so the command is written for the one it will use.
pub fn settings_json_exe(exe: &Path, git_bash: bool) -> serde_json::Value {
    let exe_s = exe.display().to_string();
    let hooks: serde_json::Map<String, serde_json::Value> = EVENTS
        .iter()
        .map(|e| {
            let entry = serde_json::json!([{
                "hooks": [{ "type": "command", "command": exe_s, "args": ["--desk-hook", e], "timeout": 5 }]
            }]);
            (e.to_string(), entry)
        })
        .collect();
    let slashed = exe_s.replace('\\', "/");
    let statusline = if git_bash {
        format!("{} --desk-statusline", crate::tmux::shell_quote(&slashed))
    } else {
        format!("& {} --desk-statusline", crate::agents::ps_quote(&slashed))
    };
    serde_json::json!({
        "hooks": hooks,
        "statusLine": { "type": "command", "command": statusline, "refreshInterval": 10 }
    })
}

/// Whether Claude Code will find Git Bash (it then runs status lines with it).
pub fn git_bash() -> bool {
    crate::usage::git_bash_exe().is_some()
}

/// `desk --desk-hook <event>`: what desk-hook.sh does, for Windows. Reads the
/// hook payload from stdin; does nothing for sessions not started by desk.
pub fn run_hook(event: &str) {
    use std::io::Read;
    let mut payload = String::new();
    let _ = std::io::stdin().read_to_string(&mut payload);
    if let (Ok(slug), Ok(dir)) = (std::env::var("DESK_SLUG"), std::env::var("DESK_STATE_DIR"))
        && !slug.is_empty()
    {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_secs());
        let _ = record(Path::new(&dir), &slug, event, &payload, now);
    }
}

/// Write `{"event","ts","payload"}` to `<dir>/<slug>.json` atomically.
pub fn record(dir: &Path, slug: &str, event: &str, payload: &str, ts: u64) -> std::io::Result<()> {
    let payload: serde_json::Value =
        serde_json::from_str(payload.trim()).unwrap_or(serde_json::Value::Null);
    let text = serde_json::json!({ "event": event, "ts": ts, "payload": payload }).to_string();
    std::fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(".{slug}.{}", std::process::id()));
    std::fs::write(&tmp, text + "\n")?;
    std::fs::rename(&tmp, dir.join(format!("{slug}.json")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_prompt_and_the_transcript_come_with_a_typed_prompt() {
        let typed = r#"{"event":"UserPromptSubmit","ts":1,"payload":{"session_id":"s","transcript_path":"/t/s.jsonl","prompt":"dodaj zegar"}}"#;
        let s = parse_state("p-1", typed).unwrap();
        assert_eq!(s.prompt.as_deref(), Some("dodaj zegar"));
        assert_eq!(s.transcript.as_deref(), Some("/t/s.jsonl"));
        // Other events carry no prompt, even when the payload has such a field.
        let tool = r#"{"event":"PostToolUse","ts":2,"payload":{"transcript_path":"/t/s.jsonl","prompt":"x"}}"#;
        let s = parse_state("p-1", tool).unwrap();
        assert_eq!((s.prompt, s.transcript.as_deref()), (None, Some("/t/s.jsonl")));
        let long = serde_json::json!({ "event": "UserPromptSubmit", "payload": { "prompt": "ż".repeat(9000) } }).to_string();
        assert_eq!(parse_state("p-1", &long).unwrap().prompt.unwrap().chars().count(), PROMPT_CHARS);
    }

    #[test]
    fn a_stop_counts_what_is_left_running() {
        let of = |text: &str| parse_state("p-1", text).unwrap().background;
        assert_eq!(of(r#"{"event":"Stop","ts":1,"payload":{"background_tasks":[{"type":"shell"},{"type":"subagent"}]}}"#), 2);
        assert_eq!(of(r#"{"event":"Stop","ts":1,"payload":{"background_tasks":[]}}"#), 0);
        assert_eq!(of(r#"{"event":"Stop","ts":1,"payload":{}}"#), 0);
        let state = |text: &str| parse_state("p-1", text).unwrap();
        let detail = |text: &str| state(text).running;
        let one = r#"{"event":"Stop","ts":1,"payload":{"last_assistant_message":"Deploy ruszył","background_tasks":[{"id":"t1","type":"shell","status":"running","description":"watch the run","command":"gh run watch 48308194905"}]}}"#;
        assert_eq!(detail(one).as_deref(), Some("shell · gh run watch 48308194905"));
        // The turn's last words stay what the state is about.
        assert_eq!(state(one).detail.as_deref(), Some("Deploy ruszył"));
        let two = r#"{"event":"Stop","ts":1,"payload":{"background_tasks":[{"type":"subagent","description":"Review the diff"},{"type":"shell","command":"sleep 9"}]}}"#;
        assert_eq!(detail(two).as_deref(), Some("subagent · Review the diff +1"));
        // A task that says only its kind is named by it.
        let names = |text: &str| parse_state("p-1", text).unwrap().tasks;
        assert_eq!(names(one), ["t1"]);
        assert_eq!(names(two), ["subagent Review the diff", "shell sleep 9"]);
        let bare = r#"{"event":"Stop","ts":1,"payload":{"last_assistant_message":"Deploy ruszył","background_tasks":[{"id":"t1","type":"workflow"}]}}"#;
        assert_eq!(detail(bare).as_deref(), Some("workflow"));
        // Only the end of a turn says what it leaves behind.
        assert_eq!(of(r#"{"event":"PostToolUse","ts":1,"payload":{"background_tasks":[{"type":"shell"}]}}"#), 0);
    }

    #[test]
    fn what_only_stands_by_is_not_left_running() {
        let stop = |tasks: &str| parse_state("p-1", &format!(r#"{{"event":"Stop","ts":1,"payload":{{"last_assistant_message":"Gotowe","background_tasks":{tasks}}}}}"#)).unwrap();
        // The watch Claude Code arms on a published artifact, as it comes; a watch a server keeps,
        // a kind desk does not know, a task of no kind.
        let idle = stop(r#"[{"id":"s9","type":"monitor","status":"running","description":"live updates for artifact https://claude.ai/artifact/x (auto-armed on publish)"},{"type":"monitor","server":"artifacts","tool":"watch"},{"type":"page watch"},{"id":"a"}]"#);
        assert_eq!((idle.background, idle.running, idle.detail.as_deref()), (0, None, Some("Gotowe")));
        // A monitor Claude set on a command is waited for.
        let set = stop(r#"[{"type":"monitor","command":"gh run watch 1"}]"#);
        assert_eq!((set.background, set.running.as_deref()), (1, Some("monitor · gh run watch 1")));
        // What stands by is neither counted nor named beside what works.
        let both = stop(r#"[{"type":"monitor","server":"artifacts"},{"type":"shell","command":"sleep 9"}]"#);
        assert_eq!((both.background, both.running.as_deref()), (1, Some("shell · sleep 9")));
    }

    #[test]
    fn the_detail_names_the_tool_the_question_and_the_answer() {
        let of = |text: &str| parse_state("p-1", text).unwrap().detail;
        let tool = r#"{"event":"PostToolUse","ts":1,"payload":{"tool_name":"Bash","tool_input":{"command":"pnpm test\n  --run","description":"Run tests"}}}"#;
        assert_eq!(of(tool).as_deref(), Some("Bash · pnpm test"));
        let file = r#"{"event":"PostToolUse","ts":1,"payload":{"tool_name":"Edit","tool_input":{"file_path":"/Users/a/desk/src/app.ts","old_string":"x"}}}"#;
        assert_eq!(of(file).as_deref(), Some("Edit · app.ts"));
        let ask = r#"{"event":"PermissionRequest","ts":1,"payload":{"tool_name":"Bash","tool_input":{"command":"rm -rf dist"}}}"#;
        assert_eq!(of(ask).as_deref(), Some("Bash · rm -rf dist"));
        // A tool whose input says nothing in a line is still named.
        let bare = r#"{"event":"PostToolUse","ts":1,"payload":{"tool_name":"TodoWrite","tool_input":{"todos":[]}}}"#;
        assert_eq!(of(bare).as_deref(), Some("TodoWrite"));
        let stop = r#"{"event":"Stop","ts":1,"payload":{"last_assistant_message":"\n## **Gotowe**\n\n14 testów przechodzi."}}"#;
        assert_eq!(of(stop).as_deref(), Some("Gotowe"));
        // Nothing to say: no tool, an empty answer, an event about neither.
        assert_eq!(of(r#"{"event":"PostToolUse","ts":1,"payload":{}}"#), None);
        assert_eq!(of(r#"{"event":"Stop","ts":1,"payload":{"last_assistant_message":" \n"}}"#), None);
        assert_eq!(of(r#"{"event":"UserPromptSubmit","ts":1,"payload":{"tool_name":"Bash"}}"#), None);
        let long = serde_json::json!({ "event": "Stop", "payload": { "last_assistant_message": "ż".repeat(900) } }).to_string();
        assert_eq!(of(&long).unwrap().chars().count(), DETAIL_CHARS);
    }

    #[test]
    fn records_events_like_the_shell_hook() {
        let tmp = tempfile::tempdir().unwrap();
        record(
            tmp.path(),
            "p-1",
            "Notification",
            r#"{"notification_type":"permission_prompt"}"#,
            7,
        )
        .unwrap();
        let text = std::fs::read_to_string(tmp.path().join("p-1.json")).unwrap();
        let s = parse_state("p-1", &text).unwrap();
        assert_eq!(s.state, State::Waiting);
        record(tmp.path(), "p-1", "Stop", "", 8).unwrap();
        let text = std::fs::read_to_string(tmp.path().join("p-1.json")).unwrap();
        assert_eq!(parse_state("p-1", &text).unwrap().state, State::Idle);
    }

    #[test]
    fn last_conversation_is_the_one_whose_transcript_is_still_there() {
        let tmp = tempfile::tempdir().unwrap();
        let id = "22c3c322-7423-45f8-bd65-47dbbdf8bca7";
        let transcript = tmp.path().join(format!("{id}.jsonl"));
        let payload = serde_json::json!({ "session_id": id, "transcript_path": transcript, "reason": "other" });
        record(tmp.path(), "crm-claude15-f26f62e8", "SessionEnd", &payload.to_string(), 1).unwrap();
        // Nothing to resume while Claude has no transcript of it.
        assert_eq!(last_conversation(tmp.path(), "crm-claude15-f26f62e8"), None);
        std::fs::write(&transcript, "{}\n").unwrap();
        assert_eq!(last_conversation(tmp.path(), "crm-claude15-f26f62e8").as_deref(), Some(id));
        // No state for the session, or an id that is not one.
        assert_eq!(last_conversation(tmp.path(), "crm-claude16-f26f6801"), None);
        let payload = serde_json::json!({ "session_id": "--help", "transcript_path": transcript });
        record(tmp.path(), "x", "SessionEnd", &payload.to_string(), 1).unwrap();
        assert_eq!(last_conversation(tmp.path(), "x"), None);
    }

    #[test]
    fn windows_settings_run_desk_exe() {
        let exe = Path::new(r"C:\Users\Jan Kowalski\AppData\Local\desk\desk.exe");
        let v = settings_json_exe(exe, true);
        let stop = &v["hooks"]["Stop"][0]["hooks"][0];
        assert_eq!(stop["command"], exe.display().to_string());
        assert_eq!(stop["args"], serde_json::json!(["--desk-hook", "Stop"]));
        assert_eq!(
            v["statusLine"]["command"],
            "'C:/Users/Jan Kowalski/AppData/Local/desk/desk.exe' --desk-statusline"
        );
        let v = settings_json_exe(exe, false);
        assert_eq!(
            v["statusLine"]["command"],
            "& 'C:/Users/Jan Kowalski/AppData/Local/desk/desk.exe' --desk-statusline"
        );
    }

    #[test]
    fn maps_events_to_states() {
        assert_eq!(state_for("UserPromptSubmit", None), Some(State::Working));
        assert_eq!(state_for("PostToolUse", None), Some(State::Working));
        assert_eq!(state_for("Stop", None), Some(State::Idle));
        assert_eq!(state_for("SessionStart", None), Some(State::Idle));
        assert_eq!(state_for("SessionEnd", None), Some(State::Exited));
        assert_eq!(state_for("PermissionRequest", None), Some(State::Waiting));
        assert_eq!(
            state_for("Notification", Some("permission_prompt")),
            Some(State::Waiting)
        );
        assert_eq!(state_for("Notification", None), Some(State::Waiting));
        assert_eq!(
            state_for("Notification", Some("idle_prompt")),
            Some(State::Idle)
        );
        assert_eq!(state_for("PreCompact", None), None);
    }

    #[test]
    fn parses_record_written_by_script() {
        let text = r#"{"event":"Notification","ts":1761390000,"payload":{"session_id":"s","cwd":"/p","hook_event_name":"Notification","notification_type":"permission_prompt","message":"Claude needs your permission to use Bash"}}"#;
        let s = parse_state("mm-crm-1a2b", text).unwrap();
        assert_eq!(s.state, State::Waiting);
        assert_eq!(s.ts, 1761390000);
        assert_eq!(
            s.message.as_deref(),
            Some("Claude needs your permission to use Bash")
        );
    }

    #[test]
    fn falls_back_to_event_argument_and_rejects_garbage() {
        let s = parse_state("x", r#"{"event":"Stop","ts":1,"payload":null}"#).unwrap();
        assert_eq!(s.state, State::Idle);
        assert!(parse_state("x", "").is_none());
        assert!(parse_state("x", r#"{"event":"Unknown","payload":{}}"#).is_none());
    }

    #[test]
    fn state_file_names() {
        assert_eq!(
            state_slug(Path::new("/s/mm-crm-1a2b.json")).as_deref(),
            Some("mm-crm-1a2b")
        );
        assert_eq!(state_slug(Path::new("/s/.mm-crm-1a2b.123")), None);
        assert_eq!(state_slug(Path::new("/s/.x.json")), None);
    }

    #[test]
    fn settings_quote_script_path_with_spaces() {
        let v = settings_json(
            Path::new("/Users/k/Library/Application Support/desk/desk-hook.sh"),
            Path::new("/s/desk-statusline.sh"),
        );
        assert_eq!(v["statusLine"]["command"], "'/s/desk-statusline.sh'");
        let cmd = v["hooks"]["Stop"][0]["hooks"][0]["command"]
            .as_str()
            .unwrap();
        assert_eq!(
            cmd,
            "'/Users/k/Library/Application Support/desk/desk-hook.sh' Stop"
        );
        assert_eq!(v["hooks"].as_object().unwrap().len(), EVENTS.len());
    }

    /// The shell hook (macOS, Linux); Windows runs `desk --desk-hook`.
    #[cfg(unix)]
    #[test]
    fn script_writes_state_file_end_to_end() {
        let tmp = tempfile::tempdir().unwrap();
        let files = install(tmp.path()).unwrap();
        let script = tmp.path().join("desk-hook.sh");
        let run = |env: bool, payload: &str| {
            use std::io::Write;
            let mut c = std::process::Command::new(&script);
            c.arg("UserPromptSubmit")
                .stdin(std::process::Stdio::piped());
            c.env_remove("DESK_SLUG").env_remove("DESK_STATE_DIR");
            if env {
                c.env("DESK_SLUG", "proj-0001")
                    .env("DESK_STATE_DIR", &files.state_dir);
            }
            let mut child = c.spawn().unwrap();
            child
                .stdin
                .take()
                .unwrap()
                .write_all(payload.as_bytes())
                .unwrap();
            assert!(child.wait().unwrap().success());
        };
        let out = files.state_dir.join("proj-0001.json");
        run(false, r#"{"hook_event_name":"UserPromptSubmit"}"#);
        assert!(!out.exists(), "no state outside desk sessions");
        run(true, r#"{"hook_event_name":"UserPromptSubmit","cwd":"/p"}"#);
        let s = read_state(&out).unwrap();
        assert_eq!(s.state, State::Working);
        assert_eq!(s.slug, "proj-0001");
    }
}
