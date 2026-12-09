// What a tile says about its session: the state, since when, and what it is
// about. The hooks only tell the last event (hooks.rs), so what must outlive an
// event is kept here: when the state began, and that a session finished while
// nobody was looking ("done" until its tile is looked at). A turn that ends
// with something Claude started still running (a shell, an agent) is not
// over: Claude comes back with the result, so the session is working. A task
// the user's next turn leaves running too is not waited for (a dev server):
// that session is "background" once its answer was looked at.

import type { HookState, SessionState } from "./api";

export type TileState = Exclude<HookState, "exited"> | "background" | "done" | "shell" | "starting";

export interface Shown {
  state: TileState;
  /** The last hook state, to tell a change of state from another event in it. */
  hook: HookState;
  /** Unix seconds the state began; 0: not known. */
  since: number;
  /** One line: the tool at work, what is asked, what Claude said last. */
  detail: string | null;
  /** How much the last turn left running in the background, and the first of it named. */
  background: number;
  running: string | null;
  /** What the last turn's end left running, by task, and which of it a turn of
   *  the user's has already ended on: that only stands by. */
  tasks: string[];
  standing: string[];
}

/** What the tile shows after hook event `s`. `seen`: the user is looking at
 *  the tile now, so a session that finishes there is not news. */
export function advance(prev: Shown | undefined, s: SessionState, seen: boolean): Shown {
  const changed = prev?.hook !== s.state;
  const since = prev && !changed ? prev.since : s.ts;
  const detail = s.detail ?? null;
  const tasks = prev?.tasks ?? [];
  const standing = prev?.standing ?? [];
  switch (s.state) {
    case "exited":
      return { state: "shell", hook: s.state, since, detail: null, background: 0, running: null, tasks: [], standing: [] };
    case "working": {
      const prompt = s.event === "UserPromptSubmit";
      return {
        state: "working",
        hook: s.state,
        // Woken by what it left running, the session has been at work all along.
        since: prev?.state === "working" && !prompt ? prev.since : since,
        // A prompt typed while working says nothing about the tool at work.
        detail: detail ?? (changed ? null : (prev?.detail ?? null)),
        // What was left running is not told again until the turn ends.
        background: 0,
        running: null,
        tasks,
        // What still ran when the user went on is not what this turn waits for.
        standing: prompt ? [...new Set([...standing, ...tasks])] : standing,
      };
    }
    case "waiting":
      return { state: "waiting", hook: s.state, since, detail: detail ?? s.message ?? (changed ? null : (prev?.detail ?? null)), background: 0, running: null, tasks, standing };
    case "idle": {
      const stop = s.event === "Stop";
      // Woken by what ran in the background, Claude may answer without a tool:
      // then only this Stop tells of the turn, and of what still runs after it.
      const woken = stop && !!prev && prev.background > 0;
      // Claude Code's "still idle" a minute later changes nothing.
      if (prev && !changed && !woken) return prev;
      const left = stop ? s.tasks : [];
      const still = standing.filter((id) => left.includes(id));
      const rest = { hook: s.state, detail: stop ? detail : null, background: stop ? s.background : 0, running: stop && s.background > 0 ? (s.running ?? null) : null, tasks: left, standing: still };
      // Claude comes back with what this turn started: the answer is not the last word.
      if (stop && s.background > still.length) return { state: "working", since: prev?.state === "working" ? prev.since : s.ts, ...rest };
      const finished = stop && (woken || prev?.hook === "working" || prev?.hook === "waiting");
      return { state: finished && !seen ? "done" : rest.background > 0 ? "background" : "idle", since: woken ? s.ts : since, ...rest };
    }
  }
}

/** The tile was looked at: what it finished is no longer news. */
export function see(shown: Shown): Shown {
  return shown.state === "done" ? { ...shown, state: shown.background > 0 ? "background" : "idle" } : shown;
}

/** The most pressing state of several sessions: one tab for a whole project. */
export function pressing<T extends { state: TileState }>(tiles: T[]): T | undefined {
  const order: TileState[] = ["waiting", "done", "working", "background"];
  for (const state of order) {
    const found = tiles.find((t) => t.state === state);
    if (found) return found;
  }
  return tiles[0];
}

/** How long a state has lasted: to the second while it is being watched
 *  (working, waiting), coarser once it only ages. */
export function elapsed(state: TileState, since: number, now: number): string {
  if (since <= 0 || state === "shell" || state === "starting") return "";
  const s = Math.max(0, Math.floor(now - since));
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  if (state === "working" || state === "waiting") {
    if (h < 1) return `${m}:${String(s % 60).padStart(2, "0")}`;
    return `${h}h ${String(m % 60).padStart(2, "0")}`;
  }
  if (m < 1) return "<1 min";
  if (h < 1) return `${m} min`;
  if (h < 48) return `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

/** The time a state has lasted, kept current by `tick`. */
export function timeHtml(state: TileState, since: number, now: number): string {
  const text = elapsed(state, since, now);
  return text ? `<span class="st-time" data-state="${state}" data-since="${since}">${text}</span>` : "";
}

/** Bring every time under `root` up to date (once a second). */
export function tick(root: ParentNode, now: number): void {
  for (const el of root.querySelectorAll<HTMLElement>(".st-time[data-since]")) {
    const text = elapsed(el.dataset.state as TileState, Number(el.dataset.since), now);
    if (el.textContent !== text) el.textContent = text;
  }
}
