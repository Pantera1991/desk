// ⌘P project palette: search, Tab picks the agent, Enter opens a tile,
// ⌘Enter toggles autostart, ⌘⌫ kills a running session or removes a git
// worktree nobody works in (merged ones are folded into one row per repo).
// Shift with ↑↓ or a click marks a range of worktrees: Enter opens them all,
// ⌘⌫ removes them all, Esc unmarks. With nothing typed, ← and → fold and
// unfold a repo's worktrees and its group of merged ones; with ⌘, all of them.
// The rail on the left narrows the list to a view (⌃Tab goes through them);
// in the worktree views ⌘⇧⌫ removes every merged worktree listed.
import type { AgentInfo, GithubRepo, Project } from "./api";
import { exactRepo, matchRepos, repoName } from "./github";
import { t } from "./i18n";
import { originView, repoKeys } from "./origin";
import { nextView, removable, viewCounts, viewRows, VIEWS, type ViewFacts, type ViewId } from "./palette-views";
import type { ProjectOpens } from "./project-opens";
import { OPENS_DAYS } from "./project-opens";
import { ago, repoPaths, rows, shortPath, type Row } from "./projects";
import { escapeHtml } from "./tile";
import { choiceBox, toast } from "./ui";
import { moveCaret } from "./caret";
import { formatSize } from "./upload-view";
import { confirmRemoval, worktreeMeta, type RemovalQueue, type RemoveKind, type WorktreeStore } from "./worktrees";
import { keysIn } from "./keys";
import { PLATFORM, shortcut } from "./platform";
import type { ProjectSizes } from "./project-size";

export interface PaletteContext {
  home: () => string;
  projects: () => Promise<Project[]>;
  agents: () => AgentInfo[];
  isOpen: (path: string, agent: string) => boolean;
  isRunning: (path: string, agent: string) => boolean;
  isAutostart: (path: string, agent: string) => boolean;
  color: (path: string) => string;
  open: (path: string, agent: string) => void;
  toggleAutostart: (path: string, agent: string) => void;
  kill: (path: string, agent: string) => void;
  addFolder: () => void;
  /** `name`: what was typed in the palette, as the suggested name. */
  newProject: (agent: string, name?: string) => void;
  chat: (agent: string) => void;
  /** GitHub repos to offer when nothing local is called that; a list kept
   *  longer than `maxAgeMs` (default a few minutes) is asked for again. */
  repos: (maxAgeMs?: number) => Promise<GithubRepo[]>;
  /** Where a repo picked here gets cloned. */
  projectsDir: () => string;
  cloneRepo: (repo: GithubRepo, agent: string) => void;
  /** Lives as long as the app, so a second ⌘P starts from the last known states. */
  worktrees: WorktreeStore;
  /** How much each project folder takes on disk, remembered between starts. */
  sizes: ProjectSizes;
  /** An open tile or a running session of any agent in this path. */
  isBusy: (path: string) => boolean;
  /** Removes worktrees in the background, one after another (a removal can take minutes). */
  removals: RemovalQueue;
  /** How often each project was opened from here, for the "Frequent" view. */
  opens: ProjectOpens;
}

const MAX_ROWS = 200;

/** The rail's icons, drawn like the app's other line icons (24 px grid, the text's colour). */
const VIEW_ICONS: Record<ViewId, string> = {
  all: `<path d="M4 6h16M4 12h16M4 18h16"/>`,
  active: `<path d="M3 12h4l3-8 4 16 3-8h4"/>`,
  frequent: `<path d="M5 20V11M12 20V4M19 20v-6"/>`,
  autostart: `<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"/>`,
  wt: `<circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M6 15.5V3M18 8.5a9.5 9.5 0 0 1-9.5 9.5"/>`,
  wtDirty: `<path d="M12 20h9M16.5 3.6a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>`,
  wtClean: `<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 10v6M14 10v6"/>`,
  // GitHub's own mark (a filled shape on a 16 px grid), so the view reads as GitHub at a glance.
  gh: `<path fill="currentColor" stroke="none" transform="scale(1.5)" d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/>`,
  other: `<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18"/>`,
  local: `<path d="M4 5h16v11H4zM2 20h20"/>`,
  none: `<path d="M3 6h6l2 2h10v11H3z"/>`,
};

