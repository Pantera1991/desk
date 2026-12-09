// Git worktrees in the palette: what desk knows about each one, how a row
// describes it, and removing them (always asked first; changes are dropped
// only on the dialog's second button, Enter puts them in git stash).
import type { Removed, RemoveChanges, RemoveFailure, WorktreeState } from "./api";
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
  /** Each step of a refresh, `null` when it is over; only the newest refresh reports. */
  progress?(step: CheckStep | null): void;
}

/** States and sizes of worktrees, kept between openings of the palette. */
/** Where a check of the worktrees stands: their states come in one call, then the sizes one by one. */
export interface CheckStep {
  phase: "states" | "sizes";
  done: number;
  total: number;
}

/** The part of the check's bar the states take; the sizes take the rest. */
const STATES_PART = 0.3;

/** "Sprawdzam, które worktree są scalone: 8", then "Liczę rozmiar worktree: 3/8". */
export function checkText(step: CheckStep): string {
  return step.phase === "states" ? t("palette.wtChecking", { n: step.total }) : t("palette.wtSizing", { n: step.done, total: step.total });
}

/** The bar of a check, like removalProgress. */
export function checkProgress(step: CheckStep): { done: number; upTo: number } {
  if (step.phase === "states") return { done: 0, upTo: STATES_PART };
  if (step.done >= step.total) return { done: 1, upTo: 1 };
  const part = (1 - STATES_PART) / step.total;
  return { done: STATES_PART + part * step.done, upTo: STATES_PART + part * (step.done + 1) };
}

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

    if (!paths.length) return;
    const report = (step: CheckStep | null) => {
      if (run === this.run) this.io.progress?.(step);
    };
    report({ phase: "states", done: 0, total: paths.length });
    let got: (WorktreeState | null)[];
    try {
      got = await this.io.states(paths);
    } catch {
      report(null);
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
    const total = todo.length;
    let measured = 0;
    if (total) report({ phase: "sizes", done: 0, total });
    const worker = async () => {
      for (let p = todo.shift(); p !== undefined; p = todo.shift()) {
        const bytes = await this.io.size(p).catch(() => null);
        if (run !== this.run) return;
        report({ phase: "sizes", done: ++measured, total });
        if (bytes === null) continue;
        this.sizes.set(p, { bytes, at: this.now() });
        changed();
      }
    };
    await Promise.all(Array.from({ length: SIZE_WORKERS }, worker));
    report(null);
  }

  forget(path: string): void {
    this.states.delete(path);
    this.sizes.delete(path);
  }

  /**
   * The states of `paths` read anew, as a refresh does, without sizes or a
   * check card. When git cannot be asked, they are forgotten: an old state
   * would make a question promise what is no longer true.
   */
  async recheck(paths: string[]): Promise<void> {
    const got = await this.io.states(paths).catch(() => null);
    paths.forEach((p, i) => {
      const s = got?.[i];
      if (s) this.states.set(p, s);
      else this.states.delete(p);
    });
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
  /** What happens to its changed files; "refuse" when left out. */
  changes?: RemoveChanges;
  /** Its repo's name, when worktrees of several repos are asked about at once. */
  of?: string;
}

export interface RemoveQuestion {
  message: string;
  /** Names of the worktrees of a group, or the changes of one. */
  details?: string[];
  /** Ignored files that go with the folders. */
  warning?: string;
  /** The Enter button: "Usuń", or "Odłóż zmiany i usuń" when there are changes. */
  okLabel: string;
  /** Only with changes: the button that drops them. */
  altLabel?: string;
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
    return t(goes ? "palette.wtRemoveMerged" : "palette.wtRemoveMergedNoBranch", { ...vars, branch, base: s.base }) + keptNote(item);
  }
  return t(s.detached ? "palette.wtRemoveDetached" : "palette.wtRemoveUnmerged", { ...vars, branch, base: s.base, n: s.ahead }) + keptNote(item);
}

/** A detached HEAD whose commit is not in a base: its commits may be on no branch, and desk keeps them on a new one. */
function keptNote(item: RemoveItem): string {
  const s = item.state;
  return s?.detached && !s.contained ? ` ${t("palette.wtKeepsCommits", { branch: `desk/${item.name}` })}` : "";
}

/**
 * What is asked about: one worktree, a repo's group of merged ones (from the
 * palette's fold row; without `parentName` the merged ones of a whole list,
 * each named with its repo), or the worktrees marked with Shift.
 */
export type RemoveKind = "one" | "merged" | "marked";

