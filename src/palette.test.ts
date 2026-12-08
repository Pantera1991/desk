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
import { Palette, type PaletteContext } from "./palette";
import { WorktreeStore } from "./worktrees";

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

const p = (path: string, daysAgo: number, worktreeOf: string | null = null): Project => ({
  path,
  name: path.split("/").pop()!,
  lastActiveMs: Date.now() - daysAgo * DAY,
  isGit: true,
  worktreeOf,
  claudeSessions: 0,
});

const st = (path: string, over: Partial<WorktreeState> = {}): WorktreeState => ({
  path,
  branch: "feat/x",
  detached: false,
  dirty: 0,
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
  removed: [string, boolean][];
  forgotten: string[];
  loads: number;
  /** When set, the states wait for `release()`. */
  hold?: Promise<void>;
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
    removed: [],
    forgotten: [],
    loads: 0,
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
    open: () => {},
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
    removeWorktree: async (path, expectMerged) => {
      w.removed.push([path, expectMerged]);
      w.projects = w.projects.filter((x) => x.path !== path);
    },
    forgetProject: (path) => void w.forgotten.push(path),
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

async function opened(w: World): Promise<Palette> {
  const palette = new Palette(context(w));
  await palette.show();
  await settle();
  return palette;
}

beforeEach(() => {
  setLanguage("pl");
  input = fakeEl();
  list = fakeEl();
  const pick = fakeEl();
  const root = fakeEl();
  root.querySelector = (sel) => (sel === "input" ? input : sel === ".list" ? list : pick);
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
    expect(rows.slice(0, 4).map((r) => r.replace(/^> /, "").split(" ")[0])).toEqual(["desk", "↳", "▸", "other"]);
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
    expect(rows[4]).toContain("m2 · chore/release-1");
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
