import type { ChangedFile, FileStatus } from "./api";

export type FileNode =
  | { kind: "dir"; path: string; label: string; count: number; children: FileNode[] }
  | { kind: "file"; path: string; label: string; status: FileStatus };

export interface FileRow {
  node: FileNode;
  depth: number;
  open: boolean;
}

/** Up to this many files every folder starts open. */
export const OPEN_ALL_UP_TO = 300;

interface Builder {
  path: string;
  dirs: Map<string, Builder>;
  files: FileNode[];
}

function builder(path: string): Builder {
  return { path, dirs: new Map(), files: [] };
}

function countFiles(nodes: FileNode[]): number {
  let n = 0;
  for (const node of nodes) n += node.kind === "dir" ? node.count : 1;
  return n;
}

function byLabel(a: FileNode, b: FileNode): number {
  return a.label.localeCompare(b.label);
}

function build(label: string, b: Builder): FileNode {
  // concat, not push(...): a spread call caps how many files a folder may hold.
  const children = [...b.dirs.entries()].map(([name, child]) => build(name, child)).concat(b.files);
  // A dir whose only child is a dir is merged into it.
  if (children.length === 1 && children[0].kind === "dir") {
    const only = children[0];
    return { ...only, label: `${label}/${only.label}` };
  }
  const dirs = children.filter((c) => c.kind === "dir").sort(byLabel);
  const leaves = children.filter((c) => c.kind === "file").sort(byLabel);
  const sorted = [...dirs, ...leaves];
  return { kind: "dir", path: b.path, label, count: countFiles(sorted), children: sorted };
}

/** Top-level nodes of the changed files; the root itself is not a node. */
export function fileTree(files: ChangedFile[]): FileNode[] {
  const root = builder("");
  for (const file of files) {
    const parts = file.path.split("/");
    const name = parts[parts.length - 1];
    let at = root;
    for (const part of parts.slice(0, -1)) {
      let next = at.dirs.get(part);
      if (!next) {
        next = builder(at.path ? `${at.path}/${part}` : part);
        at.dirs.set(part, next);
      }
      at = next;
    }
    at.files.push({ kind: "file", path: file.path, label: name, status: file.status });
  }
  const top = [...root.dirs.entries()].map(([name, b]) => build(name, b)).concat(root.files);
  const dirs = top.filter((n) => n.kind === "dir").sort(byLabel);
  const leaves = top.filter((n) => n.kind === "file").sort(byLabel);
  return [...dirs, ...leaves];
}

/** Visible rows, depth first; a dir is open unless its path is in `closed`. */
export function fileRows(nodes: FileNode[], closed: Set<string>): FileRow[] {
  const rows: FileRow[] = [];
  const walk = (list: FileNode[], depth: number): void => {
    for (const node of list) {
      const open = node.kind === "dir" ? !closed.has(node.path) : true;
      rows.push({ node, depth, open });
      if (node.kind === "dir" && open) walk(node.children, depth + 1);
    }
  };
  walk(nodes, 0);
  return rows;
}

/** Nothing is closed for a small push; a large one closes every dir below the top level. */
export function initiallyClosed(nodes: FileNode[], fileCount: number): Set<string> {
  const closed = new Set<string>();
  if (fileCount <= OPEN_ALL_UP_TO) return closed;
  const walk = (list: FileNode[]): void => {
    for (const node of list) {
      if (node.kind !== "dir") continue;
      closed.add(node.path);
      walk(node.children);
    }
  };
  for (const node of nodes) if (node.kind === "dir") walk(node.children);
  return closed;
}
