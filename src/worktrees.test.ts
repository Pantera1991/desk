import { beforeEach, describe, expect, it } from "vitest";
import type { WorktreeState } from "./api";
import { setLanguage } from "./i18n";
import { formatSize } from "./upload-view";
import { removeQuestion, removeWorktrees, SIZE_FRESH_MS, WorktreeStore, worktreeLabel, worktreeMeta, type RemoveItem } from "./worktrees";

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

/** `io` for removeWorktrees that records what happened. */
function io(answer: boolean, failing: Record<string, string> = {}) {
  const calls: [string, boolean][] = [];
  const toasts: { message: string; error: boolean }[] = [];
  let asked = 0;
  return {
    calls,
    toasts,
    asked: () => asked,
    ask: async () => {
      asked++;
      return answer;
    },
    remove: async (path: string, expectMerged: boolean) => {
      calls.push([path, expectMerged]);
      if (failing[path]) throw failing[path];
    },
    toast: (message: string, error: boolean) => void toasts.push({ message, error }),
  };
}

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

  it("cancel removes nothing", async () => {
    const o = io(false);
    expect(await removeWorktrees([item("a", st())], "desk", o)).toEqual([]);
    expect(o.calls).toEqual([]);
    expect(o.toasts).toEqual([]);
  });

  it("removes in order with the expected flag", async () => {
    const o = io(true);
    const removed = await removeWorktrees([item("a", st()), item("b", st({ merged: false })), item("c")], "desk", o);
    expect(o.calls).toEqual([
      ["/a", true],
      ["/b", false],
      ["/c", false],
    ]);
    expect(removed).toEqual(["/a", "/b", "/c"]);
    expect(o.asked()).toBe(1);
    expect(o.toasts).toHaveLength(1);
    expect(o.toasts[0].error).toBe(false);
    expect(o.toasts[0].message).toContain("3");
  });

  it("one failure does not stop the rest", async () => {
    const o = io(true, { "/a": "x" });
    expect(await removeWorktrees([item("a", st()), item("b", st())], "desk", o)).toEqual(["/b"]);
    expect(o.toasts).toHaveLength(1);
    expect(o.toasts[0].error).toBe(true);
    expect(o.toasts[0].message).toContain("1");
    expect(o.toasts[0].message).toContain("a: x");
  });

  it("a single removal names the worktree, a single failure shows the reason", async () => {
    const ok = io(true);
    await removeWorktrees([item("a", st())], "desk", ok);
    expect(ok.toasts).toEqual([{ message: "Usunięto worktree a", error: false }]);
    const bad = io(true, { "/a": "fatal: contains modified or untracked files" });
    expect(await removeWorktrees([item("a", st())], "desk", bad)).toEqual([]);
    expect(bad.toasts).toEqual([{ message: "fatal: contains modified or untracked files", error: true }]);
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
