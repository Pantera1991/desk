import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, WorktreeState } from "./api";

const choiceBox = vi.fn<(message: string, ok: string, opts?: { details?: string[]; warning?: string }) => Promise<"ok" | "alt" | null>>();
const toast = vi.fn();
vi.mock("./ui", () => ({
  choiceBox: (m: string, ok: string, o?: { details?: string[]; warning?: string }) => choiceBox(m, ok, o),
  toast: (...a: unknown[]) => toast(...a),
}));
// tile.ts pulls in the terminal; the palette only needs its escaping.
vi.mock("./tile", () => ({ escapeHtml: (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;") }));

import { setLanguage, t } from "./i18n";
import { changedRows, Palette, type PaletteContext } from "./palette";
import { ProjectOpens } from "./project-opens";
import { ProjectSizes } from "./project-size";
import { RemovalQueue, WorktreeStore, type RemovalStep } from "./worktrees";

const DAY = 86_400_000;

/** Just enough DOM for the palette: no browser in these tests. */
function fakeEl() {
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  return {
    innerHTML: "",
    value: "",
    placeholder: "",
    className: "",
    removed: false,
    focus() {},
    remove() {
      this.removed = true;
    },
    appendChild() {},
    querySelector: (_sel: string): unknown => null,
    addEventListener(n: string, f: (e: unknown) => void) {
      (listeners[n] ??= []).push(f);
    },
    fire(n: string, e: unknown) {
      for (const f of listeners[n] ?? []) f(e);
    },
  };
}

let input: ReturnType<typeof fakeEl>;
let list: ReturnType<typeof fakeEl>;
/** The footer's word after esc. */
let escLabel: ReturnType<typeof fakeEl> & { textContent?: string };
let rail: ReturnType<typeof fakeEl>;
let head: ReturnType<typeof fakeEl>;

const p = (path: string, daysAgo: number, worktreeOf: string | null = null): Project => ({
  path,
  name: path.split("/").pop()!,
  lastActiveMs: Date.now() - daysAgo * DAY,
  isGit: true,
  worktreeOf,
  claudeSessions: 0,
  remotes: [],
});

const st = (path: string, over: Partial<WorktreeState> = {}): WorktreeState => ({
  path,
  branch: "feat/x",
  detached: false,
  dirty: 0,
  changes: [],
  changesId: "",
  merged: true,
  contained: true,
  ahead: 0,
  base: "main",
  ignored: [],
  ...over,
});

const REPO = p("/h/desk", 0);
const DIRTY = p("/h/wt/dirty", 5, "/h/desk");
const M1 = p("/h/wt/m1", 2, "/h/desk");
const M2 = p("/h/wt/m2", 3, "/h/desk");
const OTHER = p("/h/other", 4);

interface World {
  projects: Project[];
  states: Record<string, WorktreeState>;
  running: Set<string>;
  busy: Set<string>;
  killed: string[];
  opened: string[];
  removed: [string, boolean][];
  forgotten: string[];
  loads: number;
  /** When set, the states wait for `release()`. */
  hold?: Promise<void>;
  /** When set, every removal waits for it: git is still deleting. */
  slow?: Promise<void>;
  /** The same, for one path. */
  gates: Record<string, Promise<void>>;
  steps: (RemovalStep | null)[];
  /** What the app does with the queue's news: tell the palette. */
  onRemoved?: (path: string) => void;
  onDrained?: () => void;
}

function world(): World {
  return {
    projects: [REPO, M1, M2, OTHER, DIRTY],
    states: {
      [DIRTY.path]: st(DIRTY.path, { dirty: 2, branch: "feat/dirty" }),
      [M1.path]: st(M1.path, { branch: "feat/m1" }),
      [M2.path]: st(M2.path, { branch: "chore/release-1" }),
    },
    running: new Set(),
    busy: new Set(),
    killed: [],
    opened: [],
    removed: [],
    forgotten: [],
    loads: 0,
    steps: [],
    gates: {},
  };
}

function context(w: World): PaletteContext {
  return {
    home: () => "/h",
    projects: async () => {
      w.loads++;
      return w.projects;
    },
    agents: () => [{ id: "claude", installed: true, installable: true }] as never,
    isOpen: () => false,
    isRunning: (path) => w.running.has(path),
    isAutostart: () => false,
    color: () => "#fff",
    open: (path) => void w.opened.push(path),
    toggleAutostart: () => {},
    kill: (path) => void w.killed.push(path),
    addFolder: () => {},
    newProject: () => {},
    chat: () => {},
    repos: async () => [],
    projectsDir: () => "/h",
    cloneRepo: () => {},
    worktrees: new WorktreeStore({
      states: async (paths) => {
        await w.hold;
        return paths.map((path) => w.states[path] ?? null);
      },
      size: async () => 1024,
    }),
    isBusy: (path) => w.busy.has(path) || w.running.has(path),
    opens: new ProjectOpens(),
    sizes: new ProjectSizes({ size: async () => null }),
    removals: new RemovalQueue({
      remove: async (path, expectMerged) => {
        await w.slow;
        await w.gates[path];
        w.removed.push([path, expectMerged]);
        w.projects = w.projects.filter((x) => x.path !== path);
        return { stashed: false, branch: null };
      },
      removed: (path) => {
        w.forgotten.push(path);
        w.onRemoved?.(path);
      },
      progress: (step) => {
        w.steps.push(step);
        if (!step) w.onDrained?.();
      },
      toast: (message, error) => toast(message, { kind: error ? "error" : "ok" }),
    }),
  };
}

/** Rows of the list as text, the selected one marked with ">". */
function shown(): string[] {
  return list.innerHTML
    .split('<div class="row')
    .slice(1)
    .map((html) => {
      const sel = /^[^>]*\bsel\b/.test(html);
      const text = html
        .slice(html.indexOf(">") + 1)
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      return (sel ? "> " : "") + text;
    });
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};
const key = (k: string, mod = false) => input.fire("keydown", { key: k, metaKey: mod, ctrlKey: mod, shiftKey: false, preventDefault() {} });
const down = (n: number) => {
  for (let i = 0; i < n; i++) key("ArrowDown");
};

/** A palette wired to the queue the way app.ts does it. */
function wired(w: World): Palette {
  const palette = new Palette(context(w));
  w.onRemoved = (path) => palette.dropProject(path);
  w.onDrained = () => void palette.reload();
  return palette;
}

async function opened(w: World): Promise<Palette> {
  const palette = wired(w);
  await palette.show();
  await settle();
  return palette;
}

beforeEach(() => {
  setLanguage("pl");
  input = fakeEl();
  list = fakeEl();
  rail = fakeEl();
  head = fakeEl();
  const pick = fakeEl();
  escLabel = fakeEl();
  const root = fakeEl();
  root.querySelector = (sel) =>
    sel === "input" ? input : sel === ".list" ? list : sel === ".esc-label" ? escLabel : sel === ".views-rail" ? rail : sel === ".views-head" ? head : pick;
  vi.stubGlobal("document", { createElement: () => root, body: { appendChild() {} }, documentElement: {} });
  choiceBox.mockReset();
  toast.mockReset();
});

describe("palette worktrees", () => {
  it("shows branch and meta on a worktree row and no parent label without a query", async () => {
    await opened(world());
    const rows = shown();
    expect(rows[0]).toContain("desk");
    expect(rows[1]).toContain("dirty");
    expect(rows[1]).toContain("zmiany: 2");
    expect(rows[1]).not.toContain("worktree desk");
    // Merged commits, but changes on top: not something to call done.
    expect(rows[1]).not.toContain(t("palette.tagMerged"));
  });

  it("keeps the parent label with a query", async () => {
    await opened(world());
    input.value = "m2";
    input.fire("input", {});
    const row = shown().find((r) => r.includes("m2"))!;
    expect(row).toContain("worktree desk");
    expect(shown().some((r) => r.includes(t("palette.wtFold", { n: 2 })))).toBe(false);
  });

  it("renders one group row for merged worktrees with their count and size", async () => {
    await opened(world());
    const rows = shown();
    // The repo with worktrees shows ▾ (they show), the group ▸ (folded).
    expect(rows.slice(0, 4).map((r) => r.replace(/^> /, "").split(" ")[0])).toEqual(["▾", "↳", "▸", "other"]);
    expect(rows[0]).toMatch(/^> ▾ desk/);
    expect(rows[2]).toContain(t("palette.wtFold", { n: 2 }));
    expect(rows[2]).toContain("2.0 KB");
    expect(rows.some((r) => r.includes("m1"))).toBe(false);
  });

  it("Enter on the group row expands it and keeps the palette open; Enter again folds it", async () => {
    const palette = await opened(world());
    down(2);
    key("Enter");
    expect(palette.isOpen).toBe(true);
    let rows = shown();
    expect(rows[2]).toMatch(/^> ▾/);
    expect(rows[3]).toContain("m1");
    expect(rows[4]).toContain("m2 chore/release-1");
    expect(rows[3]).toContain(t("palette.tagMerged"));
    key("Enter");
    rows = shown();
    expect(rows[2]).toMatch(/^> ▸/);
    expect(rows.some((r) => r.includes("m1"))).toBe(false);
  });

  it("a click on the group row selects it, so the next key acts on the group", async () => {
    const w = world();
    w.running.add(REPO.path);
    choiceBox.mockResolvedValue(null);
    await opened(w);
    list.fire("click", { target: { closest: () => ({ dataset: { i: "2" } }) } });
    expect(shown()[2]).toMatch(/^> ▾/);
    key("Backspace", true);
    await settle();
    // Not the main repo's session, which was selected before the click.
    expect(w.killed).toEqual([]);
    expect(choiceBox).toHaveBeenCalledTimes(1);
  });

  it("⌘⌫ on a running session kills it and removes nothing", async () => {
    const w = world();
    w.running.add(DIRTY.path);
    await opened(w);
    down(1);
    key("Backspace", true);
    await settle();
    expect(w.killed).toEqual([DIRTY.path]);
    expect(choiceBox).not.toHaveBeenCalled();
    expect(w.removed).toEqual([]);
  });

  it("⌘⌫ on an idle worktree asks, then removes with the merged flag", async () => {
    const w = world();
    w.states[DIRTY.path] = st(DIRTY.path, { merged: false, ahead: 1, ignored: [".env"] });
    choiceBox.mockResolvedValue("ok");
    await opened(w);
    down(1);
    const loads = w.loads;
    key("Backspace", true);
    await settle();
    expect(choiceBox).toHaveBeenCalledTimes(1);
    expect(choiceBox.mock.calls[0][1]).toBe(t("palette.wtRemoveOk"));
    expect(choiceBox.mock.calls[0][2]?.warning).toContain(".env");
    expect(w.removed).toEqual([[DIRTY.path, false]]);
    expect(w.forgotten).toEqual([DIRTY.path]);
    expect(w.loads).toBe(loads + 1);
    expect(shown().some((r) => r.includes("dirty"))).toBe(false);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("⌘⌫ cancelled removes nothing", async () => {
    const w = world();
    choiceBox.mockResolvedValue(null);
    await opened(w);
    down(1);
    key("Backspace", true);
    await settle();
    expect(choiceBox).toHaveBeenCalledTimes(1);
    expect(w.removed).toEqual([]);
    expect(w.forgotten).toEqual([]);
  });

  it("⌘⌫ on a busy worktree only warns", async () => {
    const w = world();
    w.busy.add(DIRTY.path);
    await opened(w);
    down(1);
    key("Backspace", true);
    await settle();
    expect(choiceBox).not.toHaveBeenCalled();
    expect(w.removed).toEqual([]);
    expect(toast).toHaveBeenCalledWith(t("palette.wtBusy"), { kind: "warn" });
  });

  it("⌘⌫ on the group row removes every worktree of the group with expectMerged true", async () => {
    const w = world();
    choiceBox.mockResolvedValue("ok");
    await opened(w);
    down(2);
    key("Backspace", true);
    await settle();
    expect(choiceBox.mock.calls[0][2]?.details).toEqual(["m1", "m2"]);
    expect(w.removed).toEqual([
      [M1.path, true],
      [M2.path, true],
    ]);
    expect(w.forgotten).toEqual([M1.path, M2.path]);
    expect(shown().some((r) => r.includes(t("palette.wtFold", { n: 2 })))).toBe(false);
  });

  it("⌘⌫ on a main repo without a session does nothing", async () => {
    const w = world();
    await opened(w);
    key("Backspace", true);
    await settle();
    expect(choiceBox).not.toHaveBeenCalled();
    expect(w.killed).toEqual([]);
    expect(w.removed).toEqual([]);
    expect(toast).not.toHaveBeenCalled();
  });

  it("keys are ignored while the confirmation is open", async () => {
    const w = world();
    let answer!: (v: "ok" | null) => void;
    choiceBox.mockReturnValue(new Promise((r) => (answer = r)));
    await opened(w);
    down(1);
    key("Backspace", true);
    await settle();
    key("ArrowDown");
    key("Backspace", true);
    expect(choiceBox).toHaveBeenCalledTimes(1);
    expect(shown()[1]).toMatch(/^> /);
    answer(null);
    await settle();
    key("ArrowDown");
    expect(shown()[2]).toMatch(/^> /);
  });

  it("the palette keeps answering keys while worktrees are being removed", async () => {
    const w = world();
    choiceBox.mockResolvedValue("ok");
    let finish!: () => void;
    w.slow = new Promise<void>((r) => (finish = r)); // git is still deleting gigabytes
    const palette = await opened(w);
    down(2);
    key("Backspace", true);
    await settle();
    expect(choiceBox).toHaveBeenCalledTimes(1);
    expect(w.steps).toEqual([{ index: 1, total: 2, name: "m1" }]);
    // The removal is not over, yet the arrows and Esc work.
    key("ArrowDown");
    expect(shown()[3]).toMatch(/^> other/);
    key("Escape");
    expect(palette.isOpen).toBe(false);
    finish();
    await settle();
    expect(w.removed.map((r) => r[0])).toEqual([M1.path, M2.path]);
  });

  it("more worktrees can be queued while the first ones are removed", async () => {
    const w = world();
    choiceBox.mockResolvedValue("ok");
    let finish!: () => void;
    w.slow = new Promise<void>((r) => (finish = r));
    await opened(w);
    down(2);
    key("Backspace", true); // the group: m1, m2
    await settle();
    key("ArrowUp"); // dirty
    w.states[DIRTY.path] = st(DIRTY.path, { merged: false, ahead: 1 });
    key("Backspace", true);
    await settle();
    expect(choiceBox).toHaveBeenCalledTimes(2);
    expect(w.steps[w.steps.length - 1]).toEqual({ index: 1, total: 3, name: "m1" });
    finish();
    await settle();
    expect(w.removed.map((r) => r[0])).toEqual([M1.path, M2.path, DIRTY.path]);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("a queued worktree is marked, is not asked about again and does not open", async () => {
    const w = world();
    w.states[DIRTY.path] = st(DIRTY.path, { merged: false, ahead: 1 });
    choiceBox.mockResolvedValue("ok");
    let finish!: () => void;
    w.slow = new Promise<void>((r) => (finish = r));
    const opens: string[] = [];
    const palette = wired(w);
    (palette as unknown as { ctx: PaletteContext }).ctx.open = (path) => void opens.push(path);
    await palette.show();
    await settle();
    down(1);
    key("Backspace", true);
    await settle();
    expect(shown()[1]).toContain(t("palette.tagRemoving"));
    key("Backspace", true);
    await settle();
    expect(choiceBox).toHaveBeenCalledTimes(1);
    key("Enter");
    await settle();
    expect(opens).toEqual([]);
    expect(palette.isOpen).toBe(true);
    expect(toast).toHaveBeenCalledWith(t("palette.wtBeingRemoved"), { kind: "warn" });
    finish();
    await settle();
  });

  it("a removed worktree leaves the list at once, before the others are done", async () => {
    const w = world();
    choiceBox.mockResolvedValue("ok");
    let finish!: () => void;
    w.gates[M2.path] = new Promise<void>((r) => (finish = r));
    await opened(w);
    down(2);
    key("Enter"); // unfold the group: m1 and m2 are rows now
    key("Backspace", true);
    await settle();
    // m1 is gone, m2 is still being deleted.
    expect(w.steps[w.steps.length - 1]).toEqual({ index: 2, total: 2, name: "m2" });
    expect(shown().some((r) => /\bm1\b/.test(r))).toBe(false);
    expect(shown().find((r) => r.includes("m2"))).toContain(t("palette.tagRemoving"));
    expect(toast).not.toHaveBeenCalled();
    finish();
    await settle();
    expect(shown().some((r) => r.includes("m2"))).toBe(false);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("selection stays on the same project when states arrive", async () => {
    const w = world();
    let release!: () => void;
    w.hold = new Promise((r) => (release = r));
    const palette = new Palette(context(w));
    await palette.show();
    // No states yet: desk, m1, m2, dirty, other.
    down(4);
    expect(shown()[4]).toMatch(/^> other/);
    release();
    await settle();
    // Now: desk, dirty, the group, other.
    expect(shown()[3]).toMatch(/^> other/);
  });

  it("does not offer to clone a repo a project already comes from, and Enter opens that project", async () => {
    const w = world();
    const dock = { ...p("/h/loading-dock", 1), remotes: [{ name: "origin", url: "git@github.com:acme/trucks.git" }] };
    w.projects = [REPO, dock];
    const ctx = context(w);
    const opened: string[] = [];
    const cloned: string[] = [];
    ctx.open = (path) => void opened.push(path);
    ctx.cloneRepo = (repo) => void cloned.push(repo.fullName);
    ctx.repos = async () => [
      { fullName: "Acme/Trucks", description: null, private: true },
      { fullName: "acme/other", description: null, private: true },
    ];
    const palette = new Palette(ctx);
    await palette.show();
    await settle();
    input.value = "trucks";
    input.fire("input", {});
    expect(shown().join("\n")).not.toContain("Acme/Trucks");
    expect(shown()[0]).toMatch(/^> loading-dock/);
    key("Enter");
    await settle();
    expect(opened).toEqual(["/h/loading-dock"]);
    expect(cloned).toEqual([]);
  });

  it("Enter on a repo name opens the project, not its fresher worktree", async () => {
    const w = world();
    const remotes = [{ name: "origin", url: "git@github.com:acme/trucks.git" }];
    const dock = { ...p("/h/loading-dock", 3), remotes };
    const feat = { ...p("/h/loading-dock.worktrees/feat", 0, "/h/loading-dock"), remotes };
    w.projects = [feat, dock];
    const ctx = context(w);
    const opened: string[] = [];
    ctx.open = (path) => void opened.push(path);
    const palette = new Palette(ctx);
    await palette.show();
    await settle();
    input.value = "trucks";
    input.fire("input", {});
    key("Enter");
    await settle();
    expect(opened).toEqual(["/h/loading-dock"]);
  });

  it("repos already on disk do not crowd out one to clone", async () => {
    const w = world();
    const mine = [1, 2, 3, 4, 5].map((i) => ({ ...p(`/h/t${i}`, i), remotes: [{ name: "origin", url: `git@github.com:acme/trucks-${i}.git` }] }));
    w.projects = mine;
    const ctx = context(w);
    ctx.repos = async () => [1, 2, 3, 4, 5, 6].map((i) => ({ fullName: `acme/trucks-${i}`, description: null, private: true }));
    const palette = new Palette(ctx);
    await palette.show();
    await settle();
    input.value = "trucks";
    input.fire("input", {});
    // GitHub rows start with the repo's full name; project rows with their folder.
    const toClone = shown().filter((r) => /^(> )?acme\//.test(r));
    expect(toClone).toHaveLength(1);
    expect(toClone[0]).toContain("acme/trucks-6");
  });

  it("counts the size of each project, without its worktrees inside it", async () => {
    const w = world();
    const inner = p("/h/desk/trees/a", 1, "/h/desk");
    w.projects = [REPO, inner, M1, OTHER];
    const ctx = context(w);
    const counted: [string, string[]][] = [];
    ctx.sizes = new ProjectSizes({ size: async (path, skip) => (counted.push([path, skip]), 1) });
    const palette = new Palette(ctx);
    await palette.show();
    await settle();
    expect(counted).toEqual([
      ["/h/desk", ["/h/desk/trees/a"]],
      ["/h/other", []],
    ]);
  });

  it("states arriving after close do not throw", async () => {
    const w = world();
    let release!: () => void;
    w.hold = new Promise((r) => (release = r));
    const palette = new Palette(context(w));
    await palette.show();
    palette.close();
    release();
    await settle();
    expect(palette.isOpen).toBe(false);
  });
});

describe("palette: marking worktrees with Shift", () => {
  /** Three worktrees of desk, each a row of its own (none merged): desk, m1, m2, dirty, other. */
  function three(): World {
    const w = world();
    w.states[M1.path] = st(M1.path, { branch: "feat/m1", merged: false, ahead: 1 });
    w.states[M2.path] = st(M2.path, { branch: "feat/m2", merged: false, ahead: 1 });
    return w;
  }
  const shift = (k: string) => input.fire("keydown", { key: k, metaKey: false, ctrlKey: false, shiftKey: true, preventDefault() {} });
  const click = (i: number, shiftKey = false) => list.fire("click", { target: { closest: () => ({ dataset: { i: String(i) } }) }, shiftKey });
  /** Indexes of the marked rows. */
  const marked = () =>
    list.innerHTML
      .split('<div class="row')
      .slice(1)
      .flatMap((html, i) => (/^[^>]*\bmarked\b/.test(html) ? [i] : []));

  it("the rows these tests walk", async () => {
    await opened(three());
    expect(shown().map((r) => r.match(/\b(desk|m1|m2|dirty|other)\b/)?.[1])).toEqual(["desk", "m1", "m2", "dirty", "other", undefined, undefined, undefined]);
  });

  it("Shift+↓ marks the worktrees from the picked row down, not the repo's own row", async () => {
    await opened(three());
    shift("ArrowDown");
    shift("ArrowDown");
    expect(marked()).toEqual([1, 2]);
    expect(shown()[2]).toMatch(/^> /);
  });

  it("Shift+↑ marks upwards, and turning back shrinks the range", async () => {
    await opened(three());
    down(3);
    shift("ArrowUp");
    shift("ArrowUp");
    expect(marked()).toEqual([1, 2, 3]);
    shift("ArrowDown");
    expect(marked()).toEqual([2, 3]);
  });

  it("Shift+↑ on the first row stays there instead of jumping to the last", async () => {
    await opened(three());
    shift("ArrowUp");
    expect(shown()[0]).toMatch(/^> /);
    expect(marked()).toEqual([]);
  });

  it("an arrow without Shift unmarks", async () => {
    await opened(three());
    shift("ArrowDown");
    shift("ArrowDown");
    key("ArrowDown");
    expect(marked()).toEqual([]);
    expect(shown()[3]).toMatch(/^> /);
  });

  it("Shift+click marks from the picked row to the clicked one and opens nothing", async () => {
    const w = three();
    const palette = await opened(w);
    down(1);
    click(3, true);
    expect(marked()).toEqual([1, 2, 3]);
    expect(shown()[3]).toMatch(/^> /);
    expect(w.opened).toEqual([]);
    expect(palette.isOpen).toBe(true);
  });

  it("another Shift+click moves the end of the range, not its start", async () => {
    await opened(three());
    down(1);
    click(3, true);
    click(2, true);
    expect(marked()).toEqual([1, 2]);
  });

  it("Shift+click and Shift+↓ extend the same range", async () => {
    await opened(three());
    down(1);
    click(2, true);
    shift("ArrowDown");
    expect(marked()).toEqual([1, 2, 3]);
  });

  it("Shift on the mouse button does not select the list's text", async () => {
    await opened(three());
    const preventDefault = vi.fn();
    list.fire("mousedown", { shiftKey: true, preventDefault });
    expect(preventDefault).toHaveBeenCalled();
  });

  it("a click without Shift opens the clicked row, as before", async () => {
    const w = three();
    await opened(w);
    down(1);
    click(2, true);
    click(4);
    expect(w.opened).toEqual([OTHER.path]);
  });

  it("Enter opens every marked worktree", async () => {
    const w = three();
    const palette = await opened(w);
    down(1);
    shift("ArrowDown");
    key("Enter");
    await settle();
    expect(w.opened).toEqual([M1.path, M2.path]);
    expect(palette.isOpen).toBe(false);
  });

  it("⌘⌫ asks once about all marked worktrees and removes them", async () => {
    const w = three();
    choiceBox.mockResolvedValue("ok");
    await opened(w);
    down(1);
    shift("ArrowDown");
    shift("ArrowDown");
    key("Backspace", true);
    await settle();
    expect(choiceBox).toHaveBeenCalledTimes(1);
    expect(choiceBox.mock.calls[0][0]).toContain(t("palette.wtRemoveMarked", { n: 3, size: " (3.0 KB)" }));
    // dirty has changes: Enter puts them in the stash.
    expect(choiceBox.mock.calls[0][1]).toBe(t("palette.wtStashOk"));
    expect(w.removed.map(([path]) => path)).toEqual([M1.path, M2.path, DIRTY.path]);
    expect(marked()).toEqual([]);
  });

  it("⌘⌫ cancelled keeps the marks", async () => {
    const w = three();
    choiceBox.mockResolvedValue(null);
    await opened(w);
    down(1);
    shift("ArrowDown");
    key("Backspace", true);
    await settle();
    expect(w.removed).toEqual([]);
    expect(marked()).toEqual([1, 2]);
  });

  it("a marked worktree with a session is left out, with a warning; the rest are asked about", async () => {
    const w = three();
    w.busy.add(M2.path);
    choiceBox.mockResolvedValue("ok");
    await opened(w);
    down(1);
    shift("ArrowDown");
    shift("ArrowDown");
    key("Backspace", true);
    await settle();
    expect(toast).toHaveBeenCalledWith(t("palette.wtBusySome", { names: "m2" }), { kind: "warn" });
    expect(choiceBox.mock.calls[0][0]).toContain(t("palette.wtRemoveMarked", { n: 2, size: " (2.0 KB)" }));
    expect(w.removed.map(([path]) => path)).toEqual([M1.path, DIRTY.path]);
  });

  it("Esc unmarks first, and closes only then", async () => {
    const palette = await opened(three());
    down(1);
    shift("ArrowDown");
    // The footer says what Esc does now.
    expect(escLabel.textContent).toBe(t("palette.unmark"));
    key("Escape");
    expect(escLabel.textContent).toBe(t("common.close"));
    expect(marked()).toEqual([]);
    expect(palette.isOpen).toBe(true);
    key("Escape");
    expect(palette.isOpen).toBe(false);
  });

  it("typing unmarks", async () => {
    await opened(three());
    down(1);
    shift("ArrowDown");
    input.value = "m";
    input.fire("input", {});
    expect(marked()).toEqual([]);
  });
});

describe("palette: ← and → fold the tree", () => {
  const arrow = (k: "ArrowLeft" | "ArrowRight", over: Record<string, boolean> = {}) => {
    const preventDefault = vi.fn();
    input.fire("keydown", { key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, preventDefault, ...over });
    return preventDefault;
  };
  /** The rows by what they are: a project, a worktree, or the group of merged ones. */
  const names = () =>
    shown().map((r) => r.match(/\b(desk|dirty|m1|m2|other)\b/)?.[1] ?? (r.includes(t("palette.wtFold", { n: 2 })) ? "[m1,m2]" : "·"));
  const TREE = ["desk", "dirty", "[m1,m2]", "other", "·", "·", "·"];

  it("← on a repo hides its worktrees, → shows them again", async () => {
    await opened(world());
    expect(names()).toEqual(TREE);
    expect(shown()[0]).toMatch(/^> ▾ desk/);
    expect(arrow("ArrowLeft")).toHaveBeenCalled();
    expect(names()).toEqual(["desk", "other", "·", "·", "·"]);
    expect(shown()[0]).toMatch(/^> ▸ desk/);
    expect(shown()[0]).toContain(t("palette.wtHidden", { n: 3 }));
    arrow("ArrowRight");
    expect(names()).toEqual(TREE);
  });

  it("← on a worktree hides its repo's worktrees and picks the repo", async () => {
    await opened(world());
    down(1);
    arrow("ArrowLeft");
    expect(names()).toEqual(["desk", "other", "·", "·", "·"]);
    expect(shown()[0]).toMatch(/^> /);
  });

  it("→ unfolds the merged group, ← folds it again", async () => {
    await opened(world());
    down(2);
    arrow("ArrowRight");
    expect(names()).toEqual(["desk", "dirty", "[m1,m2]", "m1", "m2", "other", "·", "·", "·"]);
    expect(shown()[2]).toMatch(/^> ▾/);
    arrow("ArrowLeft");
    expect(names()).toEqual(TREE);
    expect(shown()[2]).toMatch(/^> ▸/);
  });

  it("← on a merged worktree folds its group and picks the group row", async () => {
    await opened(world());
    down(2);
    arrow("ArrowRight");
    down(1);
    arrow("ArrowLeft");
    expect(names()).toEqual(TREE);
    expect(shown()[2]).toMatch(/^> ▸/);
  });

  it("← on a folded group hides the repo's worktrees", async () => {
    await opened(world());
    down(2);
    arrow("ArrowLeft");
    expect(names()).toEqual(["desk", "other", "·", "·", "·"]);
    expect(shown()[0]).toMatch(/^> /);
  });

  it("→ where there is nothing to unfold changes nothing, and types nothing", async () => {
    await opened(world());
    down(3);
    expect(arrow("ArrowRight")).toHaveBeenCalled();
    expect(names()).toEqual(TREE);
    expect(shown()[3]).toMatch(/^> /);
  });

  it("with a query, ← and → move the caret in the field instead of typing into it", async () => {
    await opened(world());
    const field = input as typeof input & { selectionStart: number; selectionEnd: number; selectionDirection: string; setSelectionRange(s: number, e: number, d: string): void };
    field.value = "desk";
    field.selectionStart = field.selectionEnd = 4;
    field.selectionDirection = "none";
    field.setSelectionRange = (s, e, d) => Object.assign(field, { selectionStart: s, selectionEnd: e, selectionDirection: d });
    input.fire("input", {});
    const before = shown();
    expect(arrow("ArrowLeft")).toHaveBeenCalled();
    expect([field.selectionStart, field.selectionEnd]).toEqual([3, 3]);
    expect(arrow("ArrowLeft", { shiftKey: true })).toHaveBeenCalled();
    expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([2, 3, "backward"]);
    expect(arrow("ArrowRight")).toHaveBeenCalled();
    expect([field.selectionStart, field.selectionEnd]).toEqual([3, 3]);
    expect(field.value).toBe("desk");
    expect(shown()).toEqual(before);
  });

  it("with a query, ← and → are left to the text", async () => {
    await opened(world());
    input.value = "d";
    input.fire("input", {});
    const before = shown();
    expect(arrow("ArrowLeft")).not.toHaveBeenCalled();
    expect(arrow("ArrowRight")).not.toHaveBeenCalled();
    expect(shown()).toEqual(before);
  });

  it("Ctrl⇧← hides every repo's worktrees and picks the repo, Ctrl⇧→ shows everything, merged groups too", async () => {
    const w = world();
    const wt = p("/h/wt/other-wt", 1, OTHER.path);
    w.projects = [...w.projects, wt];
    w.states[wt.path] = st(wt.path, { merged: false, ahead: 1 });
    await opened(w);
    down(1); // the dirty worktree of desk
    const all = { ctrlKey: true, shiftKey: true };
    expect(arrow("ArrowLeft", all)).toHaveBeenCalled();
    expect(shown().slice(0, 2).map((r) => r.replace(/ ·.*/, ""))).toEqual(["> ▸ desk", "▸ other"]);
    arrow("ArrowRight", all);
    expect(shown().map((r) => r.match(/\b(desk|dirty|m1|m2|other-wt|other)\b/)?.[1] ?? (r.includes(t("palette.wtFold", { n: 2 })) ? "[m1,m2]" : "·")).slice(0, 7)).toEqual([
      "desk",
      "dirty",
      "[m1,m2]",
      "m1",
      "m2",
      "other",
      "other-wt",
    ]);
    expect(shown()[0]).toMatch(/^> ▾ desk/);
  });

  it("with a query, Ctrl⇧← puts the worktrees found under their repo, Ctrl⇧→ and typing list them again", async () => {
    await opened(world());
    const all = { ctrlKey: true, shiftKey: true };
    input.value = "m";
    input.fire("input", {});
    expect(shown().some((r) => /\bm1\b/.test(r))).toBe(true);
    down(shown().findIndex((r) => /\bm1\b/.test(r)));
    expect(arrow("ArrowLeft", all)).toHaveBeenCalled();
    // m1 and m2 are found: desk stands for them, and is the picked row.
    expect(shown().some((r) => /\bm[12]\b/.test(r))).toBe(false);
    expect(shown().find((r) => /▸ desk/.test(r))).toMatch(/^> ▸ desk · worktree: 2/);
    arrow("ArrowRight", all);
    expect(shown().filter((r) => /\bm[12]\b/.test(r)).length).toBe(2);
    arrow("ArrowLeft", all);
    input.value = "m1";
    input.fire("input", {});
    expect(shown()[0]).toMatch(/^> m1/);
  });

  it("with a modifier key held, they do nothing to the tree", async () => {
    await opened(world());
    for (const held of ["shiftKey", "altKey", "metaKey", "ctrlKey"]) {
      expect(arrow("ArrowLeft", { [held]: true })).not.toHaveBeenCalled();
      expect(names()).toEqual(TREE);
    }
  });

  it("the next ⌘P starts with every repo open again", async () => {
    const palette = await opened(world());
    arrow("ArrowLeft");
    key("Escape");
    await palette.show();
    await settle();
    expect(names()).toEqual(TREE);
  });
});

describe("palette origin and size", () => {
  const MB = 1024 ** 2;
  /** The HTML of the row whose name starts with `name`. */
  const row = (name: string) => list.innerHTML.split('<div class="row').find((h) => h.includes(`class="name">${name}`) || h.includes(`</span> ${name}`)) ?? "";

  it("says where each project comes from, and nothing on worktree rows", async () => {
    const w = world();
    const repo = { ...REPO, remotes: [{ name: "origin", url: "git@github.com:o/r.git" }] };
    const plain = { ...p("/h/plain", 6), isGit: false };
    w.projects = [repo, M1, OTHER, plain];
    await opened(w);
    expect(row("desk")).toContain('class="origin gh"');
    expect(row("desk")).toContain(">o/r<");
    expect(row("other")).toContain('class="origin local"');
    expect(row("other")).toContain(t("palette.originLocal"));
    expect(row("plain")).toContain('class="origin none"');
    expect(row("plain")).toContain(t("palette.originNone"));
    input.value = "m1";
    input.fire("input", {});
    expect(row("m1")).toContain("worktree desk");
    expect(row("m1")).not.toContain('class="origin');
  });

  it("shows a project's size with its worktrees once its folder is counted", async () => {
    const w = world();
    w.projects = [REPO, M1, OTHER];
    const ctx = context(w);
    ctx.worktrees = new WorktreeStore({ states: async (paths) => paths.map((x) => w.states[x] ?? null), size: async () => 512 * MB });
    ctx.sizes = new ProjectSizes({ size: async (path) => (path === REPO.path ? 1024 * MB : null) });
    const palette = new Palette(ctx);
    await palette.show();
    await settle();
    const desk = row("desk");
    expect(desk).toContain(">1.5 GB</span>");
    for (const line of [
      t("palette.sizeFolder", { size: "1.0 GB" }),
      t("palette.sizeWorktrees", { n: 1, size: "512.0 MB" }),
      t("palette.sizeMerged", { n: 1, size: "512.0 MB" }),
    ]) {
      expect(desk).toContain(line);
    }
    expect(row("other")).not.toMatch(/ · \d/);
  });

  it("a worktree whose repo is not listed shows its own size", async () => {
    const w = world();
    const lone = p("/h/wt/lone", 1, "/h/gone");
    w.projects = [lone];
    await opened(w);
    expect(row("lone")).toContain(">1.0 KB</span>");
  });

  it("a size coming in does not scroll the list back to the picked row; moving does", async () => {
    const w = world();
    w.projects = [REPO, OTHER];
    const ctx = context(w);
    let answer!: (bytes: number | null) => void;
    ctx.sizes = new ProjectSizes({ size: () => new Promise<number | null>((r) => (answer = r)) });
    let scrolls = 0;
    list.querySelector = (sel: string) => (sel === ".sel" ? { scrollIntoView: () => void scrolls++ } : null);
    const palette = new Palette(ctx);
    await palette.show();
    await settle();
    scrolls = 0;
    answer(1024 * MB);
    await settle();
    expect(row("desk")).toContain(">1.0 GB</span>");
    expect(scrolls).toBe(0);
    key("ArrowDown");
    expect(scrolls).toBe(1);
  });

  it("a worktree inside the folder that its count did not leave out is not added twice", async () => {
    const w = world();
    const inner = p("/h/desk/trees/a", 0, "/h/desk");
    w.projects = [REPO, inner];
    const ctx = context(w);
    ctx.worktrees = new WorktreeStore({ states: async (paths) => paths.map((x) => w.states[x] ?? null), size: async () => 512 * MB });
    const store = { getItem: () => JSON.stringify({ [REPO.path]: { bytes: 1024 * MB, at: Date.now(), skip: [] } }), setItem: () => {} };
    // Counted before the worktree was there; the new count never ends here.
    ctx.sizes = new ProjectSizes({ size: () => new Promise<number | null>(() => {}) }, store);
    const palette = new Palette(ctx);
    await palette.show();
    await settle();
    expect(row("desk")).toContain(">1.0 GB</span>");
    expect(row("desk")).not.toContain(t("palette.sizeWorktrees", { n: 1, size: "512.0 MB" }));
  });
});

/** A click on the rail. */
const pickView = (view: string) => rail.fire("mousedown", { preventDefault() {}, target: { closest: () => ({ dataset: { view } }) } });
/** The rail as text, the picked view marked with ">". */
const views = () =>
  rail.innerHTML
    .split('<div class="view ')
    .slice(1)
    .map((html) => html.split('<div class="sep"')[0]!)
    .map((html) => (html.startsWith("on") ? "> " : "") + html.slice(html.indexOf(">") + 1).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());

describe("palette views", () => {
  it("the rail lists the views with what they hold, the picked one lit", async () => {
    const w = world();
    w.busy.add(OTHER.path);
    await opened(w);
    expect(views()[0]).toBe(`> ${t("palette.viewAll")} 5`);
    expect(views()).toContain(`${t("palette.viewActive")} 1`);
    expect(views()).toContain(`${t("palette.viewWtDirty")} 1`);
    // What cleaning up gives back, not how many there are.
    expect(views()).toContain(`${t("palette.viewWtClean")} 2.0 KB`);
    expect(views()).toContain(`${t("palette.viewLocal")} 2`);
    // No project on another host: that view is not offered.
    expect(views().some((v) => v.includes(t("palette.viewOtherRemote")))).toBe(false);
  });

  it("a view lists only its projects; a worktree without its repo's row says whose it is", async () => {
    await opened(world());
    pickView("wtClean");
    const rows = shown();
    expect(rows.slice(0, 2).map((r) => r.replace(/^> /, "").split(" ")[0])).toEqual(["m1", "m2"]);
    expect(rows[0]).toMatch(/^> m1/);
    expect(rows[0]).toContain("worktree desk");
    expect(rows.some((r) => r.includes("dirty") || r.includes("other"))).toBe(false);
    expect(head.innerHTML).toContain(t("palette.aboutWtClean"));
    expect(views().find((v) => v.startsWith(">"))).toContain(t("palette.viewWtClean"));
  });

  it("⌃Tab goes to the next view and ⌃⇧Tab back, around the ends", async () => {
    await opened(world());
    key("Tab", true);
    expect(views().find((v) => v.startsWith(">"))).toContain(t("palette.viewActive"));
    expect(shown()[0]).toBe(t("palette.viewEmpty"));
    input.fire("keydown", { key: "Tab", ctrlKey: true, shiftKey: true, preventDefault() {} });
    input.fire("keydown", { key: "Tab", ctrlKey: true, shiftKey: true, preventDefault() {} });
    expect(views().find((v) => v.startsWith(">"))).toContain(t("palette.viewNoGit"));
  });

  it("a query that nothing in the view answers looks in all projects and says so", async () => {
    await opened(world());
    pickView("wtClean");
    input.value = "other";
    input.fire("input", {});
    const rows = shown();
    expect(rows[0]).toBe(t("palette.viewFellBack", { view: t("palette.viewWtClean") }));
    expect(rows[1]).toMatch(/^> other/);
    // A query the view does answer stays in the view.
    input.value = "m";
    input.fire("input", {});
    expect(shown().filter((r) => /\bm[12]\b/.test(r)).length).toBe(2);
    expect(shown().some((r) => r.includes("dirty"))).toBe(false);
  });

  it("the view stays for the next ⌘P", async () => {
    const palette = await opened(world());
    pickView("wtDirty");
    key("Escape");
    expect(palette.isOpen).toBe(false);
    await palette.show();
    await settle();
    expect(views().find((v) => v.startsWith(">"))).toContain(t("palette.viewWtDirty"));
    expect(shown()[0]).toMatch(/^> dirty/);
  });

  it("Enter counts the open, a worktree's for its repo, and “Frequent” lists by it", async () => {
    const w = world();
    const ctx = context(w);
    const openedPaths: string[] = [];
    ctx.open = (path) => void openedPaths.push(path);
    const palette = new Palette(ctx);
    await palette.show();
    await settle();
    pickView("frequent");
    expect(shown()[0]).toBe(t("palette.viewEmptyFrequent"));
    pickView("all");
    // A new ⌘P is a new field: the fake one would keep the old one's listeners.
    const again = async () => {
      input = fakeEl();
      await palette.show();
      await settle();
    };
    down(1); // the dirty worktree of desk
    key("Enter");
    await again();
    down(3); // other
    key("Enter");
    await again();
    down(3);
    key("Enter");
    expect(openedPaths).toEqual([DIRTY.path, OTHER.path, OTHER.path]);
    await again();
    pickView("frequent");
    const rows = shown();
    expect(rows[0]).toMatch(/^> other/);
    expect(rows[0]).toContain("2×");
    expect(rows[1]).toMatch(/^desk/);
    expect(rows[1]).toContain("1×");
    expect(rows.some((r) => r.includes("dirty"))).toBe(false);
  });

  it("Ctrl⇧Del in a worktree view asks about every merged worktree listed, then removes them", async () => {
    const w = world();
    choiceBox.mockResolvedValue("ok");
    await opened(w);
    pickView("wt");
    expect(head.innerHTML).toContain(t("palette.wtRemoveAllKey", { n: 2 }));
    input.fire("keydown", { key: "Delete", ctrlKey: true, shiftKey: true, preventDefault() {} });
    await settle();
    expect(choiceBox).toHaveBeenCalledTimes(1);
    expect(choiceBox.mock.calls[0][0]).toBe(t("palette.wtRemoveListed", { n: 2, size: " (2.0 KB)" }));
    expect(choiceBox.mock.calls[0][2]?.details).toEqual(["desk: m1", "desk: m2"]);
    // Never the one with changes, nor one somebody works in.
    expect(w.removed).toEqual([
      [M1.path, true],
      [M2.path, true],
    ]);
  });

  it("Ctrl⇧Del leaves a merged worktree in use alone and removes nothing outside the worktree views", async () => {
    const w = world();
    w.busy.add(M1.path);
    w.busy.add(M2.path);
    choiceBox.mockResolvedValue("ok");
    await opened(w);
    input.fire("keydown", { key: "Delete", ctrlKey: true, shiftKey: true, preventDefault() {} });
    pickView("wt");
    input.fire("keydown", { key: "Delete", ctrlKey: true, shiftKey: true, preventDefault() {} });
    await settle();
    expect(choiceBox).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][0]).toBe(t("palette.wtNoneMerged"));
    expect(w.removed).toEqual([]);
  });
});

describe("changedRows", () => {
  it("names the rows whose HTML changed, or none to patch when the count changed", () => {
    expect(changedRows(["a", "b", "c"], ["a", "B", "c"])).toEqual([1]);
    expect(changedRows(["a", "b"], ["a", "b"])).toEqual([]);
    expect(changedRows(["a", "b"], ["a", "b", "c"])).toBeNull();
    expect(changedRows([], ["a"])).toBeNull();
  });
});
