// Git worktrees in the palette: what desk knows about each one, how a row
// describes it, and removing them (always asked first, never forced).
import type { WorktreeState } from "./api";
import { t } from "./i18n";
import { formatSize } from "./upload-view";

/** A size younger than this is not measured again (a build folder takes seconds to count). */
export const SIZE_FRESH_MS = 600_000;

/** Sizes counted at once. */
const SIZE_WORKERS = 4;

/** Ignored files and folders a confirmation names before it only counts them. */
const IGNORED_SHOWN = 6;

/** Branches that are never deleted with their worktree (worktrees.rs PROTECTED). */
const PROTECTED = ["main", "master", "develop"];

export interface WorktreeIo {
  states(paths: string[]): Promise<(WorktreeState | null)[]>;
  size(path: string): Promise<number | null>;
}

/** States and sizes of worktrees, kept between openings of the palette. */
export class WorktreeStore {
  private states = new Map<string, WorktreeState>();
  private sizes = new Map<string, { bytes: number; at: number }>();
  /** The newest refresh; an older one that answers late changes nothing. */
  private run = 0;

  constructor(
    private io: WorktreeIo,
    private now: () => number = () => Date.now(),
  ) {}

  state(path: string): WorktreeState | undefined {
    return this.states.get(path);
  }

  size(path: string): number | undefined {
    return this.sizes.get(path)?.bytes;
  }

  /**
   * States first (one call), then sizes, a few at a time. `changed` runs once
   * after the states and once after each size. Paths not in `paths` are
   * dropped; a failed call leaves the old values.
   */
  async refresh(paths: string[], changed: () => void): Promise<void> {
    const run = ++this.run;
    const keep = new Set(paths);
    for (const p of [...this.states.keys()]) if (!keep.has(p)) this.states.delete(p);
    for (const p of [...this.sizes.keys()]) if (!keep.has(p)) this.sizes.delete(p);

    let got: (WorktreeState | null)[];
    try {
      got = await this.io.states(paths);
    } catch {
      return;
    }
    if (run !== this.run) return;
    paths.forEach((p, i) => {
      const s = got[i];
      if (s) this.states.set(p, s);
      else this.states.delete(p);
    });
    changed();

    const todo = paths.filter((p) => {
      const known = this.sizes.get(p);
      return !known || this.now() - known.at >= SIZE_FRESH_MS;
    });
    const worker = async () => {
      for (let p = todo.shift(); p !== undefined; p = todo.shift()) {
        const bytes = await this.io.size(p).catch(() => null);
        if (run !== this.run) return;
        if (bytes === null) continue;
        this.sizes.set(p, { bytes, at: this.now() });
        changed();
      }
    };
    await Promise.all(Array.from({ length: SIZE_WORKERS }, worker));
  }

  forget(path: string): void {
    this.states.delete(path);
    this.sizes.delete(path);
  }
}

/** "notifications · chore/release-0.2.0"; just the name when the branch ends with it or is not known. */
export function worktreeLabel(name: string, state?: WorktreeState): string {
  const branch = state?.branch;
  return !branch || branch.endsWith(name) ? name : `${name} · ${branch}`;
}

/** "zmiany: 7 · commity: 2 · 7.4 GB": what is worth knowing before removing it; "" when nothing. */
export function worktreeMeta(state?: WorktreeState, sizeBytes?: number): string {
  const parts: string[] = [];
  if (state && state.dirty > 0) parts.push(t("palette.wtChanges", { n: state.dirty }));
  if (state && !state.merged && state.ahead > 0) parts.push(t("palette.wtCommits", { n: state.ahead }));
  if (sizeBytes !== undefined) parts.push(formatSize(sizeBytes));
  return parts.join(" · ");
}

export interface RemoveItem {
  path: string;
  name: string;
  state?: WorktreeState;
  sizeBytes?: number;
}

export interface RemoveQuestion {
  message: string;
  /** Names of the worktrees of a group. */
  details?: string[];
  /** Ignored files that go with the folders. */
  warning?: string;
}

function sizeText(bytes: number | undefined): string {
  return bytes === undefined ? "" : ` (${formatSize(bytes)})`;
}

function singleMessage(item: RemoveItem): string {
  const s = item.state;
  const vars = { name: item.name, size: sizeText(item.sizeBytes) };
  if (!s || s.base === null) return t("palette.wtRemoveUnknown", vars);
  const branch = s.branch ?? "";
  if (s.merged) {
    const goes = s.contained && !s.detached && branch !== "" && !PROTECTED.includes(branch);
    return t(goes ? "palette.wtRemoveMerged" : "palette.wtRemoveMergedNoBranch", { ...vars, branch, base: s.base });
  }
  return t(s.detached ? "palette.wtRemoveDetached" : "palette.wtRemoveUnmerged", { ...vars, branch, base: s.base, n: s.ahead });
}

/** What the confirmation says. `group`: asked from the row of merged worktrees, even for one. */
export function removeQuestion(items: RemoveItem[], parentName: string, group = items.length > 1): RemoveQuestion {
  const ignored = [...new Set(items.flatMap((i) => i.state?.ignored ?? []))];
  const rest = ignored.length - IGNORED_SHOWN;
  const list = ignored.slice(0, IGNORED_SHOWN).join(", ") + (rest > 0 ? ` … (+${rest})` : "");
  const warning = ignored.length ? t("palette.wtIgnored", { list }) : undefined;
  if (!group) return { message: singleMessage(items[0]), warning };
  const sizes = items.map((i) => i.sizeBytes).filter((b) => b !== undefined);
  const total = sizes.length ? sizes.reduce((a, b) => a + b, 0) : undefined;
  return {
    message: t("palette.wtRemoveGroup", { parent: parentName, n: items.length, size: sizeText(total) }),
    details: items.map((i) => i.name),
    warning,
  };
}

export interface RemoveIo {
  ask(question: RemoveQuestion): Promise<boolean>;
  remove(path: string, expectMerged: boolean): Promise<void>;
  toast(message: string, error: boolean): void;
}

/**
 * Asks, removes one after another and shows one toast. A worktree shown as
 * merged is removed only if it still is. Returns the removed paths.
 */
export async function removeWorktrees(items: RemoveItem[], parentName: string, io: RemoveIo, group = items.length > 1): Promise<string[]> {
  if (!items.length || !(await io.ask(removeQuestion(items, parentName, group)))) return [];
  const removed: string[] = [];
  const skipped: string[] = [];
  for (const item of items) {
    try {
      await io.remove(item.path, item.state?.merged === true);
      removed.push(item.path);
    } catch (err) {
      skipped.push(group ? `${item.name}: ${String(err)}` : String(err));
    }
  }
  if (!group) io.toast(skipped[0] ?? t("palette.wtRemoved", { name: items[0].name }), skipped.length > 0);
  else if (skipped.length) io.toast(t("palette.wtRemovedSome", { n: removed.length, skipped: skipped.join("; ") }), true);
  else io.toast(t("palette.wtRemovedMany", { n: removed.length }), false);
  return removed;
}
