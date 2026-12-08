import { beforeEach, describe, expect, it } from "vitest";
import type { GithubRepo, GithubStatus } from "./api";
import { GITHUB_IDLE, exactRepo, githubHtml, matchRepos, repoName, repoOwners, type GithubView } from "./github";
import { setLanguage } from "./i18n";

const repo = (fullName: string): GithubRepo => ({ fullName, description: null, private: false });
const names = (list: GithubRepo[]) => list.map((r) => r.fullName);

describe("matchRepos", () => {
  const repos = ["acme/crm", "me/desk", "knehrybecki/desk", "acme/desk-site", "me/notes"].map(repo);

  it("puts name prefixes first and keeps GitHub's order otherwise", () => {
    expect(names(matchRepos(repos, "desk"))).toEqual(["me/desk", "knehrybecki/desk", "acme/desk-site"]);
    expect(names(matchRepos(repos, "site"))).toEqual(["acme/desk-site"]);
  });

  it("matches the owner too, every word, ignoring case", () => {
    expect(names(matchRepos(repos, "ACME"))).toEqual(["acme/crm", "acme/desk-site"]);
    expect(names(matchRepos(repos, "me desk"))).toEqual(["me/desk", "acme/desk-site"]);
  });

  it("shows nothing for an empty query and respects the limit", () => {
    expect(matchRepos(repos, "  ")).toEqual([]);
    expect(matchRepos(repos, "e", 2)).toHaveLength(2);
  });
});

describe("repoName", () => {
  it("drops the owner", () => {
    expect(repoName(repo("knehrybecki/desk"))).toBe("desk");
  });
});

describe("exactRepo", () => {
  const repos = ["acme/desk-site", "me/desk", "knehrybecki/desk"].map(repo);

  it("finds the repo called exactly that, whoever owns it, ignoring case and spaces", () => {
    expect(exactRepo(repos, "desk")).toBe(1);
    expect(exactRepo(repos, "  DESK-Site ")).toBe(0);
  });

  it("does not take a part of a name, the owner, or nothing", () => {
    expect(exactRepo(repos, "des")).toBe(-1);
    expect(exactRepo(repos, "acme")).toBe(-1);
    expect(exactRepo(repos, "me/desk")).toBe(-1);
    expect(exactRepo(repos, " ")).toBe(-1);
  });
});

describe("repoOwners", () => {
  it("counts each owner's repos, most first, ties by name", () => {
    const repos = ["org/a", "me/x", "org/b", "zed/q", "org/c", "me/y"].map(repo);
    expect(repoOwners(repos)).toEqual([
      { owner: "org", count: 3 },
      { owner: "me", count: 2 },
      { owner: "zed", count: 1 },
    ]);
    expect(repoOwners([])).toEqual([]);
  });
});

describe("githubHtml", () => {
  beforeEach(() => setLanguage("pl"));
  const status = (s: Partial<GithubStatus>): GithubStatus => ({ version: "2.103.3", login: null, loggedOut: false, error: null, ...s });
  const view = (v: Partial<GithubView>): GithubView => ({ ...GITHUB_IDLE, ...v });
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

  it("says it is checking, with the check button off", () => {
    const html = githubHtml(GITHUB_IDLE, "mac");
    expect(text(html)).toContain("sprawdzam");
    expect(html).toContain('data-k="gh-check" disabled');
    expect(html).not.toContain("gh-login");
  });

  it("without gh: how to install it here, and no login button", () => {
    const missing = view({ status: status({ version: null }) });
    expect(text(githubHtml(missing, "mac"))).toContain("brew install gh");
    expect(text(githubHtml(missing, "windows"))).toContain("winget install GitHub.cli");
    expect(githubHtml(missing, "mac")).not.toContain("gh-login");
  });

  it("logged out: offers to connect", () => {
    const html = githubHtml(view({ status: status({ loggedOut: true }) }), "mac");
    expect(text(html)).toContain("nie jest zalogowany");
    expect(html).toMatch(/data-k="gh-login"\s*>Połącz z GitHubem/);
  });

  it("logged in: the account, then how many repos ⌘P sees per owner", () => {
    const ok = view({ status: status({ login: "alpin32k" }) });
    expect(text(githubHtml(ok, "mac"))).toContain("konto alpin32k");
    expect(text(githubHtml(ok, "mac"))).toContain("wczytuję repozytoria");
    const repos = ["meble-makarowski/dev-me-cz", "meble-makarowski/crm", "alpin32k/desk"].map(repo);
    expect(text(githubHtml({ ...ok, repos }, "mac"))).toContain("widzi 3 repozytoria: meble-makarowski (2), alpin32k (1)");
    expect(text(githubHtml({ ...ok, repos: [] }, "mac"))).toContain("nie widzi żadnego repozytorium");
    expect(text(githubHtml({ ...ok, reposError: "HTTP 502" }, "mac"))).toContain("Nie udało się pobrać repozytoriów: HTTP 502");
    expect(githubHtml(ok, "mac")).toContain("Zaloguj ponownie");
  });

  it("past four owners the rest is a count", () => {
    const repos = ["a/1", "b/1", "c/1", "d/1", "e/1", "f/1"].map(repo);
    expect(text(githubHtml(view({ status: status({ login: "me" }), repos }), "mac"))).toContain("a (1), b (1), c (1), d (1) +2");
  });

  it("while a login waits: the code, open again and cancel, no other buttons", () => {
    const html = githubHtml(view({ status: status({ loggedOut: true }), login: { id: 1, code: "AB12-CD34", url: "https://github.com/login/device" } }), "mac");
    expect(text(html)).toContain("Kod AB12-CD34 jest w schowku");
    expect(html).toContain('data-k="gh-open"');
    expect(html).toContain('data-k="gh-cancel"');
    expect(html).not.toContain('data-k="gh-login"');
  });

  it("escapes what gh and GitHub say", () => {
    const html = githubHtml(view({ status: status({ error: "<img src=x>" }) }), "mac");
    expect(html).not.toContain("<img");
    expect(githubHtml(view({ status: status({ loggedOut: true }), loginError: "<b>x</b>" }), "mac")).not.toContain("<b>x</b>");
  });
});
