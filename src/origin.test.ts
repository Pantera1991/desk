import { describe, expect, it } from "vitest";
import type { Project, Remote } from "./api";
import { t } from "./i18n";
import { mainRemote, originView, parseRemote, remoteText, repoKeys } from "./origin";

const project = (over: Partial<Project> = {}): Project => ({
  path: "/home/me/x",
  name: "x",
  lastActiveMs: 0,
  isGit: true,
  worktreeOf: null,
  claudeSessions: 0,
  remotes: [],
  ...over,
});
const r = (name: string, url: string): Remote => ({ name, url });

describe("parseRemote", () => {
  it("reads GitHub addresses in every form git takes", () => {
    for (const url of [
      "https://github.com/o/r.git",
      "https://github.com/o/r",
      "git@github.com:o/r.git",
      "ssh://git@github.com:22/o/r",
      "https://user:tok@github.com/o/r/",
      "git://github.com/o/r.git",
    ]) {
      expect(parseRemote(url), url).toEqual({ host: "github.com", path: "o/r" });
    }
  });

  it("keeps subgroups and lowercases only the host", () => {
    expect(parseRemote("https://GitLab.com/Group/Sub/Repo.git")).toEqual({ host: "gitlab.com", path: "Group/Sub/Repo" });
  });

  it("is null for folders and drive paths", () => {
    for (const url of ["/srv/git/r.git", "../r", "file:///srv/git/r.git", "C:\\repos\\r", "C:/repos/r", ""]) {
      expect(parseRemote(url), url).toBeNull();
    }
  });
});

describe("remoteText", () => {
  it("shows host/path of a known address, without a login", () => {
    expect(remoteText("https://user:tok@github.com/o/r.git")).toBe("github.com/o/r");
  });

  it("drops the login and password of an address it cannot read", () => {
    const text = remoteText("https://user:tok@example.com/");
    expect(text).not.toContain("tok");
    expect(text).not.toContain("user");
    expect(remoteText("/srv/git/r.git")).toBe("/srv/git/r.git");
  });
});

describe("mainRemote and repoKeys", () => {
  it("takes origin, else the first remote", () => {
    expect(mainRemote([r("upstream", "a"), r("origin", "b")])?.name).toBe("origin");
    expect(mainRemote([r("upstream", "a")])?.name).toBe("upstream");
    expect(mainRemote([])).toBeUndefined();
  });

  it("names every GitHub remote as lowercase owner/repo", () => {
    const keys = repoKeys([r("origin", "git@github.com:Owner/Repo.git"), r("upstream", "https://github.com/u/r"), r("x", "https://gitlab.com/g/r")]);
    expect(keys).toEqual(["owner/repo", "u/r"]);
  });
});

describe("originView", () => {
  it("says a folder has no git", () => {
    expect(originView(project({ isGit: false }))).toEqual({ kind: "none", text: t("palette.originNone"), title: t("palette.originNoneTitle") });
  });

  it("says a repo with no remote is only local", () => {
    expect(originView(project())).toEqual({ kind: "local", text: t("palette.originLocal"), title: t("palette.originLocalTitle") });
  });

  it("names the GitHub repo and lists every remote in the title", () => {
    const v = originView(project({ remotes: [r("origin", "git@github.com:o/r.git"), r("upstream", "https://github.com/u/r.git")] }));
    expect(v.kind).toBe("gh");
    expect(v.text).toBe("o/r");
    expect(v.title.split("\n")).toEqual(["origin  github.com/o/r", "upstream  github.com/u/r"]);
  });

  it("names the host of a repo outside GitHub", () => {
    const v = originView(project({ remotes: [r("origin", "https://gitlab.com/g/r.git")] }));
    expect(v).toMatchObject({ kind: "other", text: "gitlab.com/g/r" });
  });

  it("never shows a token kept in the address", () => {
    const v = originView(project({ remotes: [r("origin", "https://x:ghp_secret@example.com/")] }));
    expect(v.text + v.title).not.toContain("ghp_secret");
  });
});
