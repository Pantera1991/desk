// The git window's page, laid out like PhpStorm's Git Log: a toolbar, the
// branch tree on the left and the commits with their graph on the right. The
// state and the actions live in GitModel; the pure parts in git-view.ts.

import type { Commit, RefKind } from "./api";
import { menuSpot } from "./filetree";
import type { GitReport } from "./git-link";
import type { GitModel } from "./git-model";
import { branchTree, commitDate, gitFailure, labelsByCommit, type GitAction } from "./git-refs";
import {
  canPush,
  graphWidth,
  listChange,
  menuItems,
  offersPushInTerminal,
  pageState,
  rowSvg,
  tipOf,
  treeRows,
  type TreeRow,
} from "./git-view";
import { t } from "./i18n";
import { pushBox } from "./push-box";
import { escapeHtml } from "./tile";
import { textBox } from "./ui";

/** Scrolling this close to the bottom loads the next page. */
const MORE_AT_PX = 200;
/** A branch tip not loaded yet: at most this many more pages are fetched to find it. */
const TIP_PAGES = 10;

type Label = { text: string; current: boolean; kind: RefKind };

export class GitPanel {
  readonly el: HTMLElement;
  private bar: HTMLElement;
  private banner: HTMLElement;
  private result: HTMLElement;
  private body: HTMLElement;
  private tree: HTMLElement;
  private log: HTMLElement;
  private rows: HTMLElement;
  private hint: HTMLElement;
  /** Closed tree groups (git-view.ts treeRows keys). */
  private folded = new Set<string>();
  /** The tree row picked last (`data-key`). */
  private treeSel: string | null = null;
  private treeHtml = "";
  /** What the commit list shows now. */
  private drawn: { refs: GitModel["refs"]; commits: Commit[] } | null = null;
  private drawnProject: string | null = null;
  private labels = new Map<string, Label[]>();
  /** The selected commit's hash. */
  private selected: string | null = null;
  /** A newer tree click wins over an older one still loading pages. */
  private tipTicket = 0;
  /** The preview is loading or the dialog is open: a second Push does nothing. */
  private pushing = false;
  private menu: HTMLElement | null = null;
  private unlisten: () => void = () => undefined;

