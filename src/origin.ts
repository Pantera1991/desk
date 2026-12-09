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

/** `scheme://[login@]host[:port]/path` */
const URL_FORM = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.+)$/i;
/** `[login@]host:path` (scp-like), not a drive letter and not `host:/path`. */
const SCP_FORM = /^(?:[^@/]+@)?([^/:\\]{2,}):(?!\/)(.+)$/;

/** Host and repo path of a remote address; null for a folder or what is not an address. */
export function parseRemote(url: string): RepoRef | null {
  const m = URL_FORM.exec(url.trim()) ?? SCP_FORM.exec(url.trim());
  if (!m) return null;
  const path = m[2]!.replace(/\/+$/, "").replace(/\.git$/, "").replace(/^\/+/, "");
  return path ? { host: m[1]!.toLowerCase(), path } : null;
}

/** `host/owner/repo`, or the address as it is without a login and password. */
export function remoteText(url: string): string {
  const ref = parseRemote(url);
  return ref ? `${ref.host}/${ref.path}` : url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, "$1");
}

/** The remote a project comes from: `origin`, else the first one. */
export function mainRemote(remotes: Remote[]): Remote | undefined {
  return remotes.find((r) => r.name === "origin") ?? remotes[0];
}

/** "owner/repo" in lowercase of every GitHub remote, to match GitHub's list. */
export function repoKeys(remotes: Remote[]): string[] {
  return remotes
    .map((r) => parseRemote(r.url))
    .filter((ref): ref is RepoRef => ref?.host === "github.com")
    .map((ref) => ref.path.toLowerCase());
}

/** What the ⌘P row says about where a project comes from. */
export function originView(p: Project): OriginView {
  if (!p.isGit) return { kind: "none", text: t("palette.originNone"), title: t("palette.originNoneTitle") };
  const main = mainRemote(p.remotes);
  if (!main) return { kind: "local", text: t("palette.originLocal"), title: t("palette.originLocalTitle") };
  const title = p.remotes.map((r) => `${r.name}  ${remoteText(r.url)}`).join("\n");
  const ref = parseRemote(main.url);
  if (ref?.host === "github.com") return { kind: "gh", text: ref.path, title };
  return { kind: "other", text: remoteText(main.url), title };
}
