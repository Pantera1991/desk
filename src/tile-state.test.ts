import { describe, expect, it } from "vitest";
import type { HookState, SessionState } from "./api";
import { advance, elapsed, pressing, see, timeHtml, type Shown } from "./tile-state";

function ev(state: HookState, event: string, ts: number, more: Partial<SessionState> = {}): SessionState {
  return { slug: "p-1", state, event, ts, message: null, sessionId: null, detail: null, background: 0, running: null, tasks: [], prompt: null, transcript: null, ...more };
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
    expect(shown).toEqual({ state: "working", hook: "working", since: 100, detail: "Edit · app.ts", background: 0, running: null, tasks: [], standing: [] });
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
      tasks: [],
      standing: [],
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
    expect(done).toEqual({ state: "done", hook: "idle", since: 200, detail: "Gotowe: 14 testów", background: 0, running: null, tasks: [], standing: [] });
    // Claude Code's idle notice a minute later changes neither the state nor its time.
    expect(advance(done, ev("idle", "Notification", 260, { message: "Claude is waiting for your input" }), false)).toBe(done);
    expect(see(done)).toEqual({ ...done, state: "idle" });
    expect(run(events, true).state).toBe("idle");
  });

  it("goes on working while what the turn started still runs", () => {
    const start = ev("working", "UserPromptSubmit", 100);
    const left = ev("idle", "Stop", 200, { detail: "Obserwuję build", background: 1, running: "shell · gh run watch", tasks: ["t1"] });
    // Claude comes back with the result by itself: the session is at work, seen or not.
    const watching = run([start, left]);
    expect(watching).toEqual({
      state: "working",
      hook: "idle",
      since: 100,
      detail: "Obserwuję build",
      background: 1,
      running: "shell · gh run watch",
      tasks: ["t1"],
      standing: [],
    });
    expect(run([start, left], true).state).toBe("working");
    expect(see(watching)).toBe(watching);
    // Claude Code's idle notice changes nothing about it.
    expect(advance(watching, ev("idle", "Notification", 260), false)).toBe(watching);
    // Woken by the task, Claude works on from the same time.
    expect(advance(watching, ev("working", "PostToolUse", 400, { detail: "Bash · gh run view" }), false)).toMatchObject({ state: "working", since: 100, background: 0 });
    // Woken, Claude answers without a tool: only the Stop tells that the work is over.
    expect(advance(watching, ev("idle", "Stop", 500, { detail: "Build przeszedł" }), false)).toEqual({
      state: "done",
      hook: "idle",
      since: 500,
      detail: "Build przeszedł",
      background: 0,
      running: null,
      tasks: [],
      standing: [],
    });
    // Still running after another answer of its own.
    expect(advance(watching, ev("idle", "Stop", 400, { detail: "Jeszcze trwa", background: 1, tasks: ["t1"] }), true)).toMatchObject({
      state: "working",
      since: 100,
      detail: "Jeszcze trwa",
    });
    // What desk finds at its start may still be running.
    expect(advance(undefined, left, true)).toMatchObject({ state: "working", since: 200, background: 1 });
  });

  it("is in the background once the user's next turn ends with the same task running", () => {
    const server = { background: 1, running: "shell · pnpm dev", tasks: ["t1"] };
    const events = [
      ev("working", "UserPromptSubmit", 100),
      ev("idle", "Stop", 200, { detail: "Serwer działa", ...server }),
      ev("working", "UserPromptSubmit", 300),
      ev("working", "PostToolUse", 310, { detail: "Edit · app.ts" }),
      ev("idle", "Stop", 400, { detail: "Poprawione", ...server }),
    ];
    // The answer is news first, like any other.
    const done = run(events);
    expect(done).toEqual({ state: "done", hook: "idle", since: 400, detail: "Poprawione", background: 1, running: "shell · pnpm dev", tasks: ["t1"], standing: ["t1"] });
    expect(see(done)).toMatchObject({ state: "background", since: 400 });
    expect(run(events, true).state).toBe("background");
    // And stays so over the turns that follow.
    const later = run([...events, ev("working", "UserPromptSubmit", 500), ev("idle", "Stop", 600, server)], true);
    expect(later).toMatchObject({ state: "background", standing: ["t1"] });
    // A task started beside it is work again.
    const more = run([...events, ev("working", "UserPromptSubmit", 500), ev("idle", "Stop", 600, { background: 2, tasks: ["t1", "t2"] })]);
    expect(more).toMatchObject({ state: "working", since: 500, standing: ["t1"] });
    // Gone with the task.
    expect(run([...events, ev("working", "UserPromptSubmit", 500), ev("idle", "Stop", 600)], true)).toMatchObject({ state: "idle", standing: [] });
  });

  it("counts a new turn from its prompt", () => {
    const shown = run([
      ev("working", "UserPromptSubmit", 100),
      ev("idle", "Stop", 200, { background: 1, tasks: ["t1"] }),
      ev("working", "UserPromptSubmit", 300),
    ]);
    expect(shown).toMatchObject({ state: "working", since: 300, background: 0, running: null, tasks: ["t1"], standing: ["t1"] });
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
    expect(again).toEqual({ state: "working", hook: "working", since: 300, detail: null, background: 0, running: null, tasks: [], standing: [] });
    expect(advance(again, ev("exited", "SessionEnd", 400), false)).toEqual({ state: "shell", hook: "exited", since: 400, detail: null, background: 0, running: null, tasks: [], standing: [] });
  });
});

describe("see", () => {
  it("leaves every other state alone", () => {
    const working: Shown = { state: "working", hook: "working", since: 1, detail: null, background: 0, running: null, tasks: [], standing: [] };
    expect(see(working)).toBe(working);
  });
});

describe("pressing", () => {
  it("puts waiting first, then finished, then working", () => {
    const of = (...states: Shown["state"][]) => pressing(states.map((state) => ({ state })))?.state;
    expect(of("idle", "working", "done", "waiting")).toBe("waiting");
    expect(of("idle", "working", "done")).toBe("done");
    expect(of("idle", "background", "working")).toBe("working");
    expect(of("idle", "background")).toBe("background");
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
    expect(elapsed("background", 1000, 1000 + 12 * 60)).toBe("12 min");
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