  constructor(
    private readonly model: GitModel,
    private readonly say: (r: GitReport) => void,
  ) {
    this.el = document.createElement("div");
    this.el.className = "git";
    this.el.innerHTML = `
      <header class="git-bar">
        <span class="git-project"></span><span class="git-head"></span><span class="git-spin" hidden></span>
        <span class="git-gap"></span>
        <button data-a="push"></button><button data-a="fetch"></button><button data-a="refresh">⟳</button>
      </header>
      <div class="git-banner" hidden></div>
      <div class="git-result" hidden><span class="git-msg"></span><button data-a="pushInTerminal"></button></div>
      <div class="git-body">
        <div class="git-tree" role="tree"></div>
        <div class="git-log"><div class="git-rows"></div></div>
      </div>
      <div class="git-hint"></div>`;
    const $ = (s: string) => this.el.querySelector<HTMLElement>(s)!;
    this.bar = $(".git-bar");
    this.banner = $(".git-banner");
    this.result = $(".git-result");
    this.body = $(".git-body");
    this.tree = $(".git-tree");
    this.log = $(".git-log");
    this.rows = $(".git-rows");
    this.hint = $(".git-hint");

    this.el.addEventListener("click", (e) => {
      const a = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-a]")?.dataset.a;
      if (a === "push") this.guard(this.openPush());
      else if (a === "fetch") this.guard(this.model.run("fetch"));
      else if (a === "refresh") {
        this.model.clearResult();
        this.guard(this.model.reload());
      } else if (a === "pushInTerminal" && this.model.project !== null && offersPushInTerminal(this.model.result)) {
        this.say({ op: "pushInTerminal", project: this.model.project, tags: this.model.pushTags });
      }
    });
    this.tree.addEventListener("click", (e) => {
      const node = this.nodeOf(e.target);
      if (node) this.pick(node);
    });
    this.tree.addEventListener("dblclick", (e) => {
      const ref = this.nodeOf(e.target)?.dataset.ref;
      const refs = this.model.refs;
      if (ref && refs && this.model.running === null && menuItems(ref, refs).some((i) => i.action === "checkout")) {
        this.guard(this.model.run("checkout", ref));
      }
    });
    this.tree.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const node = this.nodeOf(e.target);
      if (!node?.dataset.ref) return;
      const r = node.getBoundingClientRect();
      // The menu key: no pointer, so under the row.
      const at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.left + 16, y: r.bottom };
      this.openMenu(node, at.x, at.y);
    });
    this.tree.addEventListener("keydown", (e) => this.treeKey(e));
    this.tree.addEventListener("scroll", () => this.closeMenu());
    this.log.addEventListener("scroll", () => {
      this.closeMenu();
      const l = this.log;
      if (l.scrollTop + l.clientHeight >= l.scrollHeight - MORE_AT_PX) this.guard(this.model.more());
    });
    this.rows.addEventListener("click", (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>(".git-row");
      if (row) this.select(row.dataset.hash!);
    });
  }

  /** Draw the model's state; the commit list only as far as it changed. */
  render(): void {
    const m = this.model;
    // Another project: nothing of the old one stays picked (tree and list read these below).
    if (m.project !== this.drawnProject) {
      this.drawnProject = m.project;
      this.selected = null;
      this.treeSel = null;
      this.tipTicket++;
      this.log.scrollTop = 0;
    }
    const state = pageState(m);
    const running = m.running !== null;
    this.el.querySelector(".git-project")!.textContent = m.project?.split(/[\\/]/).filter(Boolean).pop() ?? "";
    this.el.querySelector(".git-head")!.textContent = m.refs ? (m.refs.head ?? (m.refs.headCommit ?? "").slice(0, 7)) : "";
    this.el.querySelector<HTMLElement>(".git-spin")!.hidden = !running;
    const fetch = this.bar.querySelector<HTMLButtonElement>('[data-a="fetch"]')!;
    const refresh = this.bar.querySelector<HTMLButtonElement>('[data-a="refresh"]')!;
    const pushBtn = this.bar.querySelector<HTMLButtonElement>('[data-a="push"]')!;
    pushBtn.textContent = t("gitWin.push");
    pushBtn.disabled = this.pushing || !canPush(m);
    fetch.textContent = t("gitWin.fetch");
    refresh.title = t("gitWin.refresh");
    refresh.setAttribute("aria-label", t("gitWin.refresh"));
    fetch.disabled = running || state !== "repo";
    refresh.disabled = running || m.project === null;
    for (const b of this.menu?.querySelectorAll("button") ?? []) b.disabled = running;

    this.banner.hidden = !m.refs?.merging;
    this.banner.textContent = t("gitWin.merging");
    const said = m.result ?? (m.error !== null && state === "repo" ? { ok: false, message: m.error, terminal: false, action: null } : null);
    const offer = offersPushInTerminal(said);
    this.result.hidden = !said?.message && !offer;
    this.result.classList.toggle("fail", !!said && !said.ok);
    this.result.querySelector(".git-msg")!.textContent = said?.message ?? "";
    const push = this.result.querySelector<HTMLButtonElement>('[data-a="pushInTerminal"]')!;
    push.hidden = !offer;
    push.textContent = t("gitWin.pushInTerminal");
    push.disabled = running;

    this.body.hidden = state !== "repo";
    this.hint.hidden = state === "repo";
    this.hint.textContent = state === "noProject" ? t("gitWin.noProject") : state === "notRepo" ? t("gitWin.notRepo") : "";
    this.hint.title = state === "notRepo" ? (m.error ?? "") : "";
    if (state !== "repo") this.closeMenu();
    this.renderTree();
    this.renderList();
  }

  private renderTree(): void {
    const refs = this.model.refs;
    const rows = refs ? treeRows(branchTree(refs), this.folded) : [];
    const keys = rows.map((r) => (r.kind === "group" ? `g:${r.key}` : `b:${r.ref}`));
    // Tab reaches the tree on its picked row, or on the first one.
    const tab = this.treeSel !== null && keys.includes(this.treeSel) ? this.treeSel : keys[0];
    const html = rows.map((r, i) => this.nodeHtml(r, keys[i], keys[i] === tab)).join("");
    if (html === this.treeHtml) return;
    const focused = this.nodeOf(document.activeElement)?.dataset.key;
    this.treeHtml = html;
    this.tree.innerHTML = html;
    if (focused) this.tree.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus();
  }

  private nodeHtml(r: TreeRow, key: string, tab: boolean): string {
    const pad = `style="padding-left:calc(${8 + r.depth * 14}px * var(--ui-scale))"`;
    const sel = key === this.treeSel;
    const attrs = `role="treeitem" aria-selected="${sel}" tabindex="${tab ? 0 : -1}" data-key="${escapeHtml(key)}" ${pad}`;
    if (r.kind === "group") {
      return `<div class="git-node group${r.open ? " open" : ""}${sel ? " sel" : ""}" aria-expanded="${r.open}" ${attrs} data-group="${escapeHtml(r.key)}"><span class="git-fold">›</span>${escapeHtml(r.label)}</div>`;
    }
    const icon = r.current ? `<span class="git-tag cur"></span>` : r.favorite ? `<span class="git-star">★</span>` : `<span class="git-icon"></span>`;
    return `<div class="git-node${r.current ? " current" : ""}${sel ? " sel" : ""}" ${attrs} data-ref="${escapeHtml(r.ref)}">${icon}<span class="git-name">${escapeHtml(r.label)}</span></div>`;
  }

  private renderList(): void {
    const m = this.model;
    const now = { refs: m.refs, commits: m.commits };
    const change = listChange(this.drawn, now);
    if (change === "same") return;
    const from = change === "append" ? this.drawn!.commits.length : 0;
    if (change === "full") this.labels = m.refs ? labelsByCommit(m.refs) : new Map();
    const html = m.commits
      .slice(from)
      .map((c, i) => this.rowHtml(c, from + i))
      .join("");
    if (change === "full") this.rows.innerHTML = html;
    else this.rows.insertAdjacentHTML("beforeend", html);
    this.rows.style.setProperty("--graph-w", `${graphWidth(m.rows)}px`);
    this.drawn = now;
  }

  private rowHtml(c: Commit, i: number): string {
    const row = this.model.rows[i];
    const labels = (this.labels.get(c.hash) ?? [])
      .map((l) => `<span class="git-label ${l.kind}${l.current ? " cur" : ""}">${escapeHtml(l.text)}</span>`)
      .join("");
    const sel = c.hash === this.selected ? " sel" : "";
    return `<div class="git-row${sel}" data-hash="${escapeHtml(c.hash)}">
      <span class="git-g">${row ? rowSvg(row) : ""}</span>
      <span class="git-subject"><span class="git-text${c.parents.length > 1 ? " muted" : ""}">${escapeHtml(c.subject)}</span>${
        labels ? `<span class="git-labels">${labels}</span>` : ""
      }</span>
      <span class="git-author">${escapeHtml(c.author)}</span>
      <span class="git-date">${commitDate(c.time)}</span></div>`;
  }

  private nodeOf(target: EventTarget | Element | null): HTMLElement | null {
    return target instanceof Element ? target.closest<HTMLElement>(".git-node") : null;
  }

  /** A tree row was clicked or entered: fold a group, or show a branch's tip. */
  private pick(node: HTMLElement): void {
    const group = node.dataset.group;
    if (group !== undefined && !this.folded.delete(group)) this.folded.add(group);
    this.treeSel = node.dataset.key!;
    node.focus();
    this.renderTree();
    if (group === undefined) this.guard(this.showTip(node.dataset.ref!));
  }

  /** A promise nobody waits for: its failure goes to the result line, not to the console. */
  private guard(p: Promise<unknown>): void {
    p.catch((e: unknown) => this.model.fail(gitFailure(e).message));
  }

  /** Select the commit `ref` points at, loading more pages while it is not in yet. */
  private async showTip(ref: string): Promise<void> {
    const m = this.model;
    const hash = m.refs ? tipOf(ref, m.refs) : null;
    const ticket = ++this.tipTicket;
    const project = m.project;
    const found = hash !== null && (await m.loadUntil(hash, TIP_PAGES));
    if (ticket !== this.tipTicket || m.project !== project) return;
    this.select(found ? hash : null);
    this.rows.querySelector(".git-row.sel")?.scrollIntoView({ block: "center" });
  }

  private select(hash: string | null): void {
    this.selected = hash;
    for (const r of this.rows.querySelectorAll(".git-row.sel")) r.classList.remove("sel");
    if (hash) this.rows.querySelector(`.git-row[data-hash="${CSS.escape(hash)}"]`)?.classList.add("sel");
  }

  private treeKey(e: KeyboardEvent): void {
    const node = this.nodeOf(e.target);
    if (!node) return;
    const group = node.dataset.group;
    const move = (to: Element | null) => (to as HTMLElement | null)?.focus();
    if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      if (!node.dataset.ref) return;
      const r = node.getBoundingClientRect();
      this.openMenu(node, r.left + 16, r.bottom);
    } else if (e.key === "ArrowDown") move(node.nextElementSibling);
    else if (e.key === "ArrowUp") move(node.previousElementSibling);
    else if (e.key === "Enter") this.pick(node);
    else if (group !== undefined && e.key === (this.folded.has(group) ? "ArrowRight" : "ArrowLeft")) this.pick(node);
    else return;
    e.preventDefault();
  }

  /** The branch menu at (x, y), kept inside the window; disabled while an action runs. */
  private openMenu(node: HTMLElement, x: number, y: number): void {
    this.closeMenu();
    const ref = node.dataset.ref!;
    const refs = this.model.refs;
    const items = refs ? menuItems(ref, refs) : [];
    if (!items.length) return;
    node.focus();
    const running = this.model.running !== null;
    const menu = document.createElement("div");
    menu.className = "tree-menu";
    menu.setAttribute("role", "menu");
    menu.innerHTML = items
      .map((i) => `<button role="menuitem" data-m="${i.action}"${running ? " disabled" : ""}>${escapeHtml(i.label)}</button>`)
      .join("");
    document.body.append(menu);
    const spot = menuSpot(x, y, menu.getBoundingClientRect(), this.el.getBoundingClientRect());
    menu.style.left = `${spot.left}px`;
    menu.style.top = `${spot.top}px`;
    this.menu = menu;
    const done = (back: boolean) => {
      this.closeMenu();
      if (back && node.isConnected) node.focus();
    };
    menu.addEventListener("click", (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-m]");
      if (!b || b.disabled) return;
      done(true);
      this.guard(this.act(b.dataset.m as GitAction, ref));
    });
    menu.addEventListener("keydown", (e) => {
      const buttons = [...menu.querySelectorAll<HTMLElement>("button")];
      const at = buttons.indexOf(document.activeElement as HTMLElement);
      if (e.key === "Escape" || e.key === "Tab") done(true);
      else if (e.key === "ArrowDown") buttons[(at + 1) % buttons.length].focus();
      else if (e.key === "ArrowUp") buttons[(at - 1 + buttons.length) % buttons.length].focus();
      else return;
      e.preventDefault();
    });
    // A press anywhere else, or the window losing the focus, closes it.
    const outside = (e: Event) => {
      if (!menu.contains(e.target as Node)) done(false);
    };
    const away = () => done(false);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("blur", away);
    this.unlisten = () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("blur", away);
    };
    // Disabled buttons take no focus: the menu itself keeps the keys then.
    menu.tabIndex = -1;
    (menu.querySelector<HTMLElement>("button:not([disabled])") ?? menu).focus();
  }

  private closeMenu(): void {
    if (!this.menu) return;
    this.unlisten();
    this.unlisten = () => undefined;
    this.menu.remove();
    this.menu = null;
  }

  private async act(action: GitAction, ref: string): Promise<void> {
    if (action === "newBranch") {
      const name = await textBox(t("gitWin.branchName"), { placeholder: "feat/…" });
      if (name) await this.model.run("newBranch", undefined, name);
    } else if (action === "push") await this.openPush();
    else await this.model.run(action, ref);
  }

  /** The preview, then the dialog, then the push with the tags it chose. */
  private async openPush(): Promise<void> {
    if (this.pushing) return;
    const project = this.model.project;
    if (project === null) return;
    this.pushing = true;
    this.render();
    try {
      const p = await this.model.preview();
      // The window may have moved to another project while the preview loaded.
      if (p === null || this.model.project !== project) return;
      const name = project.split(/[\\/]/).filter(Boolean).pop() ?? project;
      const tags = await pushBox(name, p);
      if (tags !== null && this.model.project === project) await this.model.run("push", undefined, undefined, tags);
    } finally {
      this.pushing = false;
      this.render();
    }
  }
}
