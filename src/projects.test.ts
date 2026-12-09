import { describe, expect, it } from "vitest";
import type { Project, WorktreeState } from "./api";
import { ago, colorIndex, FOLD_QUIET_MS, foldable, fuzzyScore, pickColor, PROJECT_COLORS, projectColor, rows, shortPath, type FoldOptions } from "./projects";

const p = (path: string, lastActiveMs: number, worktreeOf: string | null = null): Project => ({
  path,
  name: path.split("/").pop()!,
  lastActiveMs,
  isGit: true,
  worktreeOf,
  claudeSessions: 0,
  remotes: [],
});

const projects = [
  p("/h/mm-crm", 300),
  p("/h/gamer", 200),
  p("/h/mm-crm-wt/avatar-badge", 250, "/h/mm-crm"),
  p("/h/shopmm-frontend", 100),
  p("/h/shopmm-frontend-faq", 90, "/h/shopmm-frontend"),
  p("/h/orphan-wt", 400, "/h/not-listed"),
];

describe("rows rolled up", () => {
  const fold = (rolled: boolean): FoldOptions => ({ state: () => undefined, busy: () => false, expanded: new Set(), rolled, now: 1000 });

  it("with a query, worktrees that answer it go under their repo's row, also when the repo's name does not", () => {
    const flat = rows(projects, "faq", fold(false)).map((r) => r.project.name);
    expect(flat).toContain("shopmm-frontend-faq");
    const rolled = rows(projects, "faq", fold(true));
    expect(rolled.map((r) => r.project.name)).toEqual(["shopmm-frontend"]);
    expect(rolled[0]).toMatchObject({ worktrees: 1, collapsed: true });
    // A worktree whose repo is not listed stays a row of its own.
    expect(rows(projects, "orphan", fold(true)).map((r) => r.project.name)).toEqual(["orphan-wt"]);
  });

  it("without a query it changes nothing", () => {
    expect(rows(projects, "", fold(true))).toEqual(rows(projects, "", fold(false)));
  });
});

describe("fuzzyScore", () => {
  it("prefers substring, then subsequence, rejects non-matches", () => {
    expect(fuzzyScore("crm", "mm-crm")).toBeGreaterThan(fuzzyScore("mcm", "mm-crm"));
    expect(fuzzyScore("mcm", "mm-crm")).toBeGreaterThanOrEqual(0);
    expect(fuzzyScore("xyz", "mm-crm")).toBe(-1);
    expect(fuzzyScore("", "x")).toBe(0);
  });
});

describe("rows", () => {
  it("groups worktrees under their main repo when there is no query", () => {
    expect(rows(projects, "").map((r) => [r.project.name, r.parent?.name])).toEqual([
      ["mm-crm", undefined],
      ["avatar-badge", "mm-crm"],
      ["gamer", undefined],
      ["shopmm-frontend", undefined],
      ["shopmm-frontend-faq", "shopmm-frontend"],
      ["orphan-wt", undefined],
    ]);
  });

  it("ranks matches and finds worktrees by parent name", () => {
    const names = rows(projects, "crm").map((r) => r.project.name);
    expect(names[0]).toBe("mm-crm");
    expect(names).toContain("avatar-badge");
    expect(names).not.toContain("gamer");
  });

  it("finds a project by the repo it was cloned from, after one called that", () => {
    const dock = { ...p("/h/loading-dock", 5), remotes: [{ name: "origin", url: "git@github.com:acme/trucks.git" }] };
    const trucks = p("/h/trucks", 1);
    expect(rows([dock, trucks], "trucks").map((r) => r.project.name)).toEqual(["trucks", "loading-dock"]);
    expect(rows([dock], "acme/tru").map((r) => r.project.name)).toEqual(["loading-dock"]);
  });

  it("a repo name puts the project before its worktrees, however fresh they are", () => {
    const remotes = [{ name: "origin", url: "git@github.com:acme/trucks.git" }];
    const dock = { ...p("/h/loading-dock", 5), remotes };
    const feat = { ...p("/h/loading-dock.worktrees/feat", 50, "/h/loading-dock"), remotes };
    expect(rows([dock, feat], "trucks").map((r) => r.project.name)[0]).toBe("loading-dock");
  });
});

