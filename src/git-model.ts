// The git window's model: refs, the paged log and its graph, and the actions.
// No DOM and no events: the page gives it `changed`, `report`, `busy`, `confirm`.

import type { api, Commit, PushPreview, PushTags, RepoRefs } from "./api";
import { layoutGraph, type GraphRow, type GraphState } from "./git-graph";
import type { GitReport } from "./git-link";
import { gitFailure, type GitAction } from "./git-refs";
import { t } from "./i18n";

/** Commits per page; the same as the Rust side. */
export const LOG_PAGE = 500;

/** What the result line says; `action` is the one it is about (null: not an action). */
export interface GitResult {
  ok: boolean;
  message: string;
  terminal: boolean;
  action: GitAction | "fetch" | null;
}

export interface GitModelDeps {
  api: Pick<typeof api, "gitRefs" | "gitLog" | "gitCheckout" | "gitMerge" | "gitCreateBranch" | "gitPush" | "gitPushPreview" | "gitFetch">;
  /** Called whenever the state changed. */
  changed(): void;
  report(r: GitReport): void;
  /** Is a session working in this project? */
  busy(project: string): Promise<boolean>;
  confirm(message: string): Promise<boolean>;
}

export class GitModel {
  project: string | null = null;
  refs: RepoRefs | null = null;
  commits: Commit[] = [];
  rows: GraphRow[] = [];
  error: string | null = null;
  running: GitAction | "fetch" | null = null;
  result: GitResult | null = null;
  /** No more pages. */
  done = false;
  /** The tags of the last push started: the terminal fallback pushes the same. */
  pushTags: PushTags = "none";

  private graph: GraphState | undefined;
  /** Like TreeView.loading: an answer with an older ticket is dropped. */
  private ticket = 0;
  private loading = false;
  /** Log rows fetched so far, duplicates included: the next page's `skip`. */
  private fetched = 0;
  /** The load running now, if any. */
  private inflight: Promise<void> | null = null;

  constructor(private readonly deps: GitModelDeps) {}

  /** The same project again (the window shown again) keeps the result line and the pages. */
  async setProject(p: string | null): Promise<void> {
    if (p === this.project) return;
    this.clear();
    this.error = null;
    this.project = p;
    this.result = null;
    await this.reload();
  }

  reload(): Promise<void> {
    return this.track(this.load());
  }

  more(): Promise<void> {
    if (this.project === null || this.loading || this.done) return Promise.resolve();
    return this.track(this.nextPage());
  }

  /**
   * Load pages until `hash` is in `commits`: waits for a load already running,
   * then fetches at most `maxPages` more. False when the log ends, the cap is
   * reached or the project changes first.
   */
  async loadUntil(hash: string, maxPages: number): Promise<boolean> {
    const project = this.project;
    for (let pages = 0; ; pages++) {
      while (this.inflight) {
        await this.inflight;
        if (this.project !== project) return false;
      }
      if (project === null || this.project !== project) return false;
      if (this.commits.some((c) => c.hash === hash)) return true;
      if (this.done || pages >= maxPages) return false;
      await this.more();
    }
  }

  clearResult(): void {
    this.result = null;
    this.deps.changed();
  }

  /** Show a failure that did not come from an action (the page's own error). */
  fail(message: string): void {
    this.result = { ok: false, message, terminal: false, action: null };
    this.deps.changed();
  }

  /** Keeps the running load (reload or a page) for `loadUntil` to wait on. */
  private track(p: Promise<void>): Promise<void> {
    this.inflight = p;
    // The caller gets `p` and its failure; this copy only clears the slot.
    p.finally(() => {
      if (this.inflight === p) this.inflight = null;
    }).catch(() => undefined);
    return p;
  }

  private async load(): Promise<void> {
    const project = this.project;
    const ticket = ++this.ticket;
    if (project === null) {
      this.clear();
      this.error = null;
      this.loading = false;
      this.deps.changed();
      return;
    }
    this.loading = true;
    let refs: RepoRefs;
    let commits: Commit[];
    try {
      [refs, commits] = await Promise.all([this.deps.api.gitRefs(project), this.deps.api.gitLog(project, 0)]);
    } catch (e) {
      if (ticket !== this.ticket) return;
      this.loading = false;
      this.clear();
      this.error = gitFailure(e).message;
      this.deps.changed();
      return;
    }
    if (ticket !== this.ticket) return;
    this.loading = false;
    const laid = layoutGraph(commits);
    this.refs = refs;
    this.commits = commits;
    this.rows = laid.rows;
    this.graph = laid.state;
    this.fetched = commits.length;
    this.done = commits.length < LOG_PAGE;
    this.error = null;
    this.deps.changed();
  }

