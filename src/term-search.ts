// The terminal search (⌃⌘F, Ctrl+Alt+F elsewhere): a bar over a tile's
// terminal that finds text in the session's history, drawn like the editor's
// search bar (search-panel.ts). Where the history is decides how:
// - tmux sessions (macOS, Linux) keep it in tmux, not in xterm.js (tmux draws
//   on the alternate screen, so xterm.js holds just the visible rows): tmux's
//   copy mode searches there, scrolls the pane and marks the matches (tmux.rs);
// - desk's own sessions (Windows) keep it in xterm.js: its search addon.
// Both ignore case for a text in lowercase and match it exactly once it has a
// capital letter (tmux's rule, kept in xterm.js too).

import { SearchAddon, type ISearchOptions } from "@xterm/addon-search";
import type { IDisposable, ITheme, Terminal } from "@xterm/xterm";
import { api, type SearchFound, type SearchStep } from "./api";
import { t, tn } from "./i18n";

/** What the bar shows after a search. */
export interface SearchResult {
  /** A match is shown: scrolled to and marked. */
  found: boolean;
  /** Matches in the whole history; null when the terminal cannot tell. */
  count: number | null;
  /** 1-based place of the shown match among them, top to bottom; null when unknown. */
  index: number | null;
  /** Counting stopped early: at least `count`. */
  partial: boolean;
}

export const NOT_FOUND: SearchResult = { found: false, count: null, index: null, partial: false };

/** Finds text in one terminal; results come back through the `report` it was made with. */
export interface SearchEngine {
  find(text: string, step: SearchStep): void;
  /** Back to the live terminal, nothing marked. */
  end(): Promise<void>;
  dispose(): void;
}

let inTmux = true;

/** Whether sessions live in tmux (bootstrap's `persistent`): which engine a new bar uses. */
export function setSearchInTmux(on: boolean): void {
  inTmux = on;
}

export function searchInTmux(): boolean {
  return inTmux;
}

/** A capital letter makes the search exact; lowercase ignores case. */
export function exactCase(text: string): boolean {
  return text !== text.toLowerCase();
}

/** The count in the bar: "3/17", "17" (no place known), "1000+", "0" for none; "" before a search. */
export function countLabel(r: SearchResult | null): string {
  if (!r) return "";
  if (!r.found) return "0";
  if (r.count === null) return "";
  const total = `${r.count}${r.partial ? "+" : ""}`;
  return r.index !== null && !r.partial ? `${r.index}/${total}` : total;
}

/** The count's tooltip, in words. */
export function countTitle(r: SearchResult | null): string {
  if (!r) return "";
  if (!r.found) return t("termSearch.none");
  if (r.count === null) return "";
  return r.partial ? t("termSearch.atLeast", { n: r.count }) : tn("termSearch.count", r.count);
}

/** tmux's answer as the bar's result (it never knows the match's place). */
export function fromTmux(f: SearchFound | null): SearchResult {
  if (!f?.found) return NOT_FOUND;
  return { found: true, count: f.count, index: null, partial: f.partial };
}

/**
 * tmux's copy mode, one tmux call at a time: steps run in order, and a new
 * text drops the calls still waiting for an older one.
 */
export class TmuxSearch implements SearchEngine {
  private chain: Promise<void> = Promise.resolve();
  /** Bumped by a new text and by end(): calls queued before it are skipped. */
  private gen = 0;
  /** The pane may be in copy mode: end() has to take it out. */
  private active = false;

  constructor(
    private slug: () => string,
    private report: (r: SearchResult) => void,
  ) {}

  find(text: string, step: SearchStep): void {
    if (step === "first") this.gen++;
    const gen = this.gen;
    this.active = true;
    this.chain = this.chain.then(async () => {
      if (gen !== this.gen) return;
      const found = await api.termSearch(this.slug(), text, step).catch(() => null);
      if (gen === this.gen) this.report(fromTmux(found));
    });
  }

