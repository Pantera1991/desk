import { beforeEach, describe, expect, it } from "vitest";
import type { WorktreeState } from "./api";
import { setLanguage, t } from "./i18n";
import { formatSize } from "./upload-view";
import { checkProgress, checkText, removalProgress, removalText, RemovalQueue, removeQuestion, SIZE_FRESH_MS, WorktreeStore, worktreeLabel, worktreeMeta, type CheckStep, type RemovalStep, type RemoveItem } from "./worktrees";

const st = (over: Partial<WorktreeState> = {}): WorktreeState => ({
  path: "/p/wt",
  branch: "feat/fan-steps",
  detached: false,
  dirty: 0,
  merged: true,
  contained: true,
  ahead: 0,
  base: "upstream/main",
  ignored: [],
  ...over,
});

const item = (name: string, state?: WorktreeState, sizeBytes?: number): RemoveItem => ({ path: `/${name}`, name, state, sizeBytes });

/** `io` for a RemovalQueue that records what happened; `gate` holds each removal until released. */
function io(failing: Record<string, string> = {}) {
  const calls: [string, boolean][] = [];
  const toasts: { message: string; error: boolean }[] = [];
  const steps: (RemovalStep | null)[] = [];
  const gone: string[] = [];
  const events: string[] = [];
  let running = 0;
  let peak = 0;
  let open = true;
  const waiters: (() => void)[] = [];
  return {
    calls,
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
    remove: async (path: string, expectMerged: boolean) => {
      calls.push([path, expectMerged]);
      events.push(`start ${path}`);
      peak = Math.max(peak, ++running);
      if (!open) await new Promise<void>((r) => waiters.push(r));
      await Promise.resolve();
      running--;
      if (failing[path]) throw failing[path];
    },
    removed: (path: string) => {
      gone.push(path);
      events.push(`removed ${path}`);
    },
    progress: (step: RemovalStep | null) => void steps.push(step),
    toast: (message: string, error: boolean) => void toasts.push({ message, error }),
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
    const q = removeQuestion(items, "", true);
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
    const q = removeQuestion([item("a", st())], "desk", true);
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
