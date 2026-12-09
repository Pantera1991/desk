import { describe, expect, it } from "vitest";
import type { HookState, SessionState } from "./api";
import { advance, elapsed, pressing, see, timeHtml, type Shown } from "./tile-state";

function ev(state: HookState, event: string, ts: number, more: Partial<SessionState> = {}): SessionState {
  return { slug: "p-1", state, event, ts, message: null, sessionId: null, detail: null, background: 0, running: null, prompt: null, transcript: null, ...more };
}

/** The states a run of events leaves, nobody looking. */
function run(events: SessionState[], seen = false): Shown {
  let shown: Shown | undefined;
  for (const e of events) shown = advance(shown, e, seen);
  return shown!;
}

describe("advance", () => {
  it("counts a state from its first event, not from every tool", () => {
    const shown = run([
      ev("working", "UserPromptSubmit", 100),
      ev("working", "PostToolUse", 130, { detail: "Bash · pnpm test" }),
      ev("working", "PostToolUse", 190, { detail: "Edit · app.ts" }),
    ]);
    expect(shown).toEqual({ state: "working", hook: "working", since: 100, detail: "Edit · app.ts", background: 0, running: null });
  });

  it("keeps the tool at work when a prompt is typed meanwhile", () => {
    const shown = run([
      ev("working", "UserPromptSubmit", 100),
      ev("working", "PostToolUse", 130, { detail: "Bash · pnpm test" }),
      ev("working", "UserPromptSubmit", 140),
    ]);
    expect(shown.detail).toBe("Bash · pnpm test");
  });

  it("says what is asked while waiting: the tool, else the message", () => {
    const start = ev("working", "UserPromptSubmit", 100);
    expect(run([start, ev("waiting", "PermissionRequest", 150, { detail: "Bash · rm -rf dist" })])).toEqual({
      state: "waiting",
      hook: "waiting",
      since: 150,
      detail: "Bash · rm -rf dist",
      background: 0,
      running: null,
    });
    expect(run([start, ev("waiting", "Notification", 150, { message: "Claude needs your permission" })]).detail).toBe(
      "Claude needs your permission",
    );
    // The notification that follows a permission request keeps its tool.
    const both = run([
      start,
      ev("waiting", "PermissionRequest", 150, { detail: "Bash · rm -rf dist" }),
      ev("waiting", "Notification", 151, { detail: null }),
    ]);
    expect(both).toMatchObject({ since: 150, detail: "Bash · rm -rf dist" });
  });

  it("is done when it finishes unseen, until the tile is looked at", () => {
    const events = [ev("working", "UserPromptSubmit", 100), ev("idle", "Stop", 200, { detail: "Gotowe: 14 testów" })];
    const done = run(events);
    expect(done).toEqual({ state: "done", hook: "idle", since: 200, detail: "Gotowe: 14 testów", background: 0, running: null });
    // Claude Code's idle notice a minute later changes neither the state nor its time.
    expect(advance(done, ev("idle", "Notification", 260, { message: "Claude is waiting for your input" }), false)).toBe(done);
    expect(see(done)).toEqual({ ...done, state: "idle" });
    expect(run(events, true).state).toBe("idle");
  });

  it("ends its turn like any other when Claude left something running, and marks it", () => {
    const start = ev("working", "UserPromptSubmit", 100);
    const left = ev("idle", "Stop", 200, { detail: "Mam zrobić commit?", background: 1, running: "shell · gh run watch" });
    // The answer waits for the user whatever still runs.
    const waiting = run([start, left]);
    expect(waiting).toEqual({ state: "done", hook: "idle", since: 200, detail: "Mam zrobić commit?", background: 1, running: "shell · gh run watch" });
    expect(run([start, left], true).state).toBe("idle");
    expect(see(waiting)).toMatchObject({ state: "idle", background: 1 });
    // Claude Code's idle notice changes nothing about it.
    expect(advance(waiting, ev("idle", "Notification", 260), false)).toBe(waiting);
    // Woken by the task, Claude answers without a tool: only the Stop tells.
    expect(advance(see(waiting), ev("idle", "Stop", 500, { detail: "Deploy przeszedł" }), false)).toEqual({
      state: "done",
      hook: "idle",
      since: 500,
      detail: "Deploy przeszedł",
      background: 0,
      running: null,
    });
    // Still running after another answer.
    expect(advance(see(waiting), ev("idle", "Stop", 400, { detail: "Jeszcze trwa", background: 1 }), true)).toEqual({
      state: "idle",
      hook: "idle",
      since: 400,
      detail: "Jeszcze trwa",
      background: 1,
      running: null,
    });
    // A new prompt: what runs is told again only when the turn ends.
    expect(advance(waiting, ev("working", "UserPromptSubmit", 600), false)).toMatchObject({ state: "working", background: 0, running: null });
    // What desk finds at its start may still be running.
    expect(advance(undefined, left, true)).toMatchObject({ state: "idle", background: 1 });
  });

  it("is not done without work before it", () => {
    expect(run([ev("idle", "SessionStart", 100)]).state).toBe("idle");
    // What desk finds at its start was finished before anybody could watch.
    expect(advance(undefined, ev("idle", "Stop", 100), false).state).toBe("idle");
    expect(run([ev("idle", "SessionStart", 100), ev("idle", "Stop", 120)]).state).toBe("idle");
  });

  it("starts anew with the next prompt and ends at the shell", () => {
    const again = run([
      ev("working", "UserPromptSubmit", 100),
      ev("idle", "Stop", 200, { detail: "Gotowe" }),
      ev("working", "UserPromptSubmit", 300),
    ]);
    expect(again).toEqual({ state: "working", hook: "working", since: 300, detail: null, background: 0, running: null });
    expect(advance(again, ev("exited", "SessionEnd", 400), false)).toEqual({ state: "shell", hook: "exited", since: 400, detail: null, background: 0, running: null });
  });
});

