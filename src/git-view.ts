// Pure pieces of the git window's page (git-panel.ts): one graph row as SVG,
// the branch tree's visible rows, the menu's labels, and what to redraw.

import type { Commit, RepoRefs } from "./api";
import type { Edge, GraphRow } from "./git-graph";
import { menuFor, type BranchNode, type BranchTree, type GitAction } from "./git-refs";
import { t } from "./i18n";

/** Px per lane, row height (the CSS row height too), dot radius, side padding. */
export const LANE_W = 14;
export const ROW_H = 22;
export const DOT_R = 3.5;
const PAD = 4;

/** The centre of lane `i`. */
export const laneX = (i: number): number => PAD + i * LANE_W + LANE_W / 2;

const lanesOf = (row: GraphRow): number =>
  Math.max(row.lane, ...[...row.up, ...row.down].flatMap((e) => [e.from, e.to])) + 1;

/** Width of the graph column: the widest of `rows` (at least one lane). */
export function graphWidth(rows: GraphRow[]): number {
  const lanes = rows.reduce((n, r) => Math.max(n, lanesOf(r)), 1);
  return lanes * LANE_W + 2 * PAD;
}

/**
 * An `up` edge runs from the row top to the dot's height, a `down` edge from
 * there to the bottom; between two lanes it bends with vertical ends, so it
 * meets the next row's line smoothly.
 */
export function edgePath(e: Edge, half: "up" | "down", h = ROW_H): string {
  const [y1, y2] = half === "up" ? [0, h / 2] : [h / 2, h];
  const x1 = laneX(e.from);
  const x2 = laneX(e.to);
  if (x1 === x2) return `M${x1} ${y1}L${x2} ${y2}`;
  const ym = (y1 + y2) / 2;
  return `M${x1} ${y1}C${x1} ${ym} ${x2} ${ym} ${x2} ${y2}`;
}

const lane = (color: number) => `var(--lane-${color})`;

/** One row's graph: its edges, then the dot (a ring for a merge commit). */
export function rowSvg(row: GraphRow, h = ROW_H): string {
  const w = graphWidth([row]);
  const paths = [
    ...row.up.map((e) => `<path d="${edgePath(e, "up", h)}" style="stroke:${lane(e.color)}"/>`),
    ...row.down.map((e) => `<path d="${edgePath(e, "down", h)}" style="stroke:${lane(e.color)}"/>`),
  ].join("");
  const at = `cx="${laneX(row.lane)}" cy="${h / 2}" r="${DOT_R}"`;
  const dot = row.merge
    ? `<circle ${at} class="ring" style="stroke:${lane(row.color)}"/>`
    : `<circle ${at} style="fill:${lane(row.color)}"/>`;
  return `<svg class="git-graph" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">${paths}${dot}</svg>`;
}

export type TreeRow =
  | { kind: "group"; key: string; label: string; depth: number; open: boolean }
  | { kind: "branch"; ref: string | "HEAD"; label: string; depth: number; current: boolean; favorite: boolean };

/**
 * The tree's visible rows. Groups are keyed `local`, `remote` and
 * `remote/<name>`; `folded` holds the closed ones.
 */
export function treeRows(tree: BranchTree, folded: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = [];
  const head = tree.head.detached ? t("gitWin.headDetached", { hash: tree.head.label }) : t("gitWin.head");
  rows.push({ kind: "branch", ref: "HEAD", label: head, depth: 0, current: false, favorite: false });
  const group = (key: string, label: string, depth: number): boolean => {
    const open = !folded.has(key);
    rows.push({ kind: "group", key, label, depth, open });
    return open;
  };
  const branches = (list: BranchNode[], depth: number) => {
    for (const b of list) rows.push({ kind: "branch", ref: b.ref, label: b.label, depth, current: b.current, favorite: b.favorite });
  };
  if (group("local", t("gitWin.local"), 0)) branches(tree.local, 1);
  if (tree.remotes.length > 0 && group("remote", t("gitWin.remote"), 0)) {
    for (const r of tree.remotes) if (group(`remote/${r.name}`, r.name, 1)) branches(r.branches, 2);
  }
  return rows;
}

/** The commit `ref` (a refname or "HEAD") points at; null when unknown. */
export function tipOf(ref: string | "HEAD", refs: RepoRefs): string | null {
  if (ref === "HEAD") return refs.headCommit;
  return refs.refs.find((x) => x.name === ref)?.target ?? null;
}

/** The right-click menu on `ref`: its actions with their labels. */
export function menuItems(ref: string | "HEAD", refs: RepoRefs): { action: GitAction; label: string }[] {
  const here = refs.head ?? (refs.headCommit ?? "").slice(0, 7);
  const name = refs.refs.find((x) => x.name === ref)?.short ?? ref;
  const label = (a: GitAction): string => {
    switch (a) {
      case "checkout":
        return t("gitWin.checkout");
      case "merge":
        return t("gitWin.merge", { from: name, into: here });
      case "newBranch":
        return t("gitWin.newBranch", { from: here });
      case "push":
        return t("gitWin.push");
    }
  };
  return menuFor(ref, refs).map((action) => ({ action, label: label(action) }));
}

/**
 * How the commit list follows the model: nothing new, a page added at the
 * end (`more`: the same refs, the old commits kept), or a fresh draw.
 */
export function listChange(
  before: { refs: RepoRefs | null; commits: Commit[] } | null,
  now: { refs: RepoRefs | null; commits: Commit[] },
): "same" | "append" | "full" {
  if (!before || before.refs !== now.refs) return "full";
  if (before.commits === now.commits) return "same";
  const n = before.commits.length;
  if (n > 0 && now.commits.length > n && now.commits[n - 1] === before.commits[n - 1]) return "append";
  return "full";
}

/** "Push in a terminal" belongs to a push that failed for want of a terminal, never to a fetch. */
export function offersPushInTerminal(r: { ok: boolean; terminal: boolean; action: GitAction | "fetch" | null } | null): boolean {
  return r !== null && !r.ok && r.terminal && r.action === "push";
}

/** Push is offered on a branch of a repository, with nothing else running. */
export function canPush(m: { project: string | null; refs: RepoRefs | null; error: string | null; running: unknown }): boolean {
  return pageState(m) === "repo" && m.running === null && m.refs?.head != null;
}

/** What the page shows: a hint line, nothing yet, or the repository. */
export function pageState(m: {
  project: string | null;
  refs: RepoRefs | null;
  error: string | null;
}): "noProject" | "notRepo" | "loading" | "repo" {
  if (m.project === null) return "noProject";
  if (m.refs) return "repo";
  return m.error !== null ? "notRepo" : "loading";
}
