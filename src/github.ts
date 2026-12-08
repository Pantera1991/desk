// GitHub repos offered in the project palette and the new project dialog, and
// the GitHub section of Options (gh installed, logged in, what ⌘P can clone).
// Plain data and HTML, tested without a window; settings.ts does the asking.
import type { GithubLoginCode, GithubRepo, GithubStatus } from "./api";
import { t, tn } from "./i18n";
import { escapeHtml } from "./notices";
import type { Platform } from "./platform";

/** The part after `owner/`: the default folder name. */
export function repoName(repo: GithubRepo): string {
  return repo.fullName.slice(repo.fullName.indexOf("/") + 1);
}

/** Repos whose `owner/name` contains every word of the query; name prefixes
 * first, otherwise GitHub's order (most recently pushed). */
export function matchRepos(repos: GithubRepo[], query: string, limit = 6): GithubRepo[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits = repos.filter((r) => words.every((w) => r.fullName.toLowerCase().includes(w)));
  const prefix = (r: GithubRepo) => (repoName(r).toLowerCase().startsWith(words[0]!) ? 0 : 1);
  return hits
    .map((r, i) => ({ r, i }))
    .sort((a, b) => prefix(a.r) - prefix(b.r) || a.i - b.i)
    .slice(0, limit)
    .map(({ r }) => r);
}

/** Index of the repo called exactly `name` (the part after `owner/`, any case); -1: none. */
export function exactRepo(repos: GithubRepo[], name: string): number {
  const n = name.trim().toLowerCase();
  return n ? repos.findIndex((r) => repoName(r).toLowerCase() === n) : -1;
}

/** How many repos each owner (account or organization) has, most first. */
export function repoOwners(repos: GithubRepo[]): { owner: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of repos) {
    const owner = r.fullName.slice(0, r.fullName.indexOf("/"));
    counts.set(owner, (counts.get(owner) ?? 0) + 1);
  }
  return [...counts]
    .map(([owner, count]) => ({ owner, count }))
    .sort((a, b) => b.count - a.count || a.owner.localeCompare(b.owner));
}

/** What the GitHub section of Options knows. */
export interface GithubView {
  /** null: still asking gh. */
  status: GithubStatus | null;
  /** What ⌘P offers to clone; null: not fetched (yet). */
  repos: GithubRepo[] | null;
  reposError: string | null;
  /** A browser login waiting for its code to be typed on GitHub. */
  login: GithubLoginCode | null;
  /** Asking gh for a login code. */
  starting: boolean;
  /** Why the last login did not finish. */
  loginError: string | null;
}

export const GITHUB_IDLE: GithubView = { status: null, repos: null, reposError: null, login: null, starting: false, loginError: null };

/** How to get gh on this system. */
function installHint(platform: Platform): string {
  return platform === "mac" ? "brew install gh" : platform === "windows" ? "winget install GitHub.cli" : "https://cli.github.com";
}

/** The owners line: "meble-makarowski (39), alpin32k (12)", the rest as "+3". */
function ownersText(repos: GithubRepo[], shown = 4): string {
  const owners = repoOwners(repos);
  const list = owners
    .slice(0, shown)
    .map((o) => `${escapeHtml(o.owner)} (${o.count})`)
    .join(", ");
  return owners.length > shown ? `${list} +${owners.length - shown}` : list;
}

/** The section's lines; its buttons are data-k gh-check, gh-login, gh-open and gh-cancel. */
export function githubHtml(v: GithubView, platform: Platform): string {
  const s = v.status;
  const lines: string[] = [];
  if (!s) {
    lines.push(`<span class="dim">${t("settings.checking")}</span>`);
  } else if (!s.version) {
    lines.push(
      s.error
        ? `<span class="error">${escapeHtml(s.error)}</span>`
        : `<span class="error">${t("settings.githubMissing")}</span> <span class="dim">${t("settings.githubInstall", {
            cmd: `<code>${escapeHtml(installHint(platform))}</code>`,
          })}</span>`,
    );
  } else if (s.login) {
    lines.push(`<span class="gh-ok">${t("settings.githubLoggedIn", { version: escapeHtml(s.version), login: escapeHtml(s.login) })}</span>`);
    lines.push(
      v.reposError
        ? `<span class="error">${t("settings.githubReposFailed", { err: escapeHtml(v.reposError) })}</span>`
        : !v.repos
          ? `<span class="dim">${t("newProject.loadingRepos")}</span>`
          : v.repos.length
            ? `<span class="dim">${tn("settings.githubRepos", v.repos.length)} ${ownersText(v.repos)}</span>`
            : `<span class="dim">${t("settings.githubNoRepos")}</span>`,
    );
  } else if (s.loggedOut) {
    lines.push(`<span class="error">${t("settings.githubLoggedOut", { version: escapeHtml(s.version) })}</span>`);
  } else {
    lines.push(`<span class="error">${t("settings.githubFailed", { version: escapeHtml(s.version), err: escapeHtml(s.error ?? "") })}</span>`);
  }
  if (v.login) {
    lines.push(
      `<span>${t("settings.githubCode", { code: `<b class="gh-code">${escapeHtml(v.login.code)}</b>` })}</span>`,
      `<button data-k="gh-open">${t("settings.githubOpenPage")}</button><button data-k="gh-cancel">${t("common.cancel")}</button> <span class="dim">${t("settings.githubWaiting")}</span>`,
    );
  } else {
    // No gh: logging in waits until it is installed.
    const login = s?.version
      ? `<button data-k="gh-login" ${v.starting ? "disabled" : ""}>${
          v.starting ? t("settings.githubStarting") : t(s.login ? "settings.githubRelogin" : "settings.githubConnect")
        }</button>`
      : "";
    lines.push(`<button data-k="gh-check" ${s ? "" : "disabled"}>${t("settings.checkNow")}</button>${login}`);
  }
  if (v.loginError) lines.push(`<span class="error">${t("settings.githubLoginFailed", { err: escapeHtml(v.loginError) })}</span>`);
  return lines.map((l) => `<div class="line">${l}</div>`).join("");
}