  end(): Promise<void> {
    this.gen++;
    if (this.active) {
      this.active = false;
      this.chain = this.chain.then(() => api.termSearchEnd(this.slug()).catch(() => undefined));
    }
    return this.chain;
  }

  dispose(): void {
    void this.end();
  }
}

/** Highlights of the matches: more than this are counted as "1000+". */
const HIGHLIGHT_LIMIT = 1000;

/** "#rgb" / "#rrggbb" / "#rrggbbaa" as [r, g, b]; null for anything else. */
export function rgb(color: string | undefined): [number, number, number] | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color?.trim() ?? "");
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1].slice(0, 6);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

/** `share` of `over` laid on `base`, as "#rrggbb" (the addon takes no other form). */
export function mix(base: string | undefined, over: string | undefined, share: number, fallback: string): string {
  const a = rgb(base);
  const b = rgb(over);
  if (!a || !b) return fallback;
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * share).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * The marks in the theme's colors, as tmux's copy mode draws them: every match
 * in cyan, the shown one in magenta. Mixed into the background, since the
 * addon cannot darken the text over them as tmux does.
 */
export function decorations(theme: ITheme | undefined): NonNullable<ISearchOptions["decorations"]> {
  const cyan = theme?.cyan ?? "#56b6c2";
  const magenta = theme?.magenta ?? "#c678dd";
  return {
    matchBackground: mix(theme?.background, cyan, 0.4, "#2f5f66"),
    matchOverviewRuler: mix(cyan, cyan, 1, "#56b6c2"),
    activeMatchBackground: mix(theme?.background, magenta, 0.6, "#7a4a8c"),
    activeMatchBorder: mix(magenta, magenta, 1, "#c678dd"),
    activeMatchColorOverviewRuler: mix(magenta, magenta, 1, "#c678dd"),
  };
}

/** xterm.js's search addon, over the terminal's own history (desk's sessions). */
export class XtermSearch implements SearchEngine {
  private addon = new SearchAddon({ highlightLimit: HIGHLIGHT_LIMIT });
  private sub: IDisposable;
  private last = { resultIndex: -1, resultCount: 0 };
  /** Inside find(): its own result is reported once it returns. */
  private finding = false;

  constructor(
    private term: Terminal,
    private report: (r: SearchResult) => void,
  ) {
    term.loadAddon(this.addon);
    // Also after new output: the addon counts and marks again by itself.
    this.sub = this.addon.onDidChangeResults((e) => {
      this.last = e;
      if (!this.finding) this.report(this.result(e.resultCount > 0));
    });
  }

  private result(found: boolean): SearchResult {
    const { resultIndex, resultCount } = this.last;
    if (!found) return NOT_FOUND;
    const partial = resultCount >= HIGHLIGHT_LIMIT;
    return { found, count: resultCount, index: resultIndex >= 0 ? resultIndex + 1 : null, partial };
  }

  find(text: string, step: SearchStep): void {
    const opts: ISearchOptions = { caseSensitive: exactCase(text), decorations: decorations(this.term.options.theme) };
    // A new text starts from the end: the newest match first.
    if (step === "first") this.term.clearSelection();
    this.finding = true;
    try {
      const found = step === "newer" ? this.addon.findNext(text, opts) : this.addon.findPrevious(text, opts);
      this.report(this.result(found));
    } finally {
      this.finding = false;
    }
  }

  async end(): Promise<void> {
    this.addon.clearDecorations();
    this.term.clearSelection();
  }

  dispose(): void {
    this.sub.dispose();
    this.addon.dispose();
  }
}

/** How long typing settles before the search runs (each one is a tmux call there). */
const TYPING_MS = 120;

export interface TermSearchContext {
  /** The engine for this terminal, made when the bar first opens. */
  engine(report: (r: SearchResult) => void): SearchEngine;
  /** The bar closed: the terminal takes the keys again. */
  closed(): void;
}

/** The bar itself, at the top right of a tile's terminal. */
export class TermSearch {
  readonly el: HTMLElement;
  private input: HTMLInputElement;
  private count: HTMLElement;
  private engine: SearchEngine | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The text the last new search was for ("" = none running). */
  private searched = "";
  private opened = false;

