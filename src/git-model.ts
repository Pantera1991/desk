// The git window's model: refs, the paged log and its graph, and the actions.
// No DOM and no events: the page gives it `changed`, `report`, `busy`, `confirm`.

import type { api, Commit, RepoRefs } from "./api";
import { layoutGraph, type GraphRow, type GraphState } from "./git-graph";
import type { GitReport } from "./git-link";
import { gitFailure, type GitAction } from "./git-refs";
import { t } from "./i18n";

/** Commits per page; the same as the Rust side. */
export const LOG_PAGE = 500;

export interface GitModelDeps {
  api: Pick<typeof api, "gitRefs" | "gitLog" | "gitCheckout" | "gitMerge" | "gitCreateBranch" | "gitPush" | "gitFetch">;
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
  result: { ok: boolean; message: string; terminal: boolean } | null = null;
  /** No more pages. */
  done = false;

  private graph: GraphState | undefined;
  /** Like TreeView.loading: an answer with an older ticket is dropped. */
  private ticket = 0;
  private loading = false;

  constructor(private readonly deps: GitModelDeps) {}

  async setProject(p: string | null): Promise<void> {
    if (p !== this.project) {
      this.clear();
      this.error = null;
    }
    this.project = p;
    this.result = null;
    await this.reload();
  }

  async reload(): Promise<void> {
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
    this.done = commits.length < LOG_PAGE;
    this.error = null;
    this.deps.changed();
  }

  async more(): Promise<void> {
    const project = this.project;
    if (project === null || this.loading || this.done) return;
    const ticket = this.ticket;
    this.loading = true;
    let page: Commit[];
    try {
      page = await this.deps.api.gitLog(project, this.commits.length);
    } catch (e) {
      if (ticket !== this.ticket) return;
      this.loading = false;
      this.error = gitFailure(e).message;
      this.deps.changed();
      return;
    }
    if (ticket !== this.ticket) return;
    this.loading = false;
    const laid = layoutGraph(page, this.graph);
    this.commits = [...this.commits, ...page];
    this.rows = [...this.rows, ...laid.rows];
    this.graph = laid.state;
    this.done = page.length < LOG_PAGE;
    this.deps.changed();
  }

  /** `ref` is a full refname (checkout, merge); `name` the new branch (newBranch). */
  async run(action: GitAction | "fetch", ref?: string, name?: string): Promise<void> {
    if ((action === "checkout" || action === "merge") && ref === undefined) throw new Error(`${action} needs a ref`);
    if (action === "newBranch" && name === undefined) throw new Error("newBranch needs a name");
    const project = this.project;
    if (project === null || this.running !== null) return;

    this.running = action;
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

      let outcome: { ok: boolean; message: string; terminal: boolean };
      try {
        outcome = { ok: true, message: await this.call(project, action, ref, name), terminal: false };
      } catch (e) {
        outcome = { ok: false, ...gitFailure(e) };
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

  private call(project: string, action: GitAction | "fetch", ref?: string, name?: string): Promise<string> {
    const { api } = this.deps;
    switch (action) {
      case "checkout":
        return api.gitCheckout(project, ref as string);
      case "merge":
        return api.gitMerge(project, ref as string);
      case "newBranch":
        return api.gitCreateBranch(project, name as string);
      case "push":
        return api.gitPush(project);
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
  }
}
