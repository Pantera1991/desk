# Claude Code hooks used by desk

Verified 2026-10-25 against Claude Code 2.1.310 (`claude --settings <file> -p ... --debug=hooks`).

- `claude --settings <file-or-json>` loads *additional* settings. Hooks from that file
  are merged with the user's own hooks (user `~/.claude/settings.json` and plugin hooks
  still ran in the same session), so desk never edits the global config.
- Observed events in a `-p` run: `SessionStart`, `UserPromptSubmit`, `Stop`, `SessionEnd`.
  Each receives JSON on stdin with at least `session_id`, `transcript_path`, `cwd`
  (plus `hook_event_name`).
- `Notification` and `PermissionRequest` only fire interactively. `Notification`
  carries `notification_type` (`permission_prompt`, `idle_prompt`, `elicitation_dialog`, ...).

## State mapping

| Event | State |
|---|---|
| `SessionStart`, `Stop`, `SessionEnd` | idle |
| `UserPromptSubmit`, `PostToolUse` | working |
| `PermissionRequest`, `Notification` (except `idle_prompt`) | waiting |
| `Notification` with `idle_prompt` | unchanged (Claude already finished; still idle) |

`PostToolUse` is there so a tile leaves "waiting" once a permission prompt is answered.

## What the tile shows of a state

The state file holds the last event only, so the page keeps what must outlive one (`tile-state.ts`):

- **Since when.** A state counts from the event that began it; later events in the same state
  (every `PostToolUse` while working, the `idle_prompt` a minute after `Stop`) do not restart it.
  At desk's start the last event's time stands in.
- **Done.** `Stop` after working or waiting, in a tile nobody is looking at (not the active one,
  or desk is not in front), shows as "done" until the tile is looked at; then it is idle.
- **Background.** `Stop` lists what the turn leaves running in `background_tasks` (shells,
  subagents, monitors; each with `type`, `status`, `description`, and `command` for a shell).
  With any left the session is not finished: it shows as "background", named by its first
  task, until a `Stop` comes with none. No event tells that a background task ended; Claude is
  woken by it and the next events (a tool, or only the `Stop`) move the state on.
- **What it is about** (`detail`, one line): the tool and its input from `PostToolUse` and
  `PermissionRequest` (`tool_name`, and the first of `command`, `file_path`, `pattern`, `url`,
  `query`, `description`, `prompt` in `tool_input`), the first line of `last_assistant_message`
  from `Stop`, else the notification's `message` while waiting.

## Name suggestions

`UserPromptSubmit` carries the typed text as `prompt`, and every event the conversation's
`transcript_path`. desk passes both to the page with the session state: after a prompt it
suggests a name for the tile (`tile_name.rs`). Claude Code writes the conversation's title to
the transcript itself, as `{"type":"ai-title","aiTitle":...}` lines (`custom-title` after
`/rename`), a few seconds after the first prompt; the title does not change later, so a change
of topic is spotted by the LLM set in Options.
