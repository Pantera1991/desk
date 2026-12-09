import { describe, expect, it } from "vitest";
import type { Commit, GitRef, RepoRefs } from "./api";
import type { GraphRow } from "./git-graph";
import { branchTree } from "./git-refs";
import {
  canPush,
  edgePath,
  graphWidth,
  laneX,
  listChange,
  menuItems,
  offersPushInTerminal,
  pageState,
  rowSvg,
  ROW_H,
  tipOf,
  treeRows,
} from "./git-view";
import { t } from "./i18n";

function local(short: string, target: string): GitRef {
  return { name: `refs/heads/${short}`, short, kind: "local", remote: null, target, upstream: null };
}
function remote(rem: string, short: string, target: string): GitRef {
  return { name: `refs/remotes/${rem}/${short}`, short: `${rem}/${short}`, kind: "remote", remote: rem, target, upstream: null };
}
function repo(head: string | null, refs: GitRef[], headCommit: string | null = "c2c2c2c2c2"): RepoRefs {
  return { head, headCommit, refs, merging: false };
}
const commit = (hash: string): Commit => ({ hash, parents: [], author: "a", time: 0, subject: hash });

const sample = repo("dev", [
  local("dev", "c2"),
  local("master", "c1"),
  remote("origin", "master", "c1"),
  remote("origin", "feat/x", "c4"),
  remote("backup", "master", "c1"),
]);

describe("graph geometry", () => {
  it("puts lane centres 14 px apart and sizes the column to the widest row", () => {
    expect(laneX(0)).toBe(11);
    expect(laneX(2)).toBe(39);
    const rows: GraphRow[] = [
      { lane: 0, color: 0, merge: false, up: [], down: [{ from: 0, to: 2, color: 2 }] },
      { lane: 1, color: 1, merge: false, up: [], down: [] },
    ];
    expect(graphWidth(rows)).toBe(50);
    expect(graphWidth([])).toBe(22);
  });

  it("runs up edges from the top to the centre and down edges from the centre to the bottom", () => {
    expect(edgePath({ from: 1, to: 1, color: 0 }, "up")).toBe("M25 0L25 11");
    expect(edgePath({ from: 1, to: 1, color: 0 }, "down")).toBe("M25 11L25 22");
    expect(edgePath({ from: 2, to: 0, color: 0 }, "up")).toBe("M39 0C39 5.5 11 5.5 11 11");
    expect(edgePath({ from: 0, to: 1, color: 0 }, "down")).toBe("M11 11C11 16.5 25 16.5 25 22");
    expect(ROW_H).toBe(22);
  });
});

describe("rowSvg", () => {
  it("draws each edge in its lane color and a filled dot", () => {
    const svg = rowSvg({
      lane: 1,
      color: 3,
      merge: false,
      up: [{ from: 1, to: 1, color: 3 }],
      down: [
        { from: 1, to: 1, color: 3 },
        { from: 0, to: 0, color: 5 },
      ],
    });
    expect(svg).toMatch(/^<svg [^>]*width="36" height="22"/);
    expect(svg).toContain('<path d="M25 0L25 11" style="stroke:var(--lane-3)"/>');
    expect(svg).toContain('<path d="M11 11L11 22" style="stroke:var(--lane-5)"/>');
    expect(svg).toContain('<circle cx="25" cy="11" r="3.5" style="fill:var(--lane-3)"/>');
  });

  it("draws a merge commit as a ring", () => {
    const svg = rowSvg({ lane: 0, color: 2, merge: true, up: [], down: [] });
    expect(svg).toContain('<circle cx="11" cy="11" r="3.5" class="ring" style="stroke:var(--lane-2)"/>');
    expect(svg).not.toContain("fill:var(--lane-2)");
  });
});