  private async nextPage(): Promise<void> {
    const project = this.project as string;
    const ticket = this.ticket;
    this.loading = true;
    let page: Commit[];
    try {
      page = await this.deps.api.gitLog(project, this.fetched);
    } catch (e) {
      if (ticket !== this.ticket) return;
      this.loading = false;
      this.error = gitFailure(e).message;
      this.deps.changed();
      return;
    }
    if (ticket !== this.ticket) return;
    this.loading = false;
    this.fetched += page.length;
    this.done = page.length < LOG_PAGE;
    // Pages go by `--skip`: a commit made since the last page pushes the log
    // down, and the new page starts with commits already shown. Counting them
    // in `fetched` keeps the next page from repeating them again.
    const seen = new Set(this.commits.map((c) => c.hash));
    const fresh = page.filter((c) => !seen.has(c.hash));
    if (fresh.length > 0) {
      const laid = layoutGraph(fresh, this.graph);
      this.commits = [...this.commits, ...fresh];
      this.rows = [...this.rows, ...laid.rows];
      this.graph = laid.state;
    }
    this.deps.changed();
  }

  /** What a push would send; null when there is no project, an action runs or the preview fails (the result says why). */
  async preview(): Promise<PushPreview | null> {
    const project = this.project;
    if (project === null || this.running !== null) return null;
    try {
      return await this.deps.api.gitPushPreview(project);
    } catch (e) {
      if (this.project === project) {
        this.result = { ok: false, message: gitFailure(e).message, terminal: false, action: "push" };
        this.deps.changed();
      }
      return null;
    }
  }

  /** `ref` is a full refname (checkout, merge); `name` the new branch (newBranch); `tags` only for push. */
  async run(action: GitAction | "fetch", ref?: string, name?: string, tags: PushTags = "none"): Promise<void> {
    if ((action === "checkout" || action === "merge") && ref === undefined) throw new Error(`${action} needs a ref`);
    if (action === "newBranch" && name === undefined) throw new Error("newBranch needs a name");
    const project = this.project;
    if (project === null || this.running !== null) return;

    this.running = action;
    if (action === "push") this.pushTags = tags;
    this.result = null;
    this.deps.changed();

    let ok = false;
    try {
      if ((action === "checkout" || action === "merge") && ref !== undefined) {
        // A failing question counts as "don't run".
        let go: boolean;
        try {
          go = !(await this.deps.busy(project)) || (await this.deps.confirm(this.busyMessage(project, action, ref)));
        } catch {
          go = false;
        }
        if (!go || this.project !== project) return;
      }

      let outcome: GitResult;
      try {
        outcome = { ok: true, message: await this.call(project, action, ref, name, tags), terminal: false, action };
      } catch (e) {
        outcome = { ok: false, ...gitFailure(e), action };
      }
      ok = outcome.ok;
      // The project changed meanwhile: its own load is running, and this outcome is not about it.
      if (this.project !== project) return;
      // A failed merge can still leave the repository changed, so reload either way.
      await this.reload();
      if (this.project === project) this.result = outcome;
    } finally {
      this.running = null;
      this.deps.changed();
      if (ok) this.deps.report({ op: "changed", project });
    }
  }

  private busyMessage(project: string, action: "checkout" | "merge", ref: string): string {
    const folder = project.split(/[\\/]/).filter(Boolean).pop() ?? project;
    const label = this.refs?.refs.find((x) => x.name === ref)?.short ?? ref;
    return action === "checkout"
      ? t("app.busyBranch", { name: folder, branch: label })
      : t("gitWin.busyMerge", { name: folder, from: label, into: this.refs?.head ?? "HEAD" });
  }

  private call(project: string, action: GitAction | "fetch", ref: string | undefined, name: string | undefined, tags: PushTags): Promise<string> {
    const { api } = this.deps;
    switch (action) {
      case "checkout":
        return api.gitCheckout(project, ref as string);
      case "merge":
        return api.gitMerge(project, ref as string);
      case "newBranch":
        return api.gitCreateBranch(project, name as string);
      case "push":
        return api.gitPush(project, tags);
      case "fetch":
        return api.gitFetch(project);
    }
  }

  private clear(): void {
    this.refs = null;
    this.commits = [];
    this.rows = [];
    this.graph = undefined;
    this.done = false;
    this.fetched = 0;
  }
}
