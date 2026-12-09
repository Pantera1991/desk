import { describe, expect, it } from "vitest";
import type { GitRef, RepoRefs } from "./api";
import { branchTree, commitDate, gitFailure, labelsByCommit, menuFor } from "./git-refs";

function local(short: string, target: string): GitRef {
  return { name: `refs/heads/${short}`, short, kind: "local", remote: null, target, upstream: null };
}
function remote(rem: string, short: string, target: string): GitRef {
  return { name: `refs/remotes/${rem}/${short}`, short: `${rem}/${short}`, kind: "remote", remote: rem, target, upstream: null };
}
function tag(short: string, target: string): GitRef {
  return { name: `refs/tags/${short}`, short, kind: "tag", remote: null, target, upstream: null };
}
function repo(head: string | null, refs: GitRef[], headCommit: string | null = "aaa1111222"): RepoRefs {
  return { head, headCommit, refs, merging: false };
}

const sample = repo("dev", [
  local("zeta", "c3"),
  local("dev", "c2"),
  local("master", "c1"),
  remote("origin", "master", "c1"),
  remote("origin", "feat/x", "c4"),
  remote("backup", "master", "c1"),
  tag("v1", "c1"),
]);

describe("branchTree", () => {
  it("groups local and per-remote branches with master starred", () => {
    const t = branchTree(sample);
    expect(t.head).toEqual({ label: "dev", detached: false });
    expect(t.local.map((b) => [b.label, b.favorite, b.current])).toEqual([
      ["master", true, false],
      ["dev", false, true],
      ["zeta", false, false],
    ]);
    expect(t.local[0].ref).toBe("refs/heads/master");
    expect(t.remotes.map((r) => r.name)).toEqual(["backup", "origin"]);
    expect(t.remotes[1].branches.map((b) => b.label)).toEqual(["feat/x", "master"]);
    expect(t.remotes[1].branches[0].ref).toBe("refs/remotes/origin/feat/x");
  });

  it("labels a detached head with the short hash, an empty repo with nothing", () => {
    expect(branchTree(repo(null, [], "abcdef0123456")).head).toEqual({ label: "abcdef0", detached: true });
    expect(branchTree(repo(null, [], null)).head).toEqual({ label: "", detached: true });
  });
});

describe("menuFor", () => {
  it("on the current branch offers new branch and push only", () => {
    expect(menuFor("refs/heads/dev", sample)).toEqual(["newBranch", "push"]);
    expect(menuFor("HEAD", sample)).toEqual(["newBranch", "push"]);
  });

  it("on another local branch offers checkout and merge", () => {
    expect(menuFor("refs/heads/zeta", sample)).toEqual(["checkout", "merge"]);
  });

  it("on a remote branch offers checkout and merge, never push", () => {
    expect(menuFor("refs/remotes/origin/master", sample)).toEqual(["checkout", "merge"]);
  });

  it("on a detached HEAD offers new branch but not push", () => {
    const d = repo(null, [local("dev", "c2")]);
    expect(menuFor("HEAD", d)).toEqual(["newBranch"]);
    expect(menuFor("refs/heads/dev", d)).toEqual(["checkout"]);
  });

  it("gives tags and unknown refs no menu", () => {
    expect(menuFor("refs/tags/v1", sample)).toEqual([]);
    expect(menuFor("refs/heads/nope", sample)).toEqual([]);
  });
});

describe("labelsByCommit", () => {
  it("joins a branch and its remote twin", () => {
    const m = labelsByCommit(repo("master", [local("master", "c1"), remote("origin", "master", "c1")]));
    expect(m.get("c1")).toEqual([{ text: "origin & master", current: true, kind: "local" }]);
  });

  it("keeps other refs apart and tags as tags", () => {
    const m = labelsByCommit(sample);
    expect(m.get("c1")).toEqual([
      { text: "origin & master", current: false, kind: "local" },
      { text: "backup/master", current: false, kind: "remote" },
      { text: "v1", current: false, kind: "tag" },
    ]);
    expect(m.get("c2")).toEqual([{ text: "dev", current: true, kind: "local" }]);
    expect(m.get("c4")).toEqual([{ text: "origin/feat/x", current: false, kind: "remote" }]);
  });
});

describe("commitDate", () => {
  it("is zero padded in local time", () => {
    expect(commitDate(new Date(2026, 0, 5, 7, 4).getTime() / 1000)).toBe("05.01.2026, 07:04");
    expect(commitDate(new Date(2026, 10, 19, 21, 16).getTime() / 1000)).toBe("19.11.2026, 21:16");
  });
});

describe("gitFailure", () => {
  it("accepts a plain string, an action object and anything else", () => {
    expect(gitFailure("boom")).toEqual({ message: "boom", terminal: false });
    expect(gitFailure({ message: "no", terminal: true })).toEqual({ message: "no", terminal: true });
    expect(gitFailure(new Error("x"))).toEqual({ message: "Error: x", terminal: false });
  });
});