function viewIcon(id: ViewId): string {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${VIEW_ICONS[id]}</svg>`;
}
/** On opening, a GitHub list older than this is asked for again while you type. */
const REFRESH_MS = 60_000;
/** Enter that finds nothing asks GitHub again unless its list is this fresh… */
const ENTER_FRESH_MS = 10_000;
/** …and waits this long for the answer before making the new project. */
const ENTER_WAIT_MS = 5_000;

export class Palette {
  private el: HTMLElement | null = null;
  private input!: HTMLInputElement;
  private list!: HTMLElement;
  private rail!: HTMLElement;
  private head!: HTMLElement;
  /** The view picked on the rail; kept while the app runs, so ⌘P comes back to it. */
  private view: ViewId = "all";
  /** The views on the rail now, in its order. */
  private railIds: ViewId[] = [];
  /** Nothing in the view answers the query: the rows are from all projects. */
  private fellBack = false;
  private all: Project[] = [];
  private shown: Row[] = [];
  private repos: GithubRepo[] = [];
  /** GitHub rows, after the local ones. */
  private remote: GithubRepo[] = [];
  private selected = 0;
  /** The row was picked with the arrows or the mouse: it stays picked while the
   *  list changes, and Enter takes it as it is. */
  private moved = false;
  /** The GitHub list: still coming, here, or failed (no gh, no login). */
  private reposState: "loading" | "ok" | "failed" = "loading";
  /** Enter waits for GitHub before it makes an empty project. */
  private waitingGithub = false;
  /** Repos whose group of merged worktrees is expanded; until the palette closes. */
  private expanded = new Set<string>();
  /** Repos whose worktrees are hidden (←); until the palette closes. */
  private collapsed = new Set<string>();
  /** ⌘← with a query: the worktrees among the results are under their repos' rows; until the query changes. */
  private rolled = false;
  /** The row to pick at the next drawing, whatever was picked (a rowKey); one use. */
  private pickNext: string | null = null;
  /** A removal is being confirmed: the palette's keys wait for the answer. */
  private asking = false;
  private agent = "claude";
  /** Worktrees marked with Shift (↑↓ or a click), by path. */
  private marked = new Set<string>();
  /** The row the marked range starts from (a rowKey); null until Shift marks. */
  private anchor: string | null = null;
  /** The rows as last drawn: a refresh redraws only the ones that changed. */
  private drawn: string[] = [];
  /** The query and row the list last scrolled to; sizes coming in do not scroll it again. */
  private scrolledTo: string | null = null;

  constructor(private ctx: PaletteContext) {}

  get isOpen(): boolean {
    return this.el !== null;
  }

  /** Toggles: a second ⌘P closes the palette. */
  async show(): Promise<void> {
    if (this.el) return this.close();
    this.el = document.createElement("div");
    this.el.className = "overlay";
    this.el.innerHTML = `
      <div class="dialog palette views">
        <input type="text" spellcheck="false" autocomplete="off" />
        <div class="views-body">
          <nav class="views-rail"></nav>
          <div class="views-pane"><div class="views-head"></div><div class="list"></div></div>
        </div>
        <footer><span class="agent-pick"></span><span class="marks"></span><kbd>↵</kbd> ${t("palette.open")} <kbd>${shortcut("⌘↵")}</kbd> ${t("palette.autostart")} <kbd>${shortcut("⌘⌫")}</kbd> ${t("palette.kill")} <kbd>esc</kbd> <span class="esc-label">${t("common.close")}</span></footer>
      </div>`;
    this.input = this.el.querySelector("input")!;
    this.list = this.el.querySelector(".list")!;
    this.rail = this.el.querySelector(".views-rail")!;
    this.head = this.el.querySelector(".views-head")!;
    this.drawn = [];
    this.scrolledTo = null;
    this.selected = 0;
    this.moved = false;
    this.waitingGithub = false;
    this.unmark();
    this.input.addEventListener("input", () => {
      this.selected = 0;
      this.moved = false;
      // Other rows now: a range of the old ones means nothing.
      this.unmark();
      // Other results too: rolled up, a worktree typed by its name would hide under its repo.
      this.rolled = false;
      this.refresh();
    });
    this.input.addEventListener("keydown", (e) => this.onKey(e));
    this.el.addEventListener("mousedown", (e) => {
      if (e.target === this.el) this.close();
    });
    // Shift on the button would select the list's text instead of rows.
    this.list.addEventListener("mousedown", (e) => {
      if ((e as MouseEvent).shiftKey) e.preventDefault();
    });
    this.list.addEventListener("click", (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>("[data-i]");
      if (!row) return;
      if ((e as MouseEvent).shiftKey) {
        this.markTo(Number(row.dataset.i));
        this.refresh();
        return;
      }
      this.selected = Number(row.dataset.i);
      this.moved = true;
      void this.activate();
    });
    this.rail.addEventListener("mousedown", (e) => {
      e.preventDefault(); // the field keeps the focus
      const v = (e.target as HTMLElement).closest<HTMLElement>("[data-view]");
      if (!v) return;
      this.setView(v.dataset.view as ViewId);
      this.refresh();
    });
    document.body.appendChild(this.el);
    this.input.focus();
    this.list.innerHTML = `<div class="empty">${t("common.searchingProjects")}</div>`;
    // No gh or no login: just no GitHub rows. The kept list shows at once; one
    // older than a minute is asked for again, so a repo made since shows up too.
    if (!this.repos.length) this.reposState = "loading";
    const take = (r: GithubRepo[]) => {
      this.repos = r;
      this.reposState = "ok";
      if (this.el && this.all.length) this.refresh();
    };
    const failed = () => {
      if (this.reposState === "loading") this.reposState = "failed";
      if (this.el && this.all.length) this.refresh();
    };
    this.ctx.repos().then(take, failed);
    this.ctx.repos(REFRESH_MS).then(take, failed);
    this.all = await this.ctx.projects();
    this.refresh();
    this.loadWorktrees();
    this.loadSizes();
  }

  close(): void {
    this.el?.remove();
    this.el = null;
    this.expanded.clear();
    this.collapsed.clear();
  }

  /** Branch, changes, merged or not and size of every worktree; the list follows as they come. */
  private loadWorktrees(): void {
    const paths = this.all.filter((p) => p.worktreeOf).map((p) => p.path);
    void this.ctx.worktrees.refresh(paths, () => this.refresh());
  }

  /** Each project's size, counted in the background; its worktrees inside it are counted on their own. */
  private loadSizes(): void {
    const items = this.all
      .filter((p) => !p.worktreeOf)
      .map((p) => ({ path: p.path, skip: this.all.filter((w) => w.worktreeOf === p.path && inside(w, p)).map((w) => w.path) }));
    this.ctx.sizes.refresh(items, () => this.refresh());
  }


  /** A worktree was removed: its row goes at once, without looking for projects again. */
  dropProject(path: string): void {
    this.all = this.all.filter((p) => p.path !== path);
    this.refresh();
  }

  /** The projects and worktree states anew (the removals are over). */
  async reload(): Promise<void> {
    if (!this.el) return;
    this.all = await this.ctx.projects();
    if (!this.el) return;
    this.refresh();
    this.loadWorktrees();
    this.loadSizes();
  }

  /** Another view: its first row is the picked one. */
  private setView(view: ViewId): void {
    this.view = view;
    this.selected = 0;
    this.moved = false;
  }

  private facts(): ViewFacts {
    const store = this.ctx.worktrees;
    return {
      busy: this.ctx.isBusy,
      autostart: (path) => this.ctx.isAutostart(path, this.agent),
      state: (path) => store.state(path),
      size: (path) => store.size(path),
      opens: (path) => this.ctx.opens.count(path),
    };
  }

  /** The merged worktrees among the rows of a worktree view, without the ones already on their way out. */
  private listedRemovable(): Project[] {
    if ((this.view !== "wt" && this.view !== "wtClean") || this.fellBack) return [];
    const facts = this.facts();
    return this.shown.filter((r) => !r.fold && removable(r.project, facts) && !this.ctx.removals.has(r.project.path)).map((r) => r.project);
  }

  /** The rail: every view with how much it holds, the picked one lit. */
  private drawRail(facts: ViewFacts): void {
    const counts = viewCounts(this.all, facts);
    const onRail = VIEWS.filter((v) => !v.optional || counts[v.id].n > 0 || v.id === this.view);
    this.railIds = onRail.map((v) => v.id);
    let section: string | undefined;
    this.rail.innerHTML = onRail
      .map((v) => {
        const head = v.section && v.section !== section ? `<div class="sep">${t(v.section)}</div>` : "";
        section = v.section;
        const c = counts[v.id];
        // What cleaning up gives back says more than how many there are.
        const n = c.bytes === undefined ? String(c.n) : formatSize(c.bytes);
        const title = c.bytes === undefined ? "" : ` title="${t("palette.wtFold", { n: c.n })}"`;
        return `${head}<div class="view ${v.id === this.view ? "on" : ""}" data-view="${v.id}"${title}>${viewIcon(v.id)}<span>${t(v.label)}</span><span class="n">${n}</span></div>`;
      })
      .join("");
  }

  /** Above the list: what the view holds and the keys that work in it. */
  private drawHead(): void {
    const about = t(VIEWS.find((v) => v.id === this.view)!.about, { days: OPENS_DAYS });
    const n = this.listedRemovable().length;
    const removeAll = n ? `<kbd>${shortcut("⌘⇧⌫")}</kbd> ${t("palette.wtRemoveAllKey", { n })} ` : "";
    this.head.innerHTML = `<span class="about">${about}</span><span class="keys">${removeAll}<kbd>${shortcut("⌃⇥")}</kbd> ${t("palette.viewKey")}</span>`;
  }

  /** Re-render after open/running/autostart state changed. */
  refresh(): void {
    if (!this.el) return;
    const q = this.input.value;
    this.input.placeholder = t("palette.placeholder");
    const agents = this.ctx.agents().filter(usable);
    if (!agents.some((a) => a.id === this.agent)) this.agent = agents[0]?.id ?? "claude";
    // A row picked by hand stays picked when the GitHub list comes and moves the rows.
    const keep = this.pickNext ?? (this.moved ? this.rowKey(this.selected) : null);
    this.pickNext = null;
    const store = this.ctx.worktrees;
    const facts = this.facts();
    const fold = { state: (path: string) => store.state(path), busy: this.ctx.isBusy, expanded: this.expanded, collapsed: this.collapsed, rolled: this.rolled, now: Date.now() };
    let r = viewRows(this.view, this.all, q, fold, facts);
    // Nothing in the view is called that: look in all projects, and on GitHub.
    const wide = this.view === "all" || (!!q.trim() && !r.length);
    if (wide && this.view !== "all") r = rows(this.all, q, fold);
    this.fellBack = this.view !== "all" && wide && r.length > 0;
    this.shown = r.slice(0, MAX_ROWS);
    // Only rows on the list stay marked (a folded group hides its worktrees).
    const listed = new Set(this.shown.filter(markable).map((row) => row.project.path));
    for (const path of this.marked) if (!listed.has(path)) this.marked.delete(path);
    // Not offered to clone: a repo a project already comes from, or one whose name a folder has.
    const local = new Set(this.all.map((p) => p.name.toLowerCase()));
    const cloned = new Set(this.all.flatMap((p) => repoKeys(p.remotes)));
    const toClone = this.repos.filter((repo) => !local.has(repoName(repo).toLowerCase()) && !cloned.has(repo.fullName.toLowerCase()));
    this.remote = wide ? matchRepos(toClone, q, 5) : [];
    const n = this.shown.length + this.remote.length;
    if (keep === null) this.selected = this.defaultRow(q);
    else this.selected = Math.max(0, this.indexOf(keep));
    this.selected = Math.min(this.selected, n + 2); // three action rows at the end
    const viewName = t(VIEWS.find((v) => v.id === this.view)!.label);
    // Not rows to pick: why the list is not the view's, or that the view is empty.
    const items: string[] = [];
    if (this.fellBack) items.push(`<div class="row note">${t("palette.viewFellBack", { view: escapeHtml(viewName) })}</div>`);
    else if (!this.shown.length && !q.trim() && this.view !== "all") {
      items.push(`<div class="row note">${t(this.view === "frequent" ? "palette.viewEmptyFrequent" : "palette.viewEmpty")}</div>`);
    }
    items.push(...this.shown.map((row, i) => this.rowHtml(row, i)));
    items.push(...this.remote.map((repo, i) => this.repoHtml(repo, this.shown.length + i)));
    // Not a row to pick: says GitHub may still add some. While Enter waits for
    // GitHub it is the lit row, not "New project".
    if (this.waitingGithub) {
      items.push(`<div class="row gh-wait sel"><span class="dot gh"></span>${t("palette.githubChecking", { name: escapeHtml(q.trim()) })}</div>`);
    } else if (wide && q.trim() && this.reposState === "loading") {
      items.push(`<div class="row gh-wait"><span class="dot gh"></span>GitHub: ${t("newProject.loadingRepos")}</div>`);
    }
    const lit = this.waitingGithub ? -1 : this.selected;
    items.push(
      `<div class="row action ${lit === n ? "sel" : ""}" data-i="${n}">${t("palette.newProject")}</div>`,
      `<div class="row action ${lit === n + 1 ? "sel" : ""}" data-i="${n + 1}">${t("palette.addFolder")}</div>`,
      `<div class="row action ${lit === n + 2 ? "sel" : ""}" data-i="${n + 2}">${t("palette.chat", { keys: keysIn("⌘R") })}</div>`,
    );
    this.drawRail(facts);
    this.drawHead();
    this.el.querySelector(".agent-pick")!.innerHTML = `<kbd>⇥</kbd> agent: ${agents
      .map(
        (a) =>
          `<span class="${a.id === this.agent ? "on" : ""}"${a.installed ? "" : ` title="${t("common.installsOnOpen")}"`}>${escapeHtml(a.id)}${a.installed ? "" : " ↓"}</span>`,
      )
      .join(" ")}`;
    this.el.querySelector(".marks")!.textContent = this.marked.size ? t("palette.marked", { n: this.marked.size }) : "";
    // The first Esc unmarks: the footer says so while something is marked.
    this.el.querySelector(".esc-label")!.textContent = t(this.marked.size ? "palette.unmark" : "common.close");
    this.draw(items);
    // Only a new query or a new pick scrolls: a size coming in leaves the list where the mouse put it.
    const at = `${this.view}\n${q}\n${lit < 0 ? "" : this.rowKey(lit)}`;
    if (at !== this.scrolledTo) {
      this.scrolledTo = at;
      this.list.querySelector(".sel")?.scrollIntoView({ block: "nearest" });
    }
  }

  /** Redraws the rows that changed, so the row under the mouse keeps its hover text. */
  private draw(items: string[]): void {
    const rows = this.list.children as HTMLCollection | undefined;
    const changed = rows?.length === this.drawn.length ? changedRows(this.drawn, items) : null;
    if (changed === null) this.list.innerHTML = items.join("");
    else for (const i of changed) rows!.item(i)!.outerHTML = items[i]!;
    this.drawn = items;
  }

  /** Enter's row until you move: a project or repo called exactly what you
   *  typed (a local folder, then a local project's repo, then GitHub), else
   *  the best match on top. */
  private defaultRow(q: string): number {
    const name = q.trim().toLowerCase();
    if (!name) return 0;
    const local = this.shown.findIndex((r) => !r.fold && r.project.name.toLowerCase() === name);
    if (local >= 0) return local;
    const clone = this.shown.findIndex((r) => !r.fold && !r.parent && repoPaths(r.project).some((path) => path.split("/").pop()!.toLowerCase() === name));
    if (clone >= 0) return clone;
    const repo = exactRepo(this.remote, name);
    return repo >= 0 ? this.shown.length + repo : 0;
  }

  /** What row `i` is, apart from where it stands. */
  private rowKey(i: number): string {
    const repoAt = i - this.shown.length;
    const row = this.shown[i];
    // A repo's group of merged worktrees is its own row, whichever worktree leads it.
    if (row) return row.fold ? `f:${row.parent?.path}` : `p:${row.project.path}`;
    if (repoAt < this.remote.length) return `r:${this.remote[repoAt]!.fullName}`;
    return `a:${repoAt - this.remote.length}`;
  }

  private indexOf(key: string): number {
    if (key.startsWith("p:")) return this.shown.findIndex((r) => !r.fold && `p:${r.project.path}` === key);
    if (key.startsWith("f:")) return this.shown.findIndex((r) => r.fold && `f:${r.parent?.path}` === key);
    if (key.startsWith("r:")) {
      const i = this.remote.findIndex((r) => `r:${r.fullName}` === key);
      return i < 0 ? -1 : this.shown.length + i;
    }
    return this.shown.length + this.remote.length + Number(key.slice(2));
  }

  /** A repo's merged worktrees in one row: ↵ unfolds it, ⌘⌫ removes them all. */
  private foldHtml(row: Row, i: number): string {
    const store = this.ctx.worktrees;
    const sizes = row.fold!.map((p) => store.size(p.path)).filter((b) => b !== undefined);
    const size = sizes.length ? formatSize(sizes.reduce((a, b) => a + b, 0)) : "";
    return `<div class="row child fold ${i === this.selected ? "sel" : ""}" data-i="${i}">
      <span class="dot fold"></span>
      <span class="name"><span class="wt">${row.expanded ? "▾" : "▸"}</span> ${t("palette.wtFold", { n: row.fold!.length })}</span>
      <span class="path"></span>
      ${row.fold!.some((p) => this.ctx.removals.has(p.path)) ? removing() : ""}<span class="size">${size}</span><span class="age">${ago(row.project.lastActiveMs)}</span></div>`;
  }

  private rowHtml(row: Row, i: number): string {
    if (row.fold) return this.foldHtml(row, i);
    const p = row.project;
    const open = this.ctx.isOpen(p.path, this.agent);
    const tags = [
      open ? `<span class="tag open">${t("palette.tagOpen")}</span>` : "",
      !open && this.ctx.isRunning(p.path, this.agent) ? `<span class="tag run">${t("palette.tagRunning")}</span>` : "",
      this.ctx.isAutostart(p.path, this.agent) ? `<span class="tag auto">${t("palette.tagAutostart")}</span>` : "",
      row.parent && row.state?.merged && row.state.dirty === 0 ? `<span class="tag merged">${t("palette.tagMerged")}</span>` : "",
      this.ctx.removals.has(p.path) ? removing() : "",
    ].join("");
    // Columns, so the eye finds the same thing in the same place: the name,
    // then (dim) the path of a project or the branch of a worktree, and on
    // the right what is left to do in it, its tags, size and age. A worktree's
    // path only repeats the two names, so it is left out.
    const listed = row.parent && !row.loose && !this.input.value.trim();
    // A repo with worktrees: ▾ while they show, ▸ and how many while ← hides them.
    const tree = row.worktrees ? `<span class="wt">${row.collapsed ? "▸" : "▾"}</span> ` : "";
    const hidden = row.collapsed ? `<span class="dim"> · ${t("palette.wtHidden", { n: row.worktrees ?? 0 })}</span>` : "";
    const name = `${listed ? `<span class="wt">↳</span> ` : tree}${escapeHtml(p.name)}${hidden}`;
    const branch = row.state?.branch && !row.state.branch.endsWith(p.name) ? row.state.branch : "";
    const where = row.parent
      ? [row.parent && !listed ? `worktree ${row.parent.name}` : "", branch].filter(Boolean).join(" · ")
      : shortPath(p.path, this.ctx.home());
    const todo = row.parent ? worktreeMeta(row.state) : "";
    const origin = row.parent ? "" : this.originHtml(p);
    const mark = this.marked.has(p.path) ? "marked" : "";
    const opens = this.view === "frequent" && !this.fellBack && !row.parent ? this.opensHtml(p) : "";
    return `<div class="row ${i === this.selected ? "sel" : ""} ${row.parent && !row.loose ? "child" : ""} ${mark}" data-i="${i}">
      <span class="dot" style="background:${this.ctx.color(p.path)}"></span>
      <span class="name">${name}</span>
      <span class="path" title="${escapeHtml(shortPath(p.path, this.ctx.home()))}">${escapeHtml(where)}</span>
      ${origin}${todo ? `<span class="todo">${escapeHtml(todo)}</span>` : ""}${opens}${tags}${this.sizeHtml(p)}<span class="age">${ago(p.lastActiveMs)}</span></div>`;
  }

  /** "64×": how often the project was opened from here in the last 30 days. */
  private opensHtml(p: Project): string {
    const n = this.ctx.opens.count(p.path);
    return `<span class="opens" title="${t("palette.opensTitle", { n, days: OPENS_DAYS })}">${n}×</span>`;
  }

  /** The GitHub repo, another remote, "local only" or "no git"; every remote on hover. */
  private originHtml(p: Project): string {
    const v = originView(p);
    return `<span class="origin ${v.kind}" title="${escapeHtml(v.title)}">${escapeHtml(v.text)}</span>`;
  }

  /**
   * The size column: a worktree's own size; a project's folder with the
   * worktrees counted so far, once the folder is counted, and on hover how
   * that splits. Empty (but there) while nothing is known.
   */
  private sizeHtml(p: Project): string {
    const cell = (text: string, title = "") => `<span class="size"${title ? ` title="${escapeHtml(title)}"` : ""}>${text}</span>`;
    const store = this.ctx.worktrees;
    if (p.worktreeOf) {
      const own = store.size(p.path);
      return cell(own === undefined ? "" : formatSize(own));
    }
    const folder = this.ctx.sizes.get(p.path);
    if (folder === undefined) return cell("");
    // A worktree inside the folder that its count did not leave out is already in `folder`.
    const left = this.ctx.sizes.skipped(p.path);
    const sized = this.all.filter(
      (w) => w.worktreeOf === p.path && store.size(w.path) !== undefined && (!inside(w, p) || left.includes(w.path)),
    );
    const merged = sized.filter((w) => {
      const s = store.state(w.path);
      return !!s?.merged && s.dirty === 0;
    });
    const sum = (list: Project[]) => list.reduce((total, w) => total + (store.size(w.path) ?? 0), 0);
    const lines = [t("palette.sizeFolder", { size: formatSize(folder) })];
    if (sized.length) lines.push(t("palette.sizeWorktrees", { n: sized.length, size: formatSize(sum(sized)) }));
    if (merged.length) lines.push(t("palette.sizeMerged", { n: merged.length, size: formatSize(sum(merged)) }));
    return cell(formatSize(folder + sum(sized)), lines.join("\n"));
  }

  private repoHtml(repo: GithubRepo, i: number): string {
    const target = `${shortPath(this.ctx.projectsDir(), this.ctx.home())}/${repoName(repo)}`;
    return `<div class="row ${i === this.selected ? "sel" : ""}" data-i="${i}">
      <span class="dot gh"></span>
      <span class="name">${escapeHtml(repo.fullName)}</span>
      <span class="path">${t("palette.cloneTo", { path: escapeHtml(target) })}</span>
      ${repo.private ? `<span class="tag">${t("common.private")}</span>` : ""}<span class="tag gh">GitHub</span></div>`;
  }

  /**
   * Shift with ↑↓ or a click: the pick moves to row `to`, and the worktrees
   * from the range's start (the row picked when Shift began) to it are marked.
   */
  private markTo(to: number): void {
    let from = this.anchor === null ? -1 : this.indexOf(this.anchor);
    if (from < 0) {
      this.anchor = this.rowKey(this.selected);
      from = this.selected;
    }
    this.selected = to;
    this.moved = true;
    const [lo, hi] = from < to ? [from, to] : [to, from];
    this.marked = new Set(this.shown.slice(lo, hi + 1).filter(markable).map((row) => row.project.path));
  }

  private unmark(): void {
    this.marked.clear();
    this.anchor = null;
  }

  /** The marked worktrees, as the list orders them. */
  private markedProjects(): Project[] {
    return this.shown.filter((row) => markable(row) && this.marked.has(row.project.path)).map((row) => row.project);
  }

  /** ↵ with worktrees marked: a tile for each (none for one on its way out). */
  private openMarked(): void {
    const paths = this.markedProjects()
      .map((p) => p.path)
      .filter((path) => !this.ctx.removals.has(path));
    this.close();
    for (const path of paths) this.ctx.open(path, this.agent);
  }

  /** ⌘⌫ with worktrees marked: one question about them all; one with a session is left out. */
  private async removeMarked(): Promise<void> {
    const list = this.markedProjects().filter((p) => !this.ctx.removals.has(p.path));
    const busy = list.filter((p) => this.ctx.isBusy(p.path));
    if (busy.length) toast(t("palette.wtBusySome", { names: busy.map((p) => p.name).join(", ") }), { kind: "warn" });
    const free = list.filter((p) => !busy.includes(p));
    await this.askToRemove(free, "", "marked");
    // What went to the queue is unmarked; after Esc in the dialog the marks stay.
    for (const p of free) if (this.ctx.removals.has(p.path)) this.marked.delete(p.path);
    if (!this.marked.size) this.anchor = null;
    this.refresh();
  }

  /**
   * ← and → with nothing typed, like a tree: → unfolds the picked repo's
   * worktrees or its merged group; ← folds them, and on a worktree folds what
   * it is in (its group, else its repo) and picks that row.
   */
  private foldKey(open: boolean): void {
    const row = this.shown[this.selected];
    if (!row) return;
    const repo = row.parent;
    const repoRow = (path: string) => this.shown.findIndex((r) => !r.parent && r.project.path === path);
    const hideRepo = (path: string) => {
      this.collapsed.add(path);
      this.selected = repoRow(path);
    };
    if (row.fold && repo) {
      if (open) this.expanded.add(repo.path);
      else if (!this.expanded.delete(repo.path)) hideRepo(repo.path);
    } else if (!repo) {
      if (!row.worktrees) return;
      if (open) this.collapsed.delete(row.project.path);
      else this.collapsed.add(row.project.path);
    } else if (!open) {
      const group = this.shown.find((r) => r.fold && r.expanded && r.parent?.path === repo.path);
      if (group?.fold!.some((p) => p.path === row.project.path)) {
        this.expanded.delete(repo.path);
        this.selected = this.shown.indexOf(group);
      } else hideRepo(repo.path);
    }
    this.moved = true;
  }

  /**
   * ⌘← and ⌘→. With nothing typed: ⌘← hides every repo's worktrees (the pick
   * goes to the repo of the row it was on), ⌘→ shows them all, the merged
   * groups unfolded too. With a query: ⌘← rolls the worktrees found up under
   * their repos, ⌘→ lists them again; typing lists them again as well.
   */
  private foldAll(open: boolean): void {
    if (this.input.value.trim()) {
      // Results, not a tree: ⌘← puts the worktrees found under their repos' rows, ⌘→ lists them again.
      const repo = this.shown[this.selected]?.parent;
      this.rolled = !open;
      if (repo && !open) this.pickNext = `p:${repo.path}`;
      this.moved = true;
      return;
    }
    const repos = new Set(this.all.flatMap((p) => p.worktreeOf ?? []));
    if (open) {
      this.collapsed.clear();
      for (const path of repos) this.expanded.add(path);
    } else {
      this.expanded.clear();
      for (const path of repos) this.collapsed.add(path);
      const repo = this.shown[this.selected]?.parent;
      if (repo) this.selected = Math.max(0, this.shown.findIndex((r) => !r.parent && r.project.path === repo.path));
    }
    this.moved = true;
  }

  /** ← or → in the field: the caret moves (⇧ selects, ⌥ or Ctrl by words); any other chord is left alone. */
  private caretKey(e: KeyboardEvent): void {
    const word = PLATFORM === "mac" ? e.altKey : e.ctrlKey;
    const other = PLATFORM === "mac" ? e.ctrlKey || e.metaKey : e.altKey || e.metaKey;
    const { selectionStart: start, selectionEnd: end } = this.input;
    if (other || start === null || end === null || start === undefined || end === undefined) return;
    const sel = moveCaret(this.input.value, { start, end, direction: this.input.selectionDirection ?? "none" }, { step: e.key === "ArrowLeft" ? -1 : 1, extend: e.shiftKey, word });
    this.input.setSelectionRange(sel.start, sel.end, sel.direction);
    e.preventDefault();
  }

  /** ⌘⌫: kill the session; without one, remove the worktree (or a repo's merged ones). */
  private removeKey(row: Row): void {
    const p = row.project;
    const queued = (x: Project) => this.ctx.removals.has(x.path);
    if (row.fold) void this.askToRemove(row.fold.filter((x) => !queued(x)), row.parent?.name ?? "", "merged");
    else if (this.ctx.isRunning(p.path, this.agent)) this.ctx.kill(p.path, this.agent);
    else if (!p.worktreeOf || queued(p)) return;
    else if (this.ctx.isBusy(p.path)) toast(t("palette.wtBusy"), { kind: "warn" });
    else void this.askToRemove([p], row.parent?.name ?? "", "one");
  }

  /**
   * Asks, then hands the worktrees to the queue and returns: deleting can
   * take minutes, and the palette stays usable (more can be queued) meanwhile.
   */
  private async askToRemove(list: Project[], parentName: string, kind: RemoveKind): Promise<void> {
    if (!list.length) return;
    this.asking = true;
    const ctx = { store: this.ctx.worktrees, removals: this.ctx.removals, ask: choiceBox, stillAsking: () => this.el !== null };
    // Worktrees of a whole list (no repo of their own to name): each one says whose it is.
    const of = (p: Project) => (parentName ? undefined : this.all.find((x) => x.path === p.worktreeOf)?.name);
    const asked = list.map((p) => ({ path: p.path, name: p.name, of: of(p) }));
    await confirmRemoval(ctx, asked, parentName, kind).finally(() => (this.asking = false));
    if (!this.el) return;
    this.input.focus();
    this.refresh();
  }

  private onKey(e: KeyboardEvent): void {
    if (this.asking) return;
    const count = this.shown.length + this.remote.length + 3;
    const mod = PLATFORM === "mac" ? e.metaKey : e.ctrlKey;
    if (e.key === "Tab" && e.ctrlKey) {
      this.setView(nextView(this.view, this.railIds, e.shiftKey));
    } else if (mod && e.shiftKey && e.key === (PLATFORM === "mac" ? "Backspace" : "Delete")) {
      // Every merged worktree of the list at once; off macOS Ctrl⇧⌫ quits desk, so Delete.
      const list = this.listedRemovable();
      if (list.length) void this.askToRemove(list, "", "merged");
      else if (this.view === "wt" || this.view === "wtClean") toast(t("palette.wtNoneMerged"), { kind: "warn" });
    } else if (e.key === "Tab") {
      const ids = this.ctx.agents().filter(usable).map((a) => a.id);
      const i = ids.indexOf(this.agent);
      this.agent = ids[(i + (e.shiftKey ? ids.length - 1 : 1)) % ids.length] ?? "claude";
    } else if (e.shiftKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      // A range does not wrap around: it stops at the first and the last row.
      this.markTo(Math.min(Math.max(this.selected + (e.key === "ArrowDown" ? 1 : -1), 0), count - 1));
    } else if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) {
      this.selected = (this.selected + 1) % count;
      this.moved = true;
      this.unmark();
    } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) {
      this.selected = (this.selected - 1 + count) % count;
      this.moved = true;
      this.unmark();
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && allKey(e)) {
      // With ⌘ the whole tree at once: every repo's worktrees and every merged group.
      this.foldAll(e.key === "ArrowRight");
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !this.input.value.trim()) {
      // Nothing typed, so nothing for the caret to move over: the arrows fold the tree.
      this.foldKey(e.key === "ArrowRight");
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      // Text in the field: the arrow is the caret's. Left to the webview it
      // types its own character (a box) into the field, so it is moved here.
      this.caretKey(e);
      return;
    } else if (e.key === "Enter" && (PLATFORM === "mac" ? e.metaKey : e.ctrlKey)) {
      const row = this.shown[this.selected];
      if (row) this.ctx.toggleAutostart(row.project.path, this.agent);
    } else if (e.key === "Backspace" && (PLATFORM === "mac" ? e.metaKey : e.ctrlKey)) {
      const row = this.shown[this.selected];
      if (this.marked.size) void this.removeMarked();
      else if (row) this.removeKey(row);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (this.marked.size) this.openMarked();
      else void this.activate();
      return;
    } else if (e.key === "Escape") {
      // The first Esc unmarks; the palette closes on the next.
      if (!this.marked.size) return this.close();
      this.unmark();
    } else {
      return;
    }
    e.preventDefault();
    this.refresh();
  }

  private async activate(): Promise<void> {
    if (this.waitingGithub) return; // Enter again while GitHub is asked
    const group = this.shown[this.selected];
    if (group?.fold) {
      // ↵ on a repo's merged worktrees shows or hides them; the row stays picked.
      const repo = group.parent!.path;
      if (!this.expanded.delete(repo)) this.expanded.add(repo);
      this.moved = true;
      this.refresh();
      return;
    }
    // Enter fell on "New project" only because nothing is called what you
    // typed. GitHub may have it in a list still on its way or older than the
    // repo (made a minute ago): ask it first, instead of an empty folder.
    if (!this.moved && this.input.value.trim() && !this.shown.length && !this.remote.length) {
      this.waitingGithub = true;
      this.refresh();
      const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), ENTER_WAIT_MS));
      const fresh = await Promise.race([this.ctx.repos(ENTER_FRESH_MS), timeout]).catch(() => null);
      this.waitingGithub = false;
      if (!this.el) return;
      if (fresh) {
        this.repos = fresh;
        this.reposState = "ok";
      } else if (this.reposState === "loading") {
        this.reposState = "failed";
      }
      this.refresh(); // a repo of that name is now the picked row
    }
    const row = this.shown[this.selected];
    if (row && this.ctx.removals.has(row.project.path)) {
      // No tile in a folder that is on its way out.
      toast(t("palette.wtBeingRemoved"), { kind: "warn" });
      return;
    }
    const repo = this.remote[this.selected - this.shown.length];
    const action = this.selected - this.shown.length - this.remote.length; // 0 new project, 1 add folder, 2 loose question
    const query = this.input.value.trim();
    this.close();
    if (row) {
      // A worktree's opens go to its repo: "Frequent" lists projects.
      this.ctx.opens.record(row.project.worktreeOf ?? row.project.path);
      this.ctx.open(row.project.path, this.agent);
    } else if (repo) this.ctx.cloneRepo(repo, this.agent);
    else if (action === 0) this.ctx.newProject(this.agent, query || undefined);
    else if (action === 1) this.ctx.addFolder();
    else this.ctx.chat(this.agent);
  }
}

/** ⌘ alone on macOS; elsewhere Ctrl⇧, as desk writes ⌘ there. */
function allKey(e: KeyboardEvent): boolean {
  return PLATFORM === "mac" ? e.metaKey && !e.shiftKey && !e.ctrlKey && !e.altKey : e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey;
}

/** Rows whose HTML differs between two drawings; null when their number changed (draw them all). */
export function changedRows(before: string[], after: string[]): number[] | null {
  if (before.length !== after.length) return null;
  return after.flatMap((html, i) => (html === before[i] ? [] : [i]));
}

/** `w` lies inside the folder of `p`. */
function inside(w: Project, p: Project): boolean {
  return w.path.startsWith(p.path + "/") || w.path.startsWith(p.path + "\\");
}

function removing(): string {
  return `<span class="tag removing">${t("palette.tagRemoving")}</span>`;
}

/** A worktree's own row: what Shift can mark (not a repo, a folded group, GitHub or an action). */
function markable(row: Row): boolean {
  return !row.fold && !!row.project.worktreeOf;
}

/** Installed, or a built-in desk installs on first use. */
function usable(a: AgentInfo): boolean {
  return a.installed || a.installable;
}