describe("folding merged worktrees", () => {
  const NOW = 100 * FOLD_QUIET_MS;
  const DAY = FOLD_QUIET_MS;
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
  const repo = p("/h/desk", NOW);
  const dirty = p("/h/wt/dirty", NOW - 5 * DAY, "/h/desk");
  const m1 = p("/h/wt/m1", NOW - 2 * DAY, "/h/desk");
  const m2 = p("/h/wt/m2", NOW - 3 * DAY, "/h/desk");
  const other = p("/h/other", NOW - 4 * DAY);
  const all = [repo, m1, m2, other, dirty];
  const states: Record<string, WorktreeState> = {
    [dirty.path]: st(dirty.path, { dirty: 2 }),
    [m1.path]: st(m1.path),
    [m2.path]: st(m2.path),
  };
  const opts = (over: Partial<FoldOptions> = {}): FoldOptions => ({
    state: (path) => states[path],
    busy: () => false,
    expanded: new Set(),
    now: NOW,
    ...over,
  });
  const shape = (list: Project[], o: FoldOptions, query = "") =>
    rows(list, query, o).map((r) => (r.fold ? `[${r.fold.map((f) => f.name).join(",")}]${r.expanded ? "+" : ""}` : r.project.name));

  it("folds merged, clean, quiet worktrees into one row after the others", () => {
    const got = rows(all, "", opts());
    expect(shape(all, opts())).toEqual(["desk", "dirty", "[m1,m2]", "other"]);
    const group = got[2];
    expect(group.project).toBe(m1);
    expect(group.parent).toBe(repo);
    expect(group.expanded).toBeFalsy();
    expect(got[1].state?.dirty).toBe(2);
  });

  it("a collapsed repo keeps its row, says how many worktrees it hides, and hides them", () => {
    const got = rows(all, "", opts({ collapsed: new Set([repo.path]) }));
    expect(got.map((r) => r.project.name)).toEqual(["desk", "other"]);
    expect(got[0]).toMatchObject({ worktrees: 3, collapsed: true });
  });

  it("an open repo counts its worktrees too; a repo without any counts none", () => {
    const got = rows(all, "", opts());
    expect(got[0]).toMatchObject({ worktrees: 3, collapsed: false });
    expect(got[3].worktrees).toBeUndefined();
  });

  it("puts the newest worktree first in the group whatever the input order", () => {
    expect(shape([repo, m2, m1], opts())).toEqual(["desk", "[m1,m2]"]);
  });

  it("folds a single merged worktree too", () => {
    expect(shape([repo, m1], opts())).toEqual(["desk", "[m1]"]);
  });

  it("does not fold a busy worktree", () => {
    const o = opts({ busy: (path) => path === m1.path });
    expect(shape(all, o)).toEqual(["desk", "m1", "dirty", "[m2]", "other"]);
    expect(rows(all, "", o)[1].state?.merged).toBe(true);
  });

  it("does not fold a worktree active in the last 24 h", () => {
    const fresh = p("/h/wt/fresh", NOW - FOLD_QUIET_MS + 1, "/h/desk");
    const edge = p("/h/wt/edge", NOW - FOLD_QUIET_MS, "/h/desk");
    const o = opts({ state: (path) => st(path) });
    expect(shape([repo, fresh, edge], o)).toEqual(["desk", "fresh", "[edge]"]);
    expect(foldable(fresh, o)).toBe(false);
    expect(foldable(edge, o)).toBe(true);
  });

  it("does not fold dirty, unmerged or stateless worktrees", () => {
    const o = opts({
      state: (path) => (path === m1.path ? st(path, { merged: false, ahead: 1 }) : path === m2.path ? undefined : states[path]),
    });
    expect(shape(all, o)).toEqual(["desk", "m1", "m2", "dirty", "other"]);
  });

  it("an expanded group is followed by its worktrees", () => {
    const o = opts({ expanded: new Set([repo.path]) });
    expect(shape(all, o)).toEqual(["desk", "dirty", "[m1,m2]+", "m1", "m2", "other"]);
    const got = rows(all, "", o);
    expect(got[3].parent).toBe(repo);
    expect(got[3].state?.merged).toBe(true);
  });

  it("a query never folds", () => {
    const got = rows(all, "m", opts());
    expect(got.some((r) => r.fold)).toBe(false);
    expect(got.find((r) => r.project === m1)?.state?.merged).toBe(true);
    expect(got.find((r) => r.project === repo)?.state).toBeUndefined();
  });

  it("rows without fold options are unchanged", () => {
    expect(rows(all, "").map((r) => [r.project.name, r.parent?.name, r.fold, r.state])).toEqual([
      ["desk", undefined, undefined, undefined],
      ["m1", "desk", undefined, undefined],
      ["m2", "desk", undefined, undefined],
      ["dirty", "desk", undefined, undefined],
      ["other", undefined, undefined, undefined],
    ]);
  });
});

describe("formatting", () => {
  it("shortens home and formats age", () => {
    expect(shortPath("/Users/k/a", "/Users/k")).toBe("~/a");
    expect(shortPath("/Users/kx/a", "/Users/k")).toBe("/Users/kx/a");
    // Options' footer: the settings file where it really is, on each system.
    expect(shortPath("/home/u/.local/share/desk/layout.json", "/home/u")).toBe("~/.local/share/desk/layout.json");
    expect(shortPath("/Users/k/Library/Application Support/desk/layout.json", "/Users/k")).toBe("~/Library/Application Support/desk/layout.json");
    expect(shortPath("C:\\Users\\k\\AppData\\Roaming\\desk\\layout.json", "C:\\Users\\k")).toBe("~\\AppData\\Roaming\\desk\\layout.json");
    expect(ago(0)).toBe("");
    expect(ago(1000, 1000 + 2 * 3600_000)).toBe("2h");
    expect(ago(1000, 1000 + 3 * 86400_000)).toBe("3d");
  });
});

describe("project colors", () => {
  it("are stable, in range and overridable", () => {
    const i = colorIndex("/Users/k/mm-crm");
    expect(i).toBe(colorIndex("/Users/k/mm-crm"));
    expect(i).toBeGreaterThanOrEqual(0);
    expect(i).toBeLessThan(PROJECT_COLORS.length);
    expect(projectColor("/x", { "/x": 2 })).toBe(PROJECT_COLORS[2]);
    expect(projectColor("/x", { "/x": PROJECT_COLORS.length + 1 })).toBe(PROJECT_COLORS[1]);
  });

  it("gives open tiles different colors and keeps saved ones", () => {
    const taken: number[] = [];
    for (let n = 0; n < PROJECT_COLORS.length; n++) taken.push(pickColor(`/p/${n}`, {}, taken));
    expect(new Set(taken).size).toBe(PROJECT_COLORS.length);
    expect(pickColor("/a", {}, [])).toBe(colorIndex("/a"));
    expect(pickColor("/a", { "/a": 4 }, [4])).toBe(4);
    expect(pickColor("/a", {}, [colorIndex("/a")])).toBe((colorIndex("/a") + 1) % PROJECT_COLORS.length);
  });
});
