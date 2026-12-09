import { describe, expect, it } from "vitest";
import type { PushPreview } from "./api";
import { canSubmit, chosenTags, filesFor, pushTarget } from "./push-box";

function preview(over: Partial<PushPreview> = {}): PushPreview {
  return {
    branch: "dev",
    remote: "origin",
    remoteBranch: "dev",
    newBranch: false,
    commits: [
      { hash: "a1", subject: "one", author: "x", time: 1, files: [{ path: "a.ts", status: "added" }] },
      { hash: "b2", subject: "two", author: "x", time: 2, files: [{ path: "b.ts", status: "modified" }] },
    ],
    total: 2,
    files: [
      { path: "a.ts", status: "added" },
      { path: "b.ts", status: "modified" },
    ],
    ...over,
  };
}

describe("pushTarget", () => {
  it("joins branch, remote and remote branch", () => {
    expect(pushTarget(preview())).toBe("dev → origin : dev");
  });
  it("keeps slashes", () => {
    expect(pushTarget(preview({ branch: "feat/x", remote: "my/fork", remoteBranch: "feat/x" }))).toBe("feat/x → my/fork : feat/x");
  });
});

describe("chosenTags", () => {
  it("is none when unchecked", () => {
    expect(chosenTags(false, "follow")).toBe("none");
  });
  it("is the choice when checked", () => {
    expect(chosenTags(true, "follow")).toBe("follow");
    expect(chosenTags(true, "all")).toBe("all");
  });
});

describe("canSubmit", () => {
  it("needs commits or tags", () => {
    expect(canSubmit(preview({ commits: [] }), "none")).toBe(false);
    expect(canSubmit(preview({ commits: [] }), "all")).toBe(true);
    expect(canSubmit(preview(), "none")).toBe(true);
  });
});

describe("filesFor", () => {
  it("gives the branch files or a commit's files", () => {
    const p = preview();
    expect(filesFor(p, "branch")).toBe(p.files);
    expect(filesFor(p, 1)).toBe(p.commits[1].files);
  });
  it("gives nothing for a missing commit", () => {
    expect(filesFor(preview(), 9)).toEqual([]);
  });
});