export function removeQuestion(items: RemoveItem[], parentName: string, kind: RemoveKind = items.length > 1 ? "merged" : "one"): RemoveQuestion {
  const ignored = [...new Set(items.flatMap((i) => i.state?.ignored ?? []))];
  const rest = ignored.length - IGNORED_SHOWN;
  const list = ignored.slice(0, IGNORED_SHOWN).join(", ") + (rest > 0 ? ` … (+${rest})` : "");
  const warning = ignored.length ? t("palette.wtIgnored", { list }) : undefined;
  const okLabel = t("palette.wtRemoveOk");
  if (kind === "marked") return markedQuestion(items, warning);
  if (kind === "one") {
    const s = items[0].state;
    if (!s || s.dirty === 0) return { message: singleMessage(items[0]), warning, okLabel };
    const more = s.dirty - s.changes.length;
    return {
      message: singleMessage(items[0]),
      details: more > 0 ? [...s.changes, t("palette.wtDirtyMore", { n: more })] : s.changes,
      // The last red line, right above the list of the changes.
      warning: [warning, t("palette.wtDirty", { n: s.dirty })].filter(Boolean).join("\n"),
      okLabel: t("palette.wtStashOk"),
      altLabel: t("palette.wtDiscardOk"),
    };
  }
  const sizes = items.map((i) => i.sizeBytes).filter((b) => b !== undefined);
  const total = sizes.length ? sizes.reduce((a, b) => a + b, 0) : undefined;
  return {
    message: parentName
      ? t("palette.wtRemoveGroup", { parent: parentName, n: items.length, size: sizeText(total) })
      : t("palette.wtRemoveListed", { n: items.length, size: sizeText(total) }),
    details: items.map((i) => (i.of ? `${i.of}: ${i.name}` : i.name)),
    warning,
    okLabel,
  };
}

/** Marked worktrees: each with its branch, changes, commits and size; the choice for the changes of any. */
function markedQuestion(items: RemoveItem[], ignored: string | undefined): RemoveQuestion {
  const sizes = items.map((i) => i.sizeBytes).filter((b) => b !== undefined);
  const total = sizes.length ? sizes.reduce((a, b) => a + b, 0) : undefined;
  const dirty = items.filter((i) => (i.state?.dirty ?? 0) > 0).length;
  const warning = [ignored, dirty ? t("palette.wtMarkedDirty", { n: dirty }) : ""].filter(Boolean).join("\n");
  return {
    message: t("palette.wtRemoveMarked", { n: items.length, size: sizeText(total) }),
    details: items.map((i) => [worktreeLabel(i.name, i.state), worktreeMeta(i.state, i.sizeBytes)].filter(Boolean).join(" · ")),
    warning: warning || undefined,
    okLabel: t(dirty ? "palette.wtStashOk" : "palette.wtRemoveOk"),
    altLabel: dirty ? t("palette.wtDiscardOk") : undefined,
  };
}

/** The dialog's answer: "ok" on Enter, "alt" on the second button, null on Esc. */
export type Ask = (message: string, okLabel: string, opts?: { details?: string[]; warning?: string; altLabel?: string }) => Promise<"ok" | "alt" | null>;

export interface ConfirmContext {
  store: WorktreeStore;
  removals: Pick<RemovalQueue, "add">;
  /** choiceBox in the app. */
  ask: Ask;
  /** False once whatever asked is gone (the palette closed while git was asked): no dialog then. */
  stillAsking?: () => boolean;
}

/**
 * Asks about removing `list` and queues what was agreed, with what happens to
 * the changes. One worktree, or marked ones, are read anew first: the palette's
 * state can be minutes old, and the question has to name the changes there are
 * now. A merged group (clean when the palette looked) is asked as it is, its
 * changes refused.
 */
export async function confirmRemoval(ctx: ConfirmContext, list: { path: string; name: string; of?: string }[], parentName: string, kind: RemoveKind): Promise<void> {
  if (!list.length) return;
  if (kind !== "merged") await ctx.store.recheck(list.map((p) => p.path));
  // A dialog over whatever is on screen now would take the Enter meant for it.
  if (ctx.stillAsking && !ctx.stillAsking()) return;
  const items = list.map((p) => ({ path: p.path, name: p.name, state: ctx.store.state(p.path), sizeBytes: ctx.store.size(p.path), of: p.of }));
  const q = removeQuestion(items, parentName, kind);
  const answer = await ctx.ask(q.message, q.okLabel, { details: q.details, warning: q.warning, altLabel: q.altLabel });
  if (answer === null) return;
  // Changes are kept or dropped only when the dialog offered the choice.
  const changes: RemoveChanges = !q.altLabel ? "refuse" : answer === "alt" ? "discard" : "stash";
  ctx.removals.add(items.map((i) => ({ ...i, changes })));
}

/** Not removed, but its changes are out of the folder already: where they are. */
function stashedNote(stashed: boolean): string {
  return stashed ? `. ${t("palette.wtStashedKept")}` : "";
}

/** A rejection of worktreeRemove: a RemoveFailure, or a plain string from elsewhere. */
function failureOf(err: unknown): RemoveFailure {
  if (err && typeof err === "object" && "message" in err) {
    const f = err as Partial<RemoveFailure>;
    return { message: String(f.message), changed: f.changed ?? null, stashed: f.stashed === true };
  }
  return { message: String(err), changed: null, stashed: false };
}

/** Where a run of removals stands: the `index`-th of `total` is being removed. */
export interface RemovalStep {
  index: number;
  total: number;
  name: string;
}

