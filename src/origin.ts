// Where a project comes from: its git remotes, read by discovery.rs from the
// repo's config, shown in the ⌘P row and used to find a project by its repo.
import type { Project, Remote } from "./api";
import { t } from "./i18n";

/** A remote's host and the repo's path on it ("owner/repo", subgroups kept). */
export interface RepoRef {
  host: string;
  path: string;
}

export interface OriginView {
  /** gh: a GitHub repo; other: another host or a folder; local: git with no remote; none: no git. */
  kind: "gh" | "other" | "local" | "none";
  text: string;
  /** Every remote on its own line, or what the kind means. */
  title: string;
}

/** `scheme://[login@]host[:port]/path`; the login runs to the last `@` before the path, so a password with an `@` in it is cut off whole. */
const URL_FORM = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/]*@)?([^/:]+)(?::\d+)?\/(.+)$/i;
/** `[login@]host:path` (scp-like), not a drive letter and not `host:/path`. */
const SCP_FORM = /^(?:[^@/]+@)?([^/:\\]{2,}):(?!\/)(.+)$/;

/** Host and repo path of a remote address; null for a folder or what is not an address. */
export function parseRemote(url: string): RepoRef | null {
  const m = URL_FORM.exec(url.trim()) ?? SCP_FORM.exec(url.trim());
  if (!m) return null;
  const path = m[2]!.replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/\.git$/, "").replace(/^\/+/, "");
  return path ? { host: m[1]!.toLowerCase(), path } : null;
}

/**
 * `host/owner/repo`, or the address without its query and without everything
 * from `scheme://` to its last `@` (a login and a password, even a malformed one).
 */
export function remoteText(url: string): string {
  const ref = parseRemote(url);
  return ref ? `${ref.host}/${ref.path}` : url.replace(/[?#].*$/, "").replace(/^([a-z][a-z0-9+.-]*:\/\/).*@/i, "$1");
}

/** github.com, also over SSH on port 443 (ssh.github.com). */
function isGithub(host: string): boolean {
  return host === "github.com" || host.endsWith(".github.com");
}

/** The remote a project comes from: `origin`, else the first one. */
export function mainRemote(remotes: Remote[]): Remote | undefined {
  return remotes.find((r) => r.name === "origin") ?? remotes[0];
}

/**
 * "owner/repo" in lowercase of every remote, to match GitHub's list: any host,
 * since an SSH alias (`git@github-work:o/r`) names GitHub under another name.
 */
export function repoKeys(remotes: Remote[]): string[] {
  return remotes
    .map((r) => parseRemote(r.url)?.path.toLowerCase())
    .filter((path): path is string => !!path && path.split("/").length === 2);
}

/** What the ⌘P row says about where a project comes from. */
export function originView(p: Project): OriginView {
  if (!p.isGit) return { kind: "none", text: t("palette.originNone"), title: t("palette.originNoneTitle") };
  const main = mainRemote(p.remotes);
  if (!main) return { kind: "local", text: t("palette.originLocal"), title: t("palette.originLocalTitle") };
  const title = p.remotes.map((r) => `${r.name}  ${remoteText(r.url)}`).join("\n");
  const ref = parseRemote(main.url);
  if (ref && isGithub(ref.host)) return { kind: "gh", text: ref.path, title };
  return { kind: "other", text: remoteText(main.url), title };
}
