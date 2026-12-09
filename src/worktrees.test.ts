import { beforeEach, describe, expect, it } from "vitest";
import type { RemoveChanges, WorktreeState } from "./api";
import { setLanguage, t } from "./i18n";
import { formatSize } from "./upload-view";
import { checkProgress, checkText, confirmRemoval, removalProgress, removalText, RemovalQueue, removeQuestion, SIZE_FRESH_MS, WorktreeStore, worktreeLabel, worktreeMeta, type CheckStep, type RemovalStep, type RemoveItem, type RemoveKind } from "./worktrees";

const st = (over: Partial<WorktreeState> = {}): WorktreeState => ({
  path: "/p/wt",
  branch: "feat/fan-steps",
  detached: false,
  dirty: 0,
  changes: [],
  changesId: "clean",
  merged: true,
  contained: true,
  ahead: 0,
  base: "upstream/main",
  ignored: [],
  ...over,
});

const item = (name: string, state?: WorktreeState, sizeBytes?: number): RemoveItem => ({ path: `/${name}`, name, state, sizeBytes });

/** `io` for a RemovalQueue that records what happened; `gate` holds each removal until released. */
function io(failing: Record<string, unknown> = {}, stashing: string[] = [], branches: Record<string, string> = {}) {
  const calls: [string, boolean][] = [];
  const modes: RemoveChanges[] = [];
  const shown: (string | null)[] = [];
  const toasts: { message: string; error: boolean; retry?: RemoveItem }[] = [];
  const steps: (RemovalStep | null)[] = [];
  const gone: string[] = [];
  const events: string[] = [];
  let running = 0;
  let peak = 0;
  let open = true;
  const waiters: (() => void)[] = [];
  return {
    calls,
    modes,
    shown,
    toasts,
    steps,
    gone,
    events,
    peak: () => peak,
    /** Removals wait until `release()`. */
    hold: () => void (open = false),
    release: () => {
      open = true;
      waiters.splice(0).forEach((f) => f());
    },
    remove: async (path: string, expectMerged: boolean, changes: RemoveChanges, seen: string | null) => {
      calls.push([path, expectMerged]);
      modes.push(changes);
      shown.push(seen);
      events.push(`start ${path}`);
      peak = Math.max(peak, ++running);
      if (!open) await new Promise<void>((r) => waiters.push(r));
      await Promise.resolve();
      running--;
      if (failing[path]) throw failing[path];
      return { stashed: stashing.includes(path), branch: branches[path] ?? null };
    },
    removed: (path: string) => {
      gone.push(path);
      events.push(`removed ${path}`);
    },
    progress: (step: RemovalStep | null) => void steps.push(step),
    toast: (message: string, error: boolean, retry?: RemoveItem) => void toasts.push(retry ? { message, error, retry } : { message, error }),
  };
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

describe("worktrees", () => {
  beforeEach(() => setLanguage("pl"));

  it("label hides a branch that ends with the folder name", () => {
    expect(worktreeLabel("fan-steps", st())).toBe("fan-steps");
    expect(worktreeLabel("fan-steps")).toBe("fan-steps");
  });

  it("label shows a different branch", () => {
    expect(worktreeLabel("notifications", st({ branch: "chore/release-0.2.0" }))).toBe("notifications · chore/release-0.2.0");
  });

  it("meta lists changes, commits and size", () => {
    const meta = worktreeMeta(st({ dirty: 7, merged: false, ahead: 2 }), 7.9e9);
    expect(meta).toBe(`zmiany: 7 · commity: 2 · ${formatSize(7.9e9)}`);
  });

  it("meta of a clean merged worktree is its size only", () => {
    expect(worktreeMeta(st(), 1024)).toBe(formatSize(1024));
    expect(worktreeMeta(st())).toBe("");
    expect(worktreeMeta()).toBe("");
  });

  it("question for a merged worktree names the branch and the base", () => {
    const q = removeQuestion([item("fan-steps", st(), 2048)], "desk");
    expect(q.message).toContain("fan-steps");
    expect(q.message).toContain(`(${formatSize(2048)})`);
    expect(q.message).toContain("feat/fan-steps");
    expect(q.message).toContain("upstream/main");
    expect(q.message).toContain("też zostanie usunięta");
    expect(q.details).toBeUndefined();
  });

  it("question for the merged worktrees of a whole list names each one's repo", () => {
    const items = [
      { ...item("a", st(), 1024), of: "desk" },
      { ...item("b", st(), 1024), of: "shop" },
    ];
    const q = removeQuestion(items, "", "merged");
    expect(q.message).toBe(t("palette.wtRemoveListed", { n: 2, size: ` (${formatSize(2048)})` }));
    expect(q.details).toEqual(["desk: a", "shop: b"]);
  });

  it("question for a merged detached worktree does not promise a branch removal", () => {
    expect(removeQuestion([item("x", st({ detached: true, branch: "7da6c2f" }))], "desk").message).not.toContain("też zostanie usunięta");
    expect(removeQuestion([item("x", st({ branch: "develop" }))], "desk").message).not.toContain("też zostanie usunięta");
  });

  it("question for the same changes under other commits does not promise a branch removal", () => {
    const q = removeQuestion([item("x", st({ contained: false }))], "desk");
    expect(q.message).not.toContain("też zostanie usunięta");
    expect(q.message).toContain("upstream/main");
  });

  it("question for an unmerged worktree says the branch stays", () => {
    const q = removeQuestion([item("x", st({ merged: false, ahead: 3, branch: "feat/x" }))], "desk");
    expect(q.message).toContain("commity poza upstream/main: 3");
    expect(q.message).toContain("Gałąź zostaje");
  });

  it("question for an unmerged detached worktree does not say a branch stays", () => {
    const q = removeQuestion([item("x", st({ merged: false, ahead: 3, detached: true, branch: "7da6c2f" }))], "desk");
    expect(q.message).not.toContain("Gałąź zostaje");
    expect(q.message).toContain("3");
  });

  it("a detached worktree says its commits stay on a new branch, not that it cannot go", () => {
    const unmerged = removeQuestion([item("test-bundle", st({ merged: false, contained: false, ahead: 1, detached: true, branch: "fcc3c2a" }))], "desk");
    expect(unmerged.message).toContain("zostaną na nowej gałęzi desk/test-bundle");
    expect(unmerged.message).not.toContain("Zniknie tylko wtedy");
    // The same changes are in the base, but not this commit: it is kept as well.
    const picked = removeQuestion([item("test-bundle", st({ contained: false, detached: true, branch: "fcc3c2a" }))], "desk");
    expect(picked.message).toContain("desk/test-bundle");
    // Its commit is in the base: nothing to keep.
    const inBase = removeQuestion([item("test-bundle", st({ detached: true, branch: "fcc3c2a" }))], "desk");
    expect(inBase.message).not.toContain("desk/test-bundle");
  });

  it("says on which branch the commits of a removed detached worktree are", async () => {
    const o = io({}, [], { "/a": "desk/a" });
    new RemovalQueue(o).add([item("a", st({ detached: true, contained: false }))]);
    await settle();
    expect(o.toasts).toEqual([{ message: "Usunięto worktree a. Commity bez gałęzi zostały na: desk/a", error: false }]);
  });

  it("in a run, names every branch made for commits", async () => {
    const o = io({}, ["/b"], { "/a": "desk/a", "/c": "desk/c" });
    new RemovalQueue(o).add([item("a"), { ...item("b"), changes: "stash" }, item("c")]);
    await settle();
    expect(o.toasts[0].message).toBe("Usunięto worktree: 3. Zmiany odłożone do git stash: 1. Commity bez gałęzi zostały na: desk/a, desk/c");
  });

  it("question without a state says it could not check", () => {
    expect(removeQuestion([item("x")], "desk").message).toContain("Nie udało się sprawdzić");
    expect(removeQuestion([item("x", st({ merged: false, base: null }))], "desk").message).toContain("Nie udało się sprawdzić");
  });

  it("group question lists the names and sums the sizes", () => {
    const q = removeQuestion([item("a", st(), 1024), item("b", st(), 2048)], "desk");
    expect(q.details).toEqual(["a", "b"]);
    expect(q.message).toContain("desk");
    expect(q.message).toContain("2");
    expect(q.message).toContain(formatSize(3072));
  });

  it("a group of one is still asked as a group", () => {
    const q = removeQuestion([item("a", st())], "desk", "merged");
    expect(q.details).toEqual(["a"]);
  });

  it("warning unites ignored files without repeats", () => {
    const q = removeQuestion([item("a", st({ ignored: ["target/", ".env"] })), item("b", st({ ignored: [".env"] }))], "desk");
    expect(q.warning?.endsWith("target/, .env")).toBe(true);
    expect(removeQuestion([item("a", st())], "desk").warning).toBeUndefined();
  });

  it("warning names at most 6 ignored entries and counts the rest", () => {
    const ignored = ["a/", "b/", "c/", "d/", "e/", "f/", "g/", "h/"];
    const q = removeQuestion([item("a", st({ ignored }))], "desk");
    expect(q.warning?.endsWith("a/, b/, c/, d/, e/, f/ … (+2)")).toBe(true);
  });

  it("queue removes one at a time, in order, with the expected flag", async () => {
    const o = io();
    const q = new RemovalQueue(o);
    q.add([item("a", st()), item("b", st({ merged: false })), item("c")]);
    await settle();
    expect(o.calls).toEqual([
      ["/a", true],
      ["/b", false],
      ["/c", false],
    ]);
    expect(o.peak()).toBe(1);
    expect(o.gone).toEqual(["/a", "/b", "/c"]);
    expect(o.events).toEqual(["start /a", "removed /a", "start /b", "removed /b", "start /c", "removed /c"]);
  });

  it("queue returns at once and reports each step, then null", async () => {
    const o = io();
    o.hold();
    const q = new RemovalQueue(o);
    q.add([item("a", st()), item("b", st())]);
    // Nothing awaited: the caller is free while git works.
    expect(q.has("/a")).toBe(true);
    expect(q.has("/b")).toBe(true);
    expect(q.running).toBe(true);
    expect(o.steps).toEqual([{ index: 1, total: 2, name: "a" }]);
    o.release();
    await settle();
    expect(o.steps).toEqual([{ index: 1, total: 2, name: "a" }, { index: 2, total: 2, name: "b" }, null]);
    expect(q.has("/a")).toBe(false);
    expect(q.running).toBe(false);
    expect(o.toasts).toEqual([{ message: "Usunięto worktree: 2", error: false }]);
  });

  it("worktrees added while it works join the run and are not queued twice", async () => {
    const o = io();
    o.hold();
    const q = new RemovalQueue(o);
    q.add([item("a", st())]);
    q.add([item("a", st()), item("b", st())]);
    expect(o.steps).toEqual([{ index: 1, total: 1, name: "a" }, { index: 1, total: 2, name: "a" }]);
    o.release();
    await settle();
    expect(o.calls.map((c) => c[0])).toEqual(["/a", "/b"]);
    expect(o.toasts).toHaveLength(1);
    expect(o.toasts[0].message).toContain("2");
  });

  it("a run after the queue drained counts from 1 again", async () => {
    const o = io();
    const q = new RemovalQueue(o);
    q.add([item("a", st()), item("b", st())]);
    await settle();
    q.add([item("c", st())]);
    await settle();
    expect(o.steps[o.steps.length - 2]).toEqual({ index: 1, total: 1, name: "c" });
    expect(o.toasts[o.toasts.length - 1]).toEqual({ message: "Usunięto worktree c", error: false });
  });

  it("one failure does not stop the rest", async () => {
    const o = io({ "/a": "x" });
    new RemovalQueue(o).add([item("a", st()), item("b", st())]);
    await settle();
    expect(o.gone).toEqual(["/b"]);
    expect(o.toasts).toHaveLength(1);
    expect(o.toasts[0].error).toBe(true);
    expect(o.toasts[0].message).toContain("1");
    expect(o.toasts[0].message).toContain("a: x");
  });

  it("a single failure shows git's reason", async () => {
    const o = io({ "/a": "fatal: contains modified or untracked files" });
    new RemovalQueue(o).add([item("a", st())]);
    await settle();
    expect(o.gone).toEqual([]);
    expect(o.toasts).toEqual([{ message: "fatal: contains modified or untracked files", error: true }]);
  });

  it("a worktree with changes is asked about them, stashing on Enter and dropping them on the other button", () => {
    const changes = ["M src/proposal.tsx", "?? notes.md", "?? tmp/"];
    const q = removeQuestion([item("ai", st({ merged: false, ahead: 2, dirty: 3, changes, ignored: [".env"] }))], "desk");
    // In the red line right above the list, after the ignored files that go too.
    expect(q.warning).toBe("Znikną też pliki ignorowane: .env\nMa niezapisane zmiany: 3.");
    expect(q.message).not.toContain("niezapisane");
    expect(q.details).toEqual(changes);
    expect(q.okLabel).toBe("Odłóż zmiany i usuń");
    expect(q.altLabel).toBe("Usuń razem ze zmianami");
  });

  it("names the first changes and counts the rest", () => {
    const changes = Array.from({ length: 10 }, (_, i) => `?? n${i}.txt`);
    const q = removeQuestion([item("ai", st({ dirty: 13, changes }))], "desk");
    expect(q.details).toHaveLength(11);
    expect(q.details?.[10]).toBe("… i jeszcze 3");
  });

  it("a clean worktree keeps the one plain button", () => {
    const q = removeQuestion([item("ai", st())], "desk");
    expect(q.okLabel).toBe("Usuń");
    expect(q.altLabel).toBeUndefined();
    expect(removeQuestion([item("a", st()), item("b", st())], "desk").altLabel).toBeUndefined();
  });

  /** confirmRemoval with a store whose backend answers `fresh` (rejects when null) and a dialog that answers `answer`. */
  async function confirmWith(answer: "ok" | "alt" | null, fresh: WorktreeState | null, known: WorktreeState = st(), kind: RemoveKind = "one", stillAsking?: () => boolean) {
    const asked: { message: string; okLabel: string; opts: { details?: string[]; altLabel?: string } }[] = [];
    const store = new WorktreeStore({
      states: async (paths) => {
        if (!fresh) throw new Error("git did not answer");
        return paths.map(() => fresh);
      },
      size: async () => null,
    });
    // What the palette knew before ⌘⌫, then what git says now.
    store["states"].set("/ai", known);
    const queued: RemoveItem[] = [];
    const removals = { add: (items: RemoveItem[]) => void queued.push(...items) } as unknown as RemovalQueue;
    const ask = async (message: string, okLabel: string, opts: { details?: string[]; altLabel?: string } = {}) => {
      asked.push({ message, okLabel, opts });
      return answer;
    };
    await confirmRemoval({ store, removals, ask, stillAsking }, [{ path: "/ai", name: "ai" }], "desk", kind);
    return { asked, queued };
  }

  it("when git cannot be asked again, the question does not trust what the palette knew", async () => {
    const { asked, queued } = await confirmWith("ok", null, st());
    expect(asked[0].message).toContain("Nie udało się sprawdzić");
    expect(asked[0].opts.altLabel).toBeUndefined();
    expect(queued.map((i) => [i.state, i.changes])).toEqual([[undefined, "refuse"]]);
  });

  it("asks nothing when the palette closed while git was being asked", async () => {
    const { asked, queued } = await confirmWith("ok", st({ dirty: 1, changes: ["?? x"] }), st(), "one", () => false);
    expect(asked).toEqual([]);
    expect(queued).toEqual([]);
  });

  it("a removal hands over the changes the dialog showed", async () => {
    const o = io();
    new RemovalQueue(o).add([{ ...item("a", st({ dirty: 1, changesId: "seen" })), changes: "discard" }, item("b")]);
    await settle();
    expect(o.shown).toEqual(["seen", null]);
  });

  it("a removal that failed after the stash says where the changes went", async () => {
    const o = io({ "/a": { message: "fatal: Permission denied", changed: null, stashed: true } });
    new RemovalQueue(o).add([{ ...item("a", st({ dirty: 1 })), changes: "stash" }]);
    await settle();
    expect(o.toasts).toEqual([{ message: "fatal: Permission denied. Zmiany są już odłożone w git stash projektu głównego", error: true }]);
  });

  it("refused for changes made after the stash: both said, and offered again", async () => {
    const o = io({ "/a": { message: "x", changed: st({ dirty: 1 }), stashed: true } });
    new RemovalQueue(o).add([{ ...item("a", st({ dirty: 2 })), changes: "stash" }]);
    await settle();
    expect(o.toasts[0].message).toBe("Nie usunięto worktree a: ma niezapisane zmiany (1). Zmiany są już odłożone w git stash projektu głównego");
    expect(o.toasts[0].retry?.path).toBe("/a");
  });

  it("asks about the changes git sees now, not the ones the palette knew", async () => {
    const { asked } = await confirmWith(null, st({ dirty: 1, changes: ["?? notes.md"] }));
    expect(asked[0].opts.details).toEqual(["?? notes.md"]);
    expect(asked[0].opts.altLabel).toBe("Usuń razem ze zmianami");
  });

  it("Enter on a worktree with changes stashes them, the other button drops them, Esc does nothing", async () => {
    const dirty = st({ dirty: 1, changes: ["?? notes.md"] });
    expect((await confirmWith("ok", dirty)).queued.map((i) => i.changes)).toEqual(["stash"]);
    expect((await confirmWith("alt", dirty)).queued.map((i) => i.changes)).toEqual(["discard"]);
    expect((await confirmWith(null, dirty)).queued).toEqual([]);
  });

  it("marked worktrees are asked about together, each with what it holds", () => {
    const q = removeQuestion(
      [item("a", st({ branch: "feat/one" }), 1024), item("b", st({ branch: "feat/two", merged: false, ahead: 2 }), 2048)],
      "",
      "marked",
    );
    expect(q.message).toBe("Usunąć zaznaczone worktree: 2 (3.0 KB)? Gałąź scalona w całości znika razem ze swoim worktree, pozostałe zostają.");
    expect(q.details).toEqual(["a · feat/one · 1.0 KB", "b · feat/two · commity: 2 · 2.0 KB"]);
    expect(q.okLabel).toBe("Usuń");
    expect(q.altLabel).toBeUndefined();
  });

  it("marked worktrees with changes: how many, and what to do with them", () => {
    const q = removeQuestion([item("a", st({ dirty: 2, ignored: [".env"] })), item("b", st()), item("c", st({ dirty: 1 }))], "", "marked");
    expect(q.warning).toBe("Znikną też pliki ignorowane: .env\nZ niezapisanymi zmianami: 2.");
    expect(q.okLabel).toBe("Odłóż zmiany i usuń");
    expect(q.altLabel).toBe("Usuń razem ze zmianami");
  });

  it("marked worktrees are read anew before the question, and all get the choice", async () => {
    const asked: string[][] = [];
    const store = new WorktreeStore({ states: async (paths) => paths.map((path) => st({ path, dirty: path === "/b" ? 1 : 0 })), size: async () => null });
    const queued: RemoveItem[] = [];
    const removals = { add: (items: RemoveItem[]) => void queued.push(...items) };
    const ask = async (_m: string, _ok: string, opts: { details?: string[] } = {}) => {
      asked.push(opts.details ?? []);
      return "alt" as const;
    };
    await confirmRemoval({ store, removals, ask }, [{ path: "/a", name: "a" }, { path: "/b", name: "b" }], "", "marked");
    expect(asked[0][1]).toContain("zmiany: 1");
    expect(queued.map((i) => [i.path, i.changes])).toEqual([["/a", "discard"], ["/b", "discard"]]);
  });

  it("a clean worktree is removed with the changes refused", async () => {
    const { queued } = await confirmWith("ok", st());
    expect(queued.map((i) => [i.path, i.changes])).toEqual([["/ai", "refuse"]]);
  });

  it("a group is asked from what the palette knows, its changes refused", async () => {
    const { asked, queued } = await confirmWith("ok", st({ dirty: 1, changes: ["?? notes.md"] }), st(), "merged");
    expect(asked[0].opts.altLabel).toBeUndefined();
    expect(queued.map((i) => i.changes)).toEqual(["refuse"]);
  });

  it("the queue passes the choice on and says where stashed changes went", async () => {
    const o = io({}, ["/a"]);
    new RemovalQueue(o).add([{ ...item("a", st({ dirty: 2 })), changes: "stash" }]);
    await settle();
    expect(o.modes).toEqual(["stash"]);
    expect(o.toasts).toEqual([{ message: "Usunięto worktree a. Jego zmiany są w git stash projektu głównego (git stash list)", error: false }]);
  });

  it("a worktree refused for its changes offers to ask again with the state git saw", async () => {
    const now = st({ dirty: 3, changes: ["?? x"] });
    const o = io({ "/a": { message: "Worktree a ma niezapisane zmiany: 3", changed: now, stashed: false } });
    new RemovalQueue(o).add([item("a", st())]);
    await settle();
    expect(o.toasts).toHaveLength(1);
    expect(o.toasts[0].message).toBe("Nie usunięto worktree a: ma niezapisane zmiany (3)");
    expect(o.toasts[0].error).toBe(true);
    expect(o.toasts[0].retry).toMatchObject({ path: "/a", name: "a", state: now });
  });

  it("in a run, one refused for its changes is named and offered again, the rest go", async () => {
    const o = io({ "/a": { message: "Worktree a ma niezapisane zmiany: 1", changed: st({ dirty: 1 }), stashed: false } });
    new RemovalQueue(o).add([item("a", st()), item("b", st())]);
    await settle();
    expect(o.gone).toEqual(["/b"]);
    expect(o.toasts[0].message).toContain("a: ma niezapisane zmiany: 1");
    expect(o.toasts[0].retry?.path).toBe("/a");
  });

  it("another failure offers nothing to retry", async () => {
    const o = io({ "/a": { message: "stan się zmienił", changed: null, stashed: false } });
    new RemovalQueue(o).add([item("a", st())]);
    await settle();
    expect(o.toasts).toEqual([{ message: "stan się zmienił", error: true }]);
  });

  it("the step text counts only when there is more than one", () => {
    expect(removalText({ index: 3, total: 15, name: "fan-steps" })).toBe("Usuwam worktree 3/15: fan-steps");
    expect(removalText({ index: 1, total: 1, name: "fan-steps" })).toBe("Usuwam worktree fan-steps");
  });

  it("the bar stands at what is done and creeps towards the end of the current one", () => {
    expect(removalProgress({ index: 1, total: 4, name: "a" })).toEqual({ done: 0, upTo: 0.2125 });
    expect(removalProgress({ index: 3, total: 4, name: "c" })).toEqual({ done: 0.5, upTo: 0.7125 });
    // One worktree: the bar still moves, and never claims to be finished.
    const one = removalProgress({ index: 1, total: 1, name: "a" });
    expect(one.done).toBe(0);
    expect(one.upTo).toBeLessThan(1);
    expect(one.upTo).toBeGreaterThan(0.8);
  });

  it("store keeps states, drops paths that left, calls changed", async () => {
    const store = new WorktreeStore({
      states: async (paths) => paths.map((p) => st({ path: p })),
      size: async () => 5,
    });
    let changed = 0;
    await store.refresh(["/a", "/b"], () => changed++);
    expect(store.state("/a")?.path).toBe("/a");
    expect(store.size("/b")).toBe(5);
    expect(changed).toBe(3); // the states, then each size
    await store.refresh(["/a"], () => {});
    expect(store.state("/b")).toBeUndefined();
    expect(store.size("/b")).toBeUndefined();
    store.forget("/a");
    expect(store.state("/a")).toBeUndefined();
    expect(store.size("/a")).toBeUndefined();
  });

  it("store reports the check: states, each size, then null", async () => {
    const steps: (CheckStep | null)[] = [];
    const store = new WorktreeStore({
      states: async (paths) => paths.map((p) => st({ path: p })),
      size: async () => 5,
      progress: (step) => void steps.push(step),
    });
    await store.refresh(["/a", "/b"], () => {});
    expect(steps).toEqual([
      { phase: "states", done: 0, total: 2 },
      { phase: "sizes", done: 0, total: 2 },
      { phase: "sizes", done: 1, total: 2 },
      { phase: "sizes", done: 2, total: 2 },
      null,
    ]);
    // Sizes are fresh now: only the states are checked.
    steps.length = 0;
    await store.refresh(["/a", "/b"], () => {});
    expect(steps).toEqual([{ phase: "states", done: 0, total: 2 }, null]);
  });

  it("store reports nothing without worktrees and ends the check when the states fail", async () => {
    const steps: (CheckStep | null)[] = [];
    const store = new WorktreeStore({
      states: async () => {
        throw new Error("x");
      },
      size: async () => 5,
      progress: (step) => void steps.push(step),
    });
    await store.refresh([], () => {});
    expect(steps).toEqual([]);
    await store.refresh(["/a"], () => {});
    expect(steps).toEqual([{ phase: "states", done: 0, total: 1 }, null]);
  });

  it("a refresh overtaken by a newer one does not end the newer one's check", async () => {
    const steps: (CheckStep | null)[] = [];
    const gates: (() => void)[] = [];
    const store = new WorktreeStore({
      states: async (paths) => {
        await new Promise<void>((r) => gates.push(r));
        return paths.map((p) => st({ path: p }));
      },
      size: async () => 5,
      progress: (step) => void steps.push(step),
    });
    const first = store.refresh(["/a"], () => {});
    const second = store.refresh(["/a"], () => {});
    gates[0]();
    await first;
    expect(steps[steps.length - 1]).not.toBeNull();
    gates[1]();
    await second;
    expect(steps[steps.length - 1]).toBeNull();
    expect(steps.filter((x) => x === null)).toHaveLength(1);
  });

  it("the check's text and bar", () => {
    expect(checkText({ phase: "states", done: 0, total: 8 })).toBe("Sprawdzam, które worktree są scalone: 8");
    expect(checkText({ phase: "sizes", done: 3, total: 8 })).toBe("Liczę rozmiar worktree: 3/8");
    expect(checkProgress({ phase: "states", done: 0, total: 8 })).toEqual({ done: 0, upTo: 0.3 });
    expect(checkProgress({ phase: "sizes", done: 0, total: 4 })).toEqual({ done: 0.3, upTo: 0.3 + 0.7 / 4 });
    expect(checkProgress({ phase: "sizes", done: 4, total: 4 })).toEqual({ done: 1, upTo: 1 });
  });

  it("store has no state for a path the backend could not read", async () => {
    const store = new WorktreeStore({ states: async () => [null], size: async () => null });
    await store.refresh(["/a"], () => {});
    expect(store.state("/a")).toBeUndefined();
    expect(store.size("/a")).toBeUndefined();
  });

  it("store measures at most 4 sizes at once and skips fresh ones", async () => {
    let now = 1_000_000;
    let running = 0;
    let peak = 0;
    let sized = 0;
    const store = new WorktreeStore(
      {
        states: async (paths) => paths.map((p) => st({ path: p })),
        size: async () => {
          sized++;
          peak = Math.max(peak, ++running);
          await new Promise((r) => setTimeout(r, 1));
          running--;
          return 1;
        },
      },
      () => now,
    );
    const paths = ["/1", "/2", "/3", "/4", "/5", "/6"];
    await store.refresh(paths, () => {});
    expect(sized).toBe(6);
    expect(peak).toBe(4);
    now += SIZE_FRESH_MS - 1;
    await store.refresh(paths, () => {});
    expect(sized).toBe(6);
    now += 1;
    await store.refresh(paths, () => {});
    expect(sized).toBe(12);
  });

  it("store survives a rejected states call", async () => {
    let fail = false;
    const store = new WorktreeStore({
      states: async (paths) => {
        if (fail) throw "boom";
        return paths.map((p) => st({ path: p }));
      },
      size: async () => {
        throw "no";
      },
    });
    await store.refresh(["/a"], () => {});
    fail = true;
    await store.refresh(["/a"], () => {});
    expect(store.state("/a")?.path).toBe("/a");
    expect(store.size("/a")).toBeUndefined();
  });
});
