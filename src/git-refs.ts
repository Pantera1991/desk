import type { GitFailure, GitRef, RefKind, RepoRefs } from "./api";

export interface BranchNode {
  /** Full refname. */
  ref: string;
  label: string;
  current: boolean;
  /** Local main or master. */
  favorite: boolean;
}

export interface BranchTree {
  head: { label: string; detached: boolean };
  local: BranchNode[];
  remotes: { name: string; branches: BranchNode[] }[];
}

export type GitAction = "checkout" | "merge" | "newBranch" | "push";

const byLabel = (a: BranchNode, b: BranchNode) => a.label.localeCompare(b.label);

export function branchTree(r: RepoRefs): BranchTree {
  const local: BranchNode[] = r.refs
    .filter((x) => x.kind === "local")
    .map((x) => ({
      ref: x.name,
      label: x.short,
      current: x.short === r.head,
      favorite: x.short === "main" || x.short === "master",
    }))
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || byLabel(a, b));
  const byRemote = new Map<string, BranchNode[]>();
  for (const x of r.refs) {
    if (x.kind !== "remote" || x.remote === null) continue;
    const list = byRemote.get(x.remote) ?? [];
    list.push({ ref: x.name, label: x.short.slice(x.remote.length + 1), current: false, favorite: false });
    byRemote.set(x.remote, list);
  }
  const remotes = [...byRemote]
    .map(([name, branches]) => ({ name, branches: branches.sort(byLabel) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const head =
    r.head !== null
      ? { label: r.head, detached: false }
      : { label: (r.headCommit ?? "").slice(0, 7), detached: true };
  return { head, local, remotes };
}

/** `ref` is a full refname or the literal "HEAD". Tags and unknown refs get no menu. */
export function menuFor(ref: string | "HEAD", r: RepoRefs): GitAction[] {
  const current = r.head === null ? null : `refs/heads/${r.head}`;
  if (ref === "HEAD") return r.head === null ? ["newBranch"] : ["newBranch", "push"];
  const found = r.refs.find((x) => x.name === ref);
  if (!found || found.kind === "tag") return [];
  if (ref === current) return ["newBranch", "push"];
  return current === null ? ["checkout"] : ["checkout", "merge"];
}

export function labelsByCommit(
  r: RepoRefs,
): Map<string, { text: string; current: boolean; kind: RefKind }[]> {
  const out = new Map<string, { text: string; current: boolean; kind: RefKind }[]>();
  const twinOf = (x: GitRef) =>
    x.kind === "local"
      ? r.refs.find((y) => y.kind === "remote" && y.target === x.target && y.short === `${y.remote}/${x.short}`)
      : undefined;
  const joined = new Set<string>();
  for (const x of r.refs) {
    const twin = twinOf(x);
    if (twin) joined.add(twin.name);
  }
  for (const x of r.refs) {
    if (joined.has(x.name)) continue;
    const twin = twinOf(x);
    const text = twin ? `${twin.remote} & ${x.short}` : x.short;
    const list = out.get(x.target) ?? [];
    list.push({ text, current: x.kind === "local" && x.short === r.head, kind: x.kind });
    out.set(x.target, list);
  }
  return out;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** `19.11.2026, 21:16`, local time. */
export function commitDate(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Normalises a rejected command: a plain string, a GitFailure object or anything else. */
export function gitFailure(e: unknown): GitFailure {
  if (typeof e === "string") return { message: e, terminal: false };
  if (
    typeof e === "object" &&
    e !== null &&
    typeof (e as GitFailure).message === "string" &&
    typeof (e as GitFailure).terminal === "boolean"
  ) {
    return { message: (e as GitFailure).message, terminal: (e as GitFailure).terminal };
  }
  return { message: String(e), terminal: false };
}