  constructor(private ctx: TermSearchContext) {
    this.el = document.createElement("div");
    this.el.className = "term-search desk-search";
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="ds-row">
        <div class="ds-field">
          <input class="ds-input" type="text" spellcheck="false" autocomplete="off" />
          <span class="ds-count"></span>
        </div>
        <button type="button" class="ds-btn" data-s="older">↑</button>
        <button type="button" class="ds-btn" data-s="newer">↓</button>
        <button type="button" class="ds-btn ds-close" data-s="close">×</button>
      </div>`;
    this.input = this.el.querySelector("input")!;
    this.count = this.el.querySelector(".ds-count")!;
    this.relabel();
    // A click on a button keeps the focus in the field (WebKit would move it to <body>).
    this.el.addEventListener("mousedown", (e) => {
      if ((e.target as HTMLElement).closest("button")) e.preventDefault();
    });
    this.el.addEventListener("click", (e) => {
      const s = (e.target as HTMLElement).closest<HTMLElement>("[data-s]")?.dataset.s;
      if (s === "close") this.close();
      else if (s === "older" || s === "newer") this.step(s);
    });
    this.input.addEventListener("input", () => {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.searchNow(), TYPING_MS);
    });
    this.input.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        this.close();
      } else if (e.key === "Enter") {
        e.preventDefault();
        this.step(e.shiftKey ? "newer" : "older");
      }
    });
  }

  get isOpen(): boolean {
    return this.opened;
  }

  /** Show the bar with `seed` (the selection) or the last text, ready to type. */
  open(seed?: string): void {
    const again = !this.opened;
    this.opened = true;
    this.el.hidden = false;
    if (seed && seed !== this.input.value) {
      this.input.value = seed;
      this.searchNow();
    } else if (again && this.input.value) this.searchNow(); // marked again, from the end
    this.input.focus();
    this.input.select();
  }

  /** Hide the bar; the terminal goes back to its live output. Resolves once it has. */
  close(): Promise<void> {
    if (!this.opened) return Promise.resolve();
    this.opened = false;
    this.el.hidden = true;
    clearTimeout(this.timer);
    this.searched = "";
    this.show(null);
    const done = this.engine?.end() ?? Promise.resolve();
    this.ctx.closed();
    return done;
  }

  /** Tooltips in the current language (Options changed it). */
  relabel(): void {
    this.input.placeholder = t("termSearch.placeholder");
    this.input.setAttribute("aria-label", t("termSearch.placeholder"));
    this.input.title = t("termSearch.hint");
    for (const [s, key] of [
      ["older", "termSearch.older"],
      ["newer", "termSearch.newer"],
      ["close", "termSearch.close"],
    ] as const) {
      const b = this.el.querySelector<HTMLElement>(`[data-s="${s}"]`)!;
      b.title = t(key);
      b.setAttribute("aria-label", t(key));
    }
  }

  dispose(): void {
    clearTimeout(this.timer);
    if (this.opened) void this.engine?.end();
    this.engine?.dispose();
  }

  private getEngine(): SearchEngine {
    this.engine ??= this.ctx.engine((r) => {
      if (this.opened && this.searched) this.show(r);
    });
    return this.engine;
  }

  /** A new search for what the field says; an empty field ends it. */
  private searchNow(): void {
    clearTimeout(this.timer);
    const text = this.input.value;
    this.searched = text;
    if (!text) {
      this.show(null);
      void this.engine?.end();
      return;
    }
    this.getEngine().find(text, "first");
  }

  /** ↑ / ↓ (Enter, Shift+Enter): the next match that way; a changed text searches anew. */
  private step(dir: "older" | "newer"): void {
    if (!this.input.value) return;
    if (this.input.value !== this.searched) return this.searchNow();
    this.getEngine().find(this.searched, dir);
  }

  private show(r: SearchResult | null): void {
    this.count.textContent = countLabel(r);
    this.count.title = countTitle(r);
    this.el.classList.toggle("ds-none", r !== null && !r.found);
  }
}
