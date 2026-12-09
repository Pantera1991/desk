import { describe, expect, it } from "vitest";
import type { PushPreview } from "./api";
import { t } from "./i18n";
import { canSubmit, chosenTags, filesFor, listRows, pushTarget } from "./push-box";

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
  it("needs commits, a new branch or tags", () => {
    expect(canSubmit(preview({ commits: [] }), "none")).toBe(false);
    expect(canSubmit(preview({ commits: [] }), "all")).toBe(true);
    expect(canSubmit(preview(), "none")).toBe(true);
  });
  it("lets a new branch without commits be published", () => {
    expect(canSubmit(preview({ commits: [], total: 0, files: [], newBranch: true }), "none")).toBe(true);
  });
});

describe("listRows", () => {
  it("shows the branch row and the commits", () => {
    const html = listRows(preview());
    expect(html).toContain('data-sel="branch"');
    expect(html).toContain('data-sel="1"');
    expect(html).not.toContain("push-new");
  });
  it("shows a new branch without commits with its badge", () => {
    const html = listRows(preview({ commits: [], total: 0, files: [], newBranch: true }));
    expect(html).toContain('data-sel="branch"');
    expect(html).toContain(`push-new">${t("gitWin.pushNew")}`);
    expect(html).not.toContain(t("gitWin.pushNothing"));
  });
  it("says there is nothing to push only when nothing is sent", () => {
    const html = listRows(preview({ commits: [], total: 0, files: [] }));
    expect(html).not.toContain("data-sel");
    expect(html).toContain(t("gitWin.pushNothing"));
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
