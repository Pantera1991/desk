import { describe, expect, it } from "vitest";
import type { Project, WorktreeState } from "./api";
import { inView, nextView, removable, viewCounts, viewRows, VIEWS, type ViewFacts, type ViewId } from "./palette-views";
import type { FoldOptions } from "./projects";

const p = (path: string, lastActiveMs: number, worktreeOf: string | null = null, over: Partial<Project> = {}): Project => ({
  path,
  name: path.split("/").pop()!,
  lastActiveMs,
  isGit: true,
  worktreeOf,
  claudeSessions: 0,
  remotes: [],
  ...over,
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

const github = [{ name: "origin", url: "git@github.com:me/crm.git" }];
const CRM = p("/h/crm", 500, null, { remotes: github });
const CRM_DIRTY = p("/h/wt/crm-dirty", 480, "/h/crm", { remotes: github });
const CRM_DONE = p("/h/wt/crm-done", 470, "/h/crm", { remotes: github });
const SHOP = p("/h/shop", 400, null, { remotes: [{ name: "origin", url: "https://gitlab.example.com/me/shop.git" }] });
const SHOP_DONE = p("/h/wt/shop-done", 390, "/h/shop");
const NOTES = p("/h/notes", 300, null, { isGit: false });
const LOCAL = p("/h/local", 200);
const all = [CRM, CRM_DIRTY, CRM_DONE, SHOP, SHOP_DONE, NOTES, LOCAL];

const states: Record<string, WorktreeState> = {
  [CRM_DIRTY.path]: st(CRM_DIRTY.path, { dirty: 3, merged: false, ahead: 1 }),
  [CRM_DONE.path]: st(CRM_DONE.path),
  [SHOP_DONE.path]: st(SHOP_DONE.path),
};

function facts(over: Partial<ViewFacts> = {}): ViewFacts {
  return {
    busy: () => false,
    autostart: () => false,
    state: (path) => states[path],
    size: () => undefined,
    opens: () => 0,
    ...over,
  };
}

const fold = (f: ViewFacts): FoldOptions => ({ state: f.state, busy: f.busy, expanded: new Set(), now: 1000 });
const names = (view: ViewId, f: ViewFacts, query = "") => viewRows(view, all, query, fold(f), f).map((r) => (r.loose ? "~" : r.parent ? "↳" : "") + r.project.name);

describe("inView", () => {
  it("active: whatever has a tile or a session, worktrees too", () => {
    const f = facts({ busy: (path) => path === CRM_DIRTY.path || path === SHOP.path });
    expect(all.filter((x) => inView("active", x, f))).toEqual([CRM_DIRTY, SHOP]);
  });

  it("to clean up: merged, clean and not in use", () => {
    expect(all.filter((x) => removable(x, facts()))).toEqual([CRM_DONE, SHOP_DONE]);
    expect(removable(CRM_DONE, facts({ busy: () => true }))).toBe(false);
    // Not known yet: not offered for removal.
    expect(removable(CRM_DONE, facts({ state: () => undefined }))).toBe(false);
    expect(removable(CRM, facts({ state: () => st(CRM.path) }))).toBe(false);
  });

  it("origin views hold projects, not their worktrees", () => {
    const f = facts();
    expect(all.filter((x) => inView("gh", x, f))).toEqual([CRM]);
    expect(all.filter((x) => inView("other", x, f))).toEqual([SHOP]);
    expect(all.filter((x) => inView("local", x, f))).toEqual([LOCAL]);
    expect(all.filter((x) => inView("none", x, f))).toEqual([NOTES]);
  });
});

describe("viewRows", () => {
  it("all: the list as it was, merged worktrees folded", () => {
    const rows = viewRows("all", all, "", fold(facts()), facts());
    expect(rows.map((r) => r.project.name)).toEqual(["crm", "crm-dirty", "crm-done", "shop", "shop-done", "notes", "local"]);
  });

  it("a repo in the view is followed by its worktrees in the view; without it they are loose", () => {
    const f = facts({ busy: (path) => [CRM.path, CRM_DIRTY.path, SHOP_DONE.path].includes(path) });
    expect(names("active", f)).toEqual(["crm", "↳crm-dirty", "~shop-done"]);
    expect(names("wt", facts())).toEqual(["~crm-dirty", "~crm-done", "~shop-done"]);
    expect(names("wtDirty", facts())).toEqual(["~crm-dirty"]);
  });

  it("frequent: projects by opens, then by what was used last", () => {
    const opens: Record<string, number> = { [SHOP.path]: 9, [CRM.path]: 2, [LOCAL.path]: 2 };
    expect(names("frequent", facts({ opens: (path) => opens[path] ?? 0 }))).toEqual(["shop", "crm", "local"]);
  });

  it("to clean up: biggest first, the uncounted last", () => {
    const sizes: Record<string, number> = { [SHOP_DONE.path]: 900 };
    expect(names("wtClean", facts({ size: (path) => sizes[path] }))).toEqual(["~shop-done", "~crm-done"]);
  });

  it("a query looks only in the view, by name, repo and path", () => {
    expect(names("wtClean", facts(), "done")).toEqual(["↳crm-done", "↳shop-done"]);
    expect(names("wtClean", facts(), "shop")).toEqual(["↳shop-done"]);
    expect(names("wtClean", facts(), "notes")).toEqual([]);
  });
});

describe("viewCounts", () => {
  it("counts each view and sums what cleaning up gives back", () => {
    const counts = viewCounts(all, facts({ size: (path) => (path === CRM_DONE.path ? 2048 : undefined) }));
    expect(counts.all.n).toBe(7);
    expect(counts.wt.n).toBe(3);
    expect(counts.wtClean).toEqual({ n: 2, bytes: 2048 });
    expect(counts.frequent).toEqual({ n: 0 });
    expect(viewCounts(all, facts()).wtClean).toEqual({ n: 2 });
  });
});

describe("nextView", () => {
  it("goes round the rail both ways", () => {
    const ids = VIEWS.filter((v) => !v.optional).map((v) => v.id);
    expect(nextView("all", ids)).toBe("active");
    expect(nextView("all", ids, true)).toBe("none");
    expect(nextView("none", ids)).toBe("all");
    // A view that left the rail: back to the first.
    expect(nextView("other", ids)).toBe("all");
  });
});
