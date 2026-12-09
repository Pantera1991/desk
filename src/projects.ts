// Palette list: fuzzy matching and worktrees grouped under their main repo.
import type { Project, WorktreeState } from "./api";
import { parseRemote } from "./origin";

export interface Row {
  project: Project;
  /** Main repo this worktree belongs to, when shown under it. */
  parent?: Project;
  score: number;
  /** Known state of a worktree row. */
  state?: WorktreeState;
  /** A group row: the foldable worktrees of `parent`, newest first; `project` is the newest of them. */
  fold?: Project[];
  /** The group is expanded: its worktrees follow as ordinary rows. */
  expanded?: boolean;
  /** A worktree listed without its repo's row above it: the row says whose it is. */
  loose?: boolean;
  /** A main repo's row without a query: how many worktrees it has (none: left out). */
  worktrees?: number;
  /** Its worktrees are hidden (← in the palette). */
  collapsed?: boolean;
}

/** A merged worktree left alone this long is folded into its repo's group row. */
export const FOLD_QUIET_MS = 86_400_000;

export interface FoldOptions {
  state: (path: string) => WorktreeState | undefined;
  /** An open tile or a running session of any agent in this path. */
  busy: (path: string) => boolean;
  /** Parent paths whose group is expanded. */
  expanded: Set<string>;
  /** Repos whose worktrees are hidden, group row too. */
  collapsed?: Set<string>;
  /** With a query: worktrees that answer it go under their repo's row (⌘← in the palette). */
  rolled?: boolean;
  now: number;
}

/**
 * Nothing left to do in this worktree: merged, clean, not in use and quiet
 * for a day. The day keeps a just-created worktree (HEAD still equal to its
 * base) and sessions started outside desk out of the group.
 */
export function foldable(p: Project, o: FoldOptions): boolean {
  const s = o.state(p.path);
  return !!s && s.merged && s.dirty === 0 && !o.busy(p.path) && o.now - p.lastActiveMs >= FOLD_QUIET_MS;
}

/** Subsequence match, higher is better; -1 when `query` does not match. */
export function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (!q) return 0;
  const direct = t.indexOf(q);
  if (direct >= 0) return 1000 - direct * 2 - (t.length - q.length) * 0.1;
  let score = 0;
  let ti = 0;
  let streak = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return -1;
    streak = found === ti ? streak + 1 : 0;
    score += 10 + streak * 5 - (found - ti);
    ti = found + 1;
  }
  return score;
}

/** How well a project answers a query (its name, its repo's, its path, its remotes); below 0: not at all. */
export function rank(query: string, p: Project, parent?: Project): number {
  const byName = fuzzyScore(query, p.name);
  const byParent = parent ? fuzzyScore(query, parent.name) - 50 : -1;
  const byPath = fuzzyScore(query, p.path) - 200;
  // The repo it was cloned from: its name like a parent's, "owner/repo" like a path.
  // A worktree shares its repo's remotes; the repo itself answers to them.
  const byRepo = (parent ? [] : repoPaths(p)).flatMap((path) => [fuzzyScore(query, path.slice(path.lastIndexOf("/") + 1)) - 50, fuzzyScore(query, path) - 200]);
  return Math.max(byName, byParent, byPath, ...byRepo);
}

/** "owner/repo" of each remote a project has. */
export function repoPaths(p: Project): string[] {
  return p.remotes.flatMap((r) => parseRemote(r.url)?.path ?? []);
}

/**
 * Without a query: projects by recent activity, each main repo followed by
 * its worktrees. With a query: best matches first, worktrees keep their parent label.
 * With `fold`: worktree rows carry their state, and without a query the
 * foldable ones of a repo become one group row after its other worktrees.
 */