export interface RemovalIo {
  /** What it did besides deleting the folder. `shown`: the changesId the dialog showed. */
  remove(path: string, expectMerged: boolean, changes: RemoveChanges, shown: string | null): Promise<Removed>;
  /** A worktree is gone; called before the next one starts. */
  removed(path: string): void;
  /** Before each removal, and when more join the run; `null` when nothing is left. */
  progress(step: RemovalStep | null): void;
  /**
   * The result of the whole run, once. `retry`: the one worktree refused for
   * its changes, with the state git saw, to be asked about again.
   */
  toast(message: string, error: boolean, retry?: RemoveItem): void;
}

/** "Usuwam worktree 3/15: fan-steps": the progress card's text. */
export function removalText(step: RemovalStep): string {
  return step.total > 1
    ? t("palette.wtRemoving", { n: step.index, total: step.total, name: step.name })
    : t("palette.wtRemovingOne", { name: step.name });
}

/** How far into the current worktree the bar may creep while git works on it. */
const CREEP = 0.85;

/**
 * The bar of a run, 0..1: `done` is what is removed for sure; while the
 * current one is being deleted the bar creeps on to `upTo`, short of the
 * next mark, so it moves without claiming more than is known.
 */
export function removalProgress(step: RemovalStep): { done: number; upTo: number } {
  const done = (step.index - 1) / step.total;
  return { done, upTo: done + CREEP / step.total };
}

/**
 * Worktrees waiting to be removed. Deleting one can take minutes (a build
 * folder of many gigabytes), so `add` returns at once and the queue works in
 * the background, one worktree at a time. A worktree shown as merged is
 * removed only if it still is.
 */
export class RemovalQueue {
  private waiting: RemoveItem[] = [];
  private current: RemoveItem | null = null;
  // Of the run going on: it ends when nothing waits, and the next starts from 1.
  private total = 0;
  private index = 0;
  private removed: string[] = [];
  private stashed: string[] = [];
  /** Branches made for commits of a detached HEAD that nothing else held. */
  private branches: string[] = [];
  private skipped: { item: RemoveItem; reason: string; changed: WorktreeState | null; stashed: boolean }[] = [];

  constructor(private io: RemovalIo) {}

  /** Being removed, or waiting for it. */
  has(path: string): boolean {
    return this.current?.path === path || this.waiting.some((i) => i.path === path);
  }

  get running(): boolean {
    return this.current !== null;
  }

  /** Queues what is not queued yet; removing starts (or goes on) in the background. */
  add(items: RemoveItem[]): void {
    const fresh = items.filter((item, i) => !this.has(item.path) && items.findIndex((x) => x.path === item.path) === i);
    if (!fresh.length) return;
    this.waiting.push(...fresh);
    this.total += fresh.length;
    if (this.current) this.io.progress({ index: this.index, total: this.total, name: this.current.name });
    else void this.run();
  }

  private async run(): Promise<void> {
    for (let item = this.waiting.shift(); item; item = this.waiting.shift()) {
      this.current = item;
      this.index++;
      this.io.progress({ index: this.index, total: this.total, name: item.name });
      try {
        const shown = item.state?.changesId ?? null;
        const done = await this.io.remove(item.path, item.state?.merged === true, item.changes ?? "refuse", shown);
        if (done.stashed) this.stashed.push(item.name);
        if (done.branch) this.branches.push(done.branch);
        this.removed.push(item.name);
        this.io.removed(item.path);
      } catch (err) {
        const failure = failureOf(err);
        // Refused for its changes: say how many in our words, not git's.
        const reason = failure.changed ? t("palette.wtHasChanges", { n: failure.changed.dirty }) : failure.message;
        this.skipped.push({ item, reason: reason + stashedNote(failure.stashed), changed: failure.changed, stashed: failure.stashed });
      }
    }
    const { total, removed, stashed, branches, skipped } = this;
    this.current = null;
    this.total = 0;
    this.index = 0;
    this.removed = [];
    this.stashed = [];
    this.branches = [];
    this.skipped = [];
    this.io.progress(null);
    const refused = skipped.filter((s) => s.changed);
    const retry = refused.length === 1 ? { ...refused[0].item, state: refused[0].changed! } : undefined;
    const branchNote = branches.length ? `. ${t("palette.wtKeptBranch", { branches: branches.join(", ") })}` : "";
    const stashNote = (stashed.length ? `. ${t("palette.wtStashNote", { n: stashed.length })}` : "") + branchNote;
    if (total === 1) {
      const s = skipped[0];
      if (s?.changed) this.io.toast(t("palette.wtKeptChanges", { name: s.item.name, n: s.changed.dirty }) + stashedNote(s.stashed), true, retry);
      else if (s) this.io.toast(s.reason, true);
      else this.io.toast(t(stashed.length ? "palette.wtRemovedStashed" : "palette.wtRemoved", { name: removed[0] }) + branchNote, false);
    } else if (skipped.length) {
      const list = skipped.map((s) => `${s.item.name}: ${s.reason}`).join("; ");
      this.io.toast(t("palette.wtRemovedSome", { n: removed.length, skipped: list }) + stashNote, true, retry);
    } else this.io.toast(t("palette.wtRemovedMany", { n: removed.length }) + stashNote, false);
  }
}