describe("see", () => {
  it("leaves every other state alone", () => {
    const working: Shown = { state: "working", hook: "working", since: 1, detail: null, background: 0, running: null };
    expect(see(working)).toBe(working);
  });
});

describe("pressing", () => {
  it("puts waiting first, then finished, then working", () => {
    const of = (...states: Shown["state"][]) => pressing(states.map((state) => ({ state })))?.state;
    expect(of("idle", "working", "done", "waiting")).toBe("waiting");
    expect(of("idle", "working", "done")).toBe("done");
    expect(of("shell", "idle")).toBe("shell");
    expect(of()).toBeUndefined();
  });
});

describe("elapsed", () => {
  it("counts seconds while working or waiting", () => {
    expect(elapsed("working", 1000, 1000)).toBe("0:00");
    expect(elapsed("working", 1000, 1252)).toBe("4:12");
    expect(elapsed("waiting", 1000, 1045)).toBe("0:45");
    expect(elapsed("working", 1000, 1000 + 3900)).toBe("1h 05");
  });

  it("is coarse once a session only ages", () => {
    expect(elapsed("done", 1000, 1030)).toBe("<1 min");
    expect(elapsed("done", 1000, 1120)).toBe("2 min");
    expect(elapsed("idle", 1000, 1000 + 7 * 3600 + 50)).toBe("7 h");
    expect(elapsed("idle", 1000, 1000 + 72 * 3600)).toBe("3 d");
  });

  it("says nothing without a time or a state that lasts", () => {
    expect(elapsed("idle", 0, 5000)).toBe("");
    expect(elapsed("shell", 1000, 5000)).toBe("");
    expect(elapsed("starting", 1000, 5000)).toBe("");
    // A clock a second behind the hook's must not count backwards.
    expect(elapsed("working", 1000, 999)).toBe("0:00");
  });
});

describe("timeHtml", () => {
  it("carries what tick needs", () => {
    expect(timeHtml("working", 1000, 1252)).toBe('<span class="st-time" data-state="working" data-since="1000">4:12</span>');
    expect(timeHtml("shell", 1000, 1252)).toBe("");
  });
});