export function rows(projects: Project[], query: string, fold?: FoldOptions): Row[] {
  const byPath = new Map(projects.map((p) => [p.path, p]));
  const parentOf = (p: Project) => (p.worktreeOf ? byPath.get(p.worktreeOf) : undefined);

  if (query.trim()) {
    const byScore = (a: Row, b: Row) => b.score - a.score || b.project.lastActiveMs - a.project.lastActiveMs;
    const hits = projects
      .map((p): Row => {
        const parent = parentOf(p);
        return { project: p, parent, score: rank(query.trim(), p, parent), state: parent && fold?.state(p.path) };
      })
      .filter((r) => r.score >= 0);
    if (!fold?.rolled) return hits.sort(byScore);
    // Rolled up: a repo stands for its worktrees that answer the query, with
    // the best score among them, also when its own name does not answer it.
    const repos = new Map<string, Row>();
    for (const r of hits) if (!r.parent) repos.set(r.project.path, r);
    for (const r of hits) {
      if (!r.parent) continue;
      const repo = repos.get(r.parent.path) ?? { project: r.parent, score: r.score };
      repos.set(r.parent.path, { ...repo, score: Math.max(repo.score, r.score), worktrees: (repo.worktrees ?? 0) + 1, collapsed: true });
    }
    return [...repos.values()].sort(byScore);
  }

  const children = new Map<string, Project[]>();
  for (const p of projects) {
    const parent = parentOf(p);
    if (parent) children.set(parent.path, [...(children.get(parent.path) ?? []), p]);
  }
  const out: Row[] = [];
  for (const p of projects) {
    if (parentOf(p)) continue;
    const kids = children.get(p.path) ?? [];
    const collapsed = !!fold?.collapsed?.has(p.path);
    out.push(kids.length ? { project: p, score: 0, worktrees: kids.length, collapsed } : { project: p, score: 0 });
    if (collapsed && kids.length) continue;
    const row = (c: Project): Row => ({ project: c, parent: p, score: 0, state: fold?.state(c.path) });
    if (!fold) {
      for (const c of kids) out.push({ project: c, parent: p, score: 0 });
      continue;
    }
    const folded = kids.filter((c) => foldable(c, fold)).sort((a, b) => b.lastActiveMs - a.lastActiveMs);
    for (const c of kids) if (!folded.includes(c)) out.push(row(c));
    if (!folded.length) continue;
    const expanded = fold.expanded.has(p.path);
    out.push({ project: folded[0], parent: p, score: 0, fold: folded, expanded });
    if (expanded) out.push(...folded.map(row));
  }
  return out;
}

export function shortPath(path: string, home: string): string {
  return home && (path === home || path.startsWith(home + "/") || path.startsWith(home + "\\"))
    ? "~" + path.slice(home.length)
    : path;
}

export function ago(ms: number, now = Date.now()): string {
  if (!ms) return "";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

/** Muted, distinct hues for telling projects apart at a glance (dark background). */
export const PROJECT_COLORS = [
  "#6f8fb3", // blue
  "#b58a6e", // clay
  "#7a9e7e", // sage
  "#9887b5", // lavender
  "#b07d95", // mauve
  "#6a9ea3", // teal
  "#ad9a64", // ochre
  "#b37470", // brick
  "#8fa36a", // olive
  "#9c8b78", // taupe
];

/** Stable palette index for a path (FNV-1a), so a project keeps its color everywhere. */
export function colorIndex(path: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < path.length; i++) {
    h ^= path.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % PROJECT_COLORS.length;
}

/**
 * Color for a project opening next to `taken` (indices used by open tiles):
 * its saved color if any, else the first free one starting from its hash.
 */
export function pickColor(path: string, saved: Record<string, number>, taken: number[]): number {
  if (saved[path] !== undefined) return saved[path];
  const start = colorIndex(path);
  for (let k = 0; k < PROJECT_COLORS.length; k++) {
    const i = (start + k) % PROJECT_COLORS.length;
    if (!taken.includes(i)) return i;
  }
  return start;
}

export function projectColor(path: string, overrides: Record<string, number> = {}): string {
  const i = overrides[path] ?? colorIndex(path);
  return PROJECT_COLORS[((i % PROJECT_COLORS.length) + PROJECT_COLORS.length) % PROJECT_COLORS.length];
}
