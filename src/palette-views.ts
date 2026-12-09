// The views of the ⌘P palette, on its left rail: which projects each one
// shows, in what order, and the number beside its name.
import type { Project, WorktreeState } from "./api";
import type { MessageKey } from "./i18n";
import { originView } from "./origin";
import { rank, rows, type FoldOptions, type Row } from "./projects";

export type ViewId = "all" | "active" | "frequent" | "autostart" | "wt" | "wtDirty" | "wtClean" | "gh" | "other" | "local" | "none";

export interface ViewDef {
  id: ViewId;
  label: MessageKey;
  /** What the view holds, above its list. */
  about: MessageKey;
  /** The rail's heading this view stands under. */
  section?: MessageKey;
  /** Left out of the rail while it holds nothing. */
  optional?: boolean;
}

export const VIEWS: ViewDef[] = [
  { id: "all", label: "palette.viewAll", about: "palette.aboutAll" },
  { id: "active", label: "palette.viewActive", about: "palette.aboutActive" },
  { id: "frequent", label: "palette.viewFrequent", about: "palette.aboutFrequent" },
  { id: "autostart", label: "palette.viewAutostart", about: "palette.aboutAutostart" },
  { id: "wt", label: "palette.viewAll", about: "palette.aboutWt", section: "palette.sectionWorktrees" },
  { id: "wtDirty", label: "palette.viewWtDirty", about: "palette.aboutWtDirty", section: "palette.sectionWorktrees" },
  { id: "wtClean", label: "palette.viewWtClean", about: "palette.aboutWtClean", section: "palette.sectionWorktrees" },
  { id: "gh", label: "palette.viewGithub", about: "palette.aboutGithub", section: "palette.sectionOrigin" },
  { id: "other", label: "palette.viewOtherRemote", about: "palette.aboutOtherRemote", section: "palette.sectionOrigin", optional: true },
  { id: "local", label: "palette.viewLocal", about: "palette.aboutLocal", section: "palette.sectionOrigin" },
  { id: "none", label: "palette.viewNoGit", about: "palette.aboutNoGit", section: "palette.sectionOrigin" },
];

/** What the views ask about a project. */
export interface ViewFacts {
  /** An open tile or a running session of any agent in this path. */
  busy: (path: string) => boolean;
  /** Starts with the app, for the agent picked in the palette. */
  autostart: (path: string) => boolean;
  state: (path: string) => WorktreeState | undefined;
  /** Size of a worktree, once counted. */
  size: (path: string) => number | undefined;
  /** Opens from ⌘P in the last 30 days; a worktree's go to its repo. */
  opens: (path: string) => number;
}

/** Merged, clean and not in use: removing it loses nothing. */
export function removable(p: Project, f: Pick<ViewFacts, "busy" | "state">): boolean {
  const s = f.state(p.path);
  return !!p.worktreeOf && !!s && s.merged && s.dirty === 0 && !f.busy(p.path);
}

export function inView(view: ViewId, p: Project, f: ViewFacts): boolean {
  switch (view) {
    case "all":
      return true;
    case "active":
      return f.busy(p.path);
    case "frequent":
      return !p.worktreeOf && f.opens(p.path) > 0;
    case "autostart":
      return f.autostart(p.path);
    case "wt":
      return !!p.worktreeOf;
    case "wtDirty":
      return !!p.worktreeOf && (f.state(p.path)?.dirty ?? 0) > 0;
    case "wtClean":
      return removable(p, f);
    default:
      return !p.worktreeOf && originView(p).kind === view;
  }
}

/**
 * The rows of a view. "All" is the list as it always was (repos with their
 * worktrees, the merged ones folded). The others, without a query: a repo in
 * the view is followed by its worktrees in the view, and a worktree whose
 * repo is not in the view stands where the repo would, marked `loose`.
 * "Frequent" goes by opens and "to clean up" by size, biggest first.
 * With a query: the view's best matches first.
 */
export function viewRows(view: ViewId, projects: Project[], query: string, fold: FoldOptions, f: ViewFacts): Row[] {
  if (view === "all") return rows(projects, query, fold);
  const byPath = new Map(projects.map((p) => [p.path, p]));
  const parentOf = (p: Project) => (p.worktreeOf ? byPath.get(p.worktreeOf) : undefined);
  const held = projects.filter((p) => inView(view, p, f));
  const row = (p: Project, loose: boolean): Row => {
    const parent = parentOf(p);
    return { project: p, parent, score: 0, state: parent && f.state(p.path), loose: !!parent && loose };
  };

  const q = query.trim();
  if (q) {
    return held
      .map((p) => ({ ...row(p, false), score: rank(q, p, parentOf(p)) }))
      .filter((r) => r.score >= 0)
      .sort((a, b) => b.score - a.score || b.project.lastActiveMs - a.project.lastActiveMs);
  }
  if (view === "frequent") {
    return [...held].sort((a, b) => f.opens(b.path) - f.opens(a.path) || b.lastActiveMs - a.lastActiveMs).map((p) => row(p, true));
  }
  if (view === "wtClean") {
    return [...held].sort((a, b) => (f.size(b.path) ?? -1) - (f.size(a.path) ?? -1) || b.lastActiveMs - a.lastActiveMs).map((p) => row(p, true));
  }
  const inHeld = new Set(held);
  const out: Row[] = [];
  for (const p of projects) {
    if (parentOf(p)) continue;
    const shown = inHeld.has(p);
    if (shown) out.push(row(p, false));
    for (const c of held) if (parentOf(c) === p) out.push(row(c, !shown));
  }
  return out;
}

export interface ViewCount {
  n: number;
  /** "To clean up": what its worktrees take, once any is counted. */
  bytes?: number;
}

/** How many projects each view holds, whatever is typed. */
export function viewCounts(projects: Project[], f: ViewFacts): Record<ViewId, ViewCount> {
  const out = {} as Record<ViewId, ViewCount>;
  for (const v of VIEWS) out[v.id] = { n: projects.filter((p) => inView(v.id, p, f)).length };
  const sizes = projects.filter((p) => inView("wtClean", p, f)).flatMap((p) => f.size(p.path) ?? []);
  if (sizes.length) out.wtClean.bytes = sizes.reduce((a, b) => a + b, 0);
  return out;
}

/** The view after `view` on the rail (before it with `back`), around the ends; `shown` are the views on the rail. */
export function nextView(view: ViewId, shown: ViewId[], back = false): ViewId {
  const i = shown.indexOf(view);
  if (i < 0) return shown[0] ?? "all";
  return shown[(i + (back ? shown.length - 1 : 1)) % shown.length]!;
}
