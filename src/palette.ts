// ⌘P project palette: search, Tab picks the agent, Enter opens a tile,
// ⌘Enter toggles autostart, ⌘⌫ kills a running session.
import type { AgentInfo, GithubRepo, Project } from "./api";
import { exactRepo, matchRepos, repoName } from "./github";
import { t } from "./i18n";
import { ago, rows, shortPath, type Row } from "./projects";
import { escapeHtml } from "./tile";
import { keysIn } from "./keys";
import { PLATFORM, shortcut } from "./platform";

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
}

const MAX_ROWS = 200;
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
  private agent = "claude";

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
      <div class="dialog palette">
        <input type="text" spellcheck="false" autocomplete="off" />
        <div class="list"></div>
        <footer><span class="agent-pick"></span><kbd>↵</kbd> ${t("palette.open")} <kbd>${shortcut("⌘↵")}</kbd> ${t("palette.autostart")} <kbd>${shortcut("⌘⌫")}</kbd> ${t("palette.kill")} <kbd>esc</kbd> ${t("common.close")}</footer>
      </div>`;
    this.input = this.el.querySelector("input")!;
    this.list = this.el.querySelector(".list")!;
    this.selected = 0;
    this.moved = false;
    this.waitingGithub = false;
    this.input.addEventListener("input", () => {
      this.selected = 0;
      this.moved = false;
      this.refresh();
    });
    this.input.addEventListener("keydown", (e) => this.onKey(e));
    this.el.addEventListener("mousedown", (e) => {
      if (e.target === this.el) this.close();
    });
    this.list.addEventListener("click", (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>("[data-i]");
      if (!row) return;
      this.selected = Number(row.dataset.i);
      this.moved = true;
      void this.activate();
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
  }

  close(): void {
    this.el?.remove();
    this.el = null;
  }

  /** Re-render after open/running/autostart state changed. */
  refresh(): void {
    if (!this.el) return;
    const q = this.input.value;
    this.input.placeholder = t("palette.placeholder");
    // A row picked by hand stays picked when the GitHub list comes and moves the rows.
    const keep = this.moved ? this.rowKey(this.selected) : null;
    const r = rows(this.all, q);
    this.shown = r.slice(0, MAX_ROWS);
    const local = new Set(this.all.map((p) => p.name.toLowerCase()));
    this.remote = matchRepos(this.repos, q, 5).filter((repo) => !local.has(repoName(repo).toLowerCase()));
    const n = this.shown.length + this.remote.length;
    if (keep === null) this.selected = this.defaultRow(q);
    else this.selected = Math.max(0, this.indexOf(keep));
    this.selected = Math.min(this.selected, n + 2); // three action rows at the end
    const items = this.shown.map((row, i) => this.rowHtml(row, i));
    items.push(...this.remote.map((repo, i) => this.repoHtml(repo, this.shown.length + i)));
    // Not a row to pick: says GitHub may still add some. While Enter waits for
    // GitHub it is the lit row, not "New project".
    if (this.waitingGithub) {
      items.push(`<div class="row gh-wait sel"><span class="dot gh"></span>${t("palette.githubChecking", { name: escapeHtml(q.trim()) })}</div>`);
    } else if (q.trim() && this.reposState === "loading") {
      items.push(`<div class="row gh-wait"><span class="dot gh"></span>GitHub: ${t("newProject.loadingRepos")}</div>`);
    }
    const lit = this.waitingGithub ? -1 : this.selected;
    items.push(
      `<div class="row action ${lit === n ? "sel" : ""}" data-i="${n}">${t("palette.newProject")}</div>`,
      `<div class="row action ${lit === n + 1 ? "sel" : ""}" data-i="${n + 1}">${t("palette.addFolder")}</div>`,
      `<div class="row action ${lit === n + 2 ? "sel" : ""}" data-i="${n + 2}">${t("palette.chat", { keys: keysIn("⌘R") })}</div>`,
    );
    const agents = this.ctx.agents().filter(usable);
    if (!agents.some((a) => a.id === this.agent)) this.agent = agents[0]?.id ?? "claude";
    this.el.querySelector(".agent-pick")!.innerHTML = `<kbd>⇥</kbd> agent: ${agents
      .map(
        (a) =>
          `<span class="${a.id === this.agent ? "on" : ""}"${a.installed ? "" : ` title="${t("common.installsOnOpen")}"`}>${escapeHtml(a.id)}${a.installed ? "" : " ↓"}</span>`,
      )
      .join(" ")}`;
    this.list.innerHTML = items.join("");
    this.list.querySelector(".sel")?.scrollIntoView({ block: "nearest" });
  }

  /** Enter's row until you move: a project or repo called exactly what you
   *  typed (a local one first), else the best match on top. */
  private defaultRow(q: string): number {
    const name = q.trim().toLowerCase();
    if (!name) return 0;
    const local = this.shown.findIndex((r) => r.project.name.toLowerCase() === name);
    if (local >= 0) return local;
    const repo = exactRepo(this.remote, name);
    return repo >= 0 ? this.shown.length + repo : 0;
  }

  /** What row `i` is, apart from where it stands. */
  private rowKey(i: number): string {
    const repoAt = i - this.shown.length;
    if (i < this.shown.length) return `p:${this.shown[i]!.project.path}`;
    if (repoAt < this.remote.length) return `r:${this.remote[repoAt]!.fullName}`;
    return `a:${repoAt - this.remote.length}`;
  }

  private indexOf(key: string): number {
    if (key.startsWith("p:")) return this.shown.findIndex((r) => `p:${r.project.path}` === key);
    if (key.startsWith("r:")) {
      const i = this.remote.findIndex((r) => `r:${r.fullName}` === key);
      return i < 0 ? -1 : this.shown.length + i;
    }
    return this.shown.length + this.remote.length + Number(key.slice(2));
  }

  private rowHtml(row: Row, i: number): string {
    const p = row.project;
    const open = this.ctx.isOpen(p.path, this.agent);
    const tags = [
      open ? `<span class="tag open">${t("palette.tagOpen")}</span>` : "",
      !open && this.ctx.isRunning(p.path, this.agent) ? `<span class="tag run">${t("palette.tagRunning")}</span>` : "",
      this.ctx.isAutostart(p.path, this.agent) ? `<span class="tag auto">${t("palette.tagAutostart")}</span>` : "",
    ].join("");
    const name = row.parent && !this.input.value.trim() ? `<span class="wt">↳</span> ${escapeHtml(p.name)}` : escapeHtml(p.name);
    const parent = row.parent ? `<span class="dim"> · worktree ${escapeHtml(row.parent.name)}</span>` : "";
    return `<div class="row ${i === this.selected ? "sel" : ""} ${row.parent ? "child" : ""}" data-i="${i}">
      <span class="dot" style="background:${this.ctx.color(p.path)}"></span>
      <span class="name">${name}${parent}</span>
      <span class="path">${escapeHtml(shortPath(p.path, this.ctx.home()))}</span>
      ${tags}<span class="age">${ago(p.lastActiveMs)}</span></div>`;
  }

  private repoHtml(repo: GithubRepo, i: number): string {
    const target = `${shortPath(this.ctx.projectsDir(), this.ctx.home())}/${repoName(repo)}`;
    return `<div class="row ${i === this.selected ? "sel" : ""}" data-i="${i}">
      <span class="dot gh"></span>
      <span class="name">${escapeHtml(repo.fullName)}</span>
      <span class="path">${t("palette.cloneTo", { path: escapeHtml(target) })}</span>
      ${repo.private ? `<span class="tag">${t("common.private")}</span>` : ""}<span class="tag gh">GitHub</span></div>`;
  }

  private onKey(e: KeyboardEvent): void {
    const count = this.shown.length + this.remote.length + 3;
    if (e.key === "Tab") {
      const ids = this.ctx.agents().filter(usable).map((a) => a.id);
      const i = ids.indexOf(this.agent);
      this.agent = ids[(i + (e.shiftKey ? ids.length - 1 : 1)) % ids.length] ?? "claude";
    } else if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) {
      this.selected = (this.selected + 1) % count;
      this.moved = true;
    } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) {
      this.selected = (this.selected - 1 + count) % count;
      this.moved = true;
    } else if (e.key === "Enter" && (PLATFORM === "mac" ? e.metaKey : e.ctrlKey)) {
      const row = this.shown[this.selected];
      if (row) this.ctx.toggleAutostart(row.project.path, this.agent);
    } else if (e.key === "Backspace" && (PLATFORM === "mac" ? e.metaKey : e.ctrlKey)) {
      const row = this.shown[this.selected];
      if (row && this.ctx.isRunning(row.project.path, this.agent)) this.ctx.kill(row.project.path, this.agent);
    } else if (e.key === "Enter") {
      e.preventDefault();
      void this.activate();
      return;
    } else if (e.key === "Escape") {
      this.close();
      return;
    } else {
      return;
    }
    e.preventDefault();
    this.refresh();
  }

  private async activate(): Promise<void> {
    if (this.waitingGithub) return; // Enter again while GitHub is asked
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
    const repo = this.remote[this.selected - this.shown.length];
    const action = this.selected - this.shown.length - this.remote.length; // 0 new project, 1 add folder, 2 loose question
    const query = this.input.value.trim();
    this.close();
    if (row) this.ctx.open(row.project.path, this.agent);
    else if (repo) this.ctx.cloneRepo(repo, this.agent);
    else if (action === 0) this.ctx.newProject(this.agent, query || undefined);
    else if (action === 1) this.ctx.addFolder();
    else this.ctx.chat(this.agent);
  }
}

/** Installed, or a built-in desk installs on first use. */
function usable(a: AgentInfo): boolean {
  return a.installed || a.installable;
}