describe("treeRows", () => {
  const tree = branchTree(sample);

  it("lists HEAD, the local branches and each remote's branches, all open", () => {
    const rows = treeRows(tree, new Set());
    expect(rows.map((r) => [r.kind, r.label, r.depth])).toEqual([
      ["branch", t("gitWin.head"), 0],
      ["group", t("gitWin.local"), 0],
      ["branch", "master", 1],
      ["branch", "dev", 1],
      ["group", t("gitWin.remote"), 0],
      ["group", "backup", 1],
      ["branch", "master", 2],
      ["group", "origin", 1],
      ["branch", "feat/x", 2],
      ["branch", "master", 2],
    ]);
    expect(rows[0]).toMatchObject({ ref: "HEAD", current: false });
    expect(rows[3]).toMatchObject({ ref: "refs/heads/dev", current: true, favorite: false });
    expect(rows[2]).toMatchObject({ favorite: true });
    expect(rows[1]).toMatchObject({ key: "local", open: true });
  });

  it("hides what a folded group holds", () => {
    const keys = (folded: string[]) =>
      treeRows(tree, new Set(folded)).map((r) => (r.kind === "group" ? `${r.key}${r.open ? "" : "+"}` : r.ref));
    expect(keys(["local", "remote/backup"])).toEqual([
      "HEAD",
      "local+",
      "remote",
      "remote/backup+",
      "remote/origin",
      "refs/remotes/origin/feat/x",
      "refs/remotes/origin/master",
    ]);
    expect(keys(["remote"])).toEqual(["HEAD", "local", "refs/heads/master", "refs/heads/dev", "remote+"]);
  });

  it("names a detached HEAD by its hash and leaves Remote out without remotes", () => {
    const rows = treeRows(branchTree(repo(null, [local("dev", "c2")], "abcdef0123")), new Set());
    expect(rows.map((r) => r.label)).toEqual([t("gitWin.headDetached", { hash: "abcdef0" }), t("gitWin.local"), "dev"]);
  });
});

describe("tipOf", () => {
  it("finds the commit a branch or HEAD points at", () => {
    expect(tipOf("HEAD", sample)).toBe("c2c2c2c2c2");
    expect(tipOf("refs/remotes/origin/feat/x", sample)).toBe("c4");
    expect(tipOf("refs/heads/nope", sample)).toBeNull();
  });
});

describe("menuItems", () => {
  it("names the actions with the branches they work on", () => {
    expect(menuItems("refs/remotes/origin/feat/x", sample)).toEqual([
      { action: "checkout", label: t("gitWin.checkout") },
      { action: "merge", label: t("gitWin.merge", { from: "origin/feat/x", into: "dev" }) },
    ]);
    expect(menuItems("HEAD", sample)).toEqual([
      { action: "newBranch", label: t("gitWin.newBranch", { from: "dev" }) },
      { action: "push", label: t("gitWin.push") },
    ]);
  });

  it("starts a new branch from a detached HEAD's short hash", () => {
    expect(menuItems("HEAD", repo(null, [], "abcdef0123"))).toEqual([
      { action: "newBranch", label: t("gitWin.newBranch", { from: "abcdef0" }) },
    ]);
  });
});

describe("listChange", () => {
  const refs = repo("dev", []);
  const first = [commit("a"), commit("b")];

  it("keeps the list when nothing changed and appends a next page", () => {
    expect(listChange({ refs, commits: first }, { refs, commits: first })).toBe("same");
    expect(listChange({ refs, commits: first }, { refs, commits: [...first, commit("c")] })).toBe("append");
  });

  it("redraws for new refs, a new log or the first draw", () => {
    expect(listChange(null, { refs, commits: first })).toBe("full");
    expect(listChange({ refs, commits: first }, { refs: repo("dev", []), commits: first })).toBe("full");
    expect(listChange({ refs, commits: first }, { refs, commits: [commit("a"), commit("b"), commit("c")] })).toBe("full");
    expect(listChange({ refs, commits: [] }, { refs, commits: first })).toBe("full");
  });
});

describe("offersPushInTerminal", () => {
  it("only for a push that failed needing a terminal", () => {
    expect(offersPushInTerminal({ ok: false, terminal: true, action: "push" })).toBe(true);
    expect(offersPushInTerminal({ ok: false, terminal: true, action: "fetch" })).toBe(false);
    expect(offersPushInTerminal({ ok: false, terminal: false, action: "push" })).toBe(false);
    expect(offersPushInTerminal({ ok: false, terminal: true, action: null })).toBe(false);
    expect(offersPushInTerminal(null)).toBe(false);
  });
});

describe("canPush", () => {
  const base = { project: "/p", refs: sample, error: null, running: null };
  it("needs a repository on a branch with nothing running", () => {
    expect(canPush(base)).toBe(true);
    expect(canPush({ ...base, refs: repo(null, []) })).toBe(false);
    expect(canPush({ ...base, running: "fetch" })).toBe(false);
    expect(canPush({ ...base, refs: null, error: "fatal: not a git repository" })).toBe(false);
  });
});

describe("pageState", () => {
  it("tells no project, not a repository, still loading and a repository apart", () => {
    expect(pageState({ project: null, refs: null, error: null })).toBe("noProject");
    expect(pageState({ project: "/p", refs: null, error: "fatal: not a git repository" })).toBe("notRepo");
    expect(pageState({ project: "/p", refs: null, error: null })).toBe("loading");
    expect(pageState({ project: "/p", refs: sample, error: "later page failed" })).toBe("repo");
  });
});
