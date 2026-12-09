// One tile: header (claude · project · branch · state) and a live xterm.js
// terminal attached to the project's tmux session through a Rust PTY.
import { Channel } from "@tauri-apps/api/core";
import { ClipboardAddon } from "@xterm/addon-clipboard";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { ClipGate } from "./clip";
import { t, type MessageKey } from "./i18n";
import { toast } from "./ui";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { pinAtlasCanvas } from "./atlas-font";
import { Terminal, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { linkClickMode, openOutside, preview, previewFile } from "./side";
import { api, type HookState } from "./api";
import { MouseHold, stripProbeReplies } from "./input";
import { DEFAULT_THEME, terminalTheme, themeById } from "./themes";
import { PLATFORM } from "./platform";
import { actionFor } from "./keys";
import { linkTarget, rowLinks, webLink, type Row } from "./links";
import { agentLabel, keyOf, type Spec } from "./sessions";
import { PromptPill, ScreenHold, hasDraft, pillSpot, promptAiOn, readPrompt, type PromptAiStatus } from "./prompt-pill";
import { isShiftEnter, NEWLINE } from "./newline";
import { timeHtml, type TileState } from "./tile-state";
import { searchInTmux, TermSearch, TmuxSearch, XtermSearch } from "./term-search";

/** Rows looked at above and below a hovered one for a wrapped path. */
const LINK_ROWS = 4;

export type { TileState } from "./tile-state";

export type TileAction =
  | "close"
  | "kill"
  | "fullscreen"
  | "minimize"
  | "focus"
  | "color"
  | "attached"
  | "sub"
  | "terminal"
  | "branch"
  | "run"
  | "account";

/** The Claude account a tile runs on, as its header shows it. */
export interface TileAccount {
  name: string;
  color: string;
}

/** Terminal colors of the chosen theme (Options); new tiles start with them. */
let termTheme: ITheme = terminalTheme(themeById(DEFAULT_THEME));

export function setTerminalTheme(t: ITheme): void {
  termTheme = t;
}

export const DEFAULT_FONT_SIZE = 11.5;
let fontSize = DEFAULT_FONT_SIZE;

/** Font size for new tiles (Options, ⌘= / ⌘-). */
export function setTerminalFontSize(px: number): void {
  fontSize = px;
}

/** State shown on the tile: the hook state while claude runs, "shell" after it exits. */
export function displayState(hook: HookState | undefined): TileState {
  if (hook === "exited") return "shell";
  return hook ?? "starting";
}

function stateLabel(state: TileState): string {
  return t(`state.${state}`);
}

/** The mark of a session whose last turn left something running in the background. */
export function runningMark(running: string | null): string {
  return running === null ? "" : `<span class="st-bg">◐</span>`;
}

/** The state in the header's chip: one word, the time next to it. */
function chipLabel(state: TileState): string {
  return state === "waiting" ? t("state.waitingShort") : stateLabel(state);
}

/** Tooltips of the header's buttons, by data-a. */
const BUTTON_TITLES: Record<string, MessageKey> = {
  color: "tile.color",
  sub: "tile.sub",
  terminal: "tile.terminal",
  run: "tile.run",
  rename: "tile.rename",
  minimize: "tile.minimize",
  fullscreen: "tile.fullscreen",
  close: "tile.close",
  kill: "tile.kill",
};

let webglBudget = 12; // WebKit caps live WebGL contexts; the rest use the DOM renderer.

export class Tile {
  readonly el: HTMLElement;
  readonly key: string;
  readonly path: string;
  readonly agent: string;
  readonly instance: number;
  readonly name: string;
  slug: string;
  ptyId: number | null = null;
  branch: string | null = null;
  state: TileState = "starting";
  /** Unix seconds the state began (0: not known) and what it is about (tile-state.ts). */
  since = 0;
  about: string | null = null;
  /** What the last turn left running in the background, named ("": unnamed); null: nothing. */
  running: string | null = null;
  index = 0;
  /** Shown inside a project card with other sessions: the card names the project. */
  grouped = false;
  /** For a ⌘U session: the command it runs ("pnpm dev"). */
  detail: string | null = null;
  /** Name given by hand (✎ or right-click on the title), shown instead of the agent. */
  private customName: string | null = null;
  /** A name desk suggests (name-suggest.ts), shown after the label until taken or waved off. */
  private suggested: string | null = null;
  /** The user named the tile; "" clears the name. */
  onRename: (name: string) => void = () => {};
  /** A ⌘R conversation, labelled "rozmowa" instead of the agent. */
  chat = false;
  /** The Claude account, shown with two or more of them (accounts.ts). */
  private account: TileAccount | null = null;

  private term: Terminal;
  private fit = new FitAddon();
  /** Clipboard writes from programs here, allowed after your click or key (clip.ts). */
  private clip = new ClipGate();
  /** A button xterm.js reported pressed; its release may never come (input.ts). */
  private mouse = new MouseHold();
  private released: (e: MouseEvent) => void = () => undefined;
  private body: HTMLElement;
  private title: HTMLElement;
  private badge: HTMLElement;
  private chip: HTMLElement;
  /** Beside the chip: the last turn left something running in the background. */
  private bg: HTMLElement;
  private why: HTMLElement;
  private resizeObs: ResizeObserver;
  private fitQueued = false;
  /** Folded to its header, which shows the last line of output. */
  private minimized = false;
  private peek: HTMLElement;
  private peekQueued = false;
  private webgl: WebglAddon | null = null;
  private disposed = false;
  private active = false;
  /** Ctrl+G prompt rewriting on a Claude tile (prompt-pill.ts). */
  private pill: PromptPill;
  private pillQueued = false;
  /** The last frame kept while the rewrite runs, the prompt faded over it. */
  private hold = new ScreenHold(
    (data) => this.term.write(data),
    (held, news) => this.onHold(held, news),
  );
  private fade: HTMLElement;
  /** The terminal search (⌃⌘F, term-search.ts). */
  private search: TermSearch;

  constructor(
    spec: Spec,
    slug: string,
    private onAction: (tile: Tile, action: TileAction) => void,
  ) {
    this.key = keyOf(spec);
    this.path = spec.path;
    this.agent = spec.agent;
    this.instance = spec.instance;
    this.slug = slug;
    this.name = spec.path.split(/[\\/]/).filter(Boolean).pop() ?? spec.path;

    this.el = document.createElement("section");
    this.el.className = "tile state-starting";
    this.el.dataset.key = this.key;
    this.el.innerHTML = `
      <header>
        <span class="chip" hidden></span>
        <span class="st-bg" hidden>◐</span>
        <span class="dot" data-a="color"></span>
        <span class="badge"></span>
        <span class="title"></span>
        <span class="why"></span>
        <span class="peek"></span>
        <span class="actions">
          <button data-a="sub">+</button>
          <button data-a="terminal">›_</button>
          <button data-a="run">▶</button>
          <button data-a="rename">✎</button>
          <button data-a="minimize">–</button>
          <button data-a="fullscreen">⤢</button>
          <button data-a="close">×</button>
          <button data-a="kill">⏻</button>
        </span>
      </header>
      <div class="term"></div>`;
    this.badge = this.el.querySelector(".badge")!;
    this.chip = this.el.querySelector(".chip")!;
    this.bg = this.el.querySelector("header .st-bg")!;
    this.why = this.el.querySelector(".why")!;
    this.title = this.el.querySelector(".title")!;
    this.body = this.el.querySelector(".term")!;
    this.peek = this.el.querySelector(".peek")!;
    this.pill = new PromptPill({ rewrite: () => this.rewritePrompt(), undo: () => this.undoRewrite() });
    this.fade = document.createElement("div");
    this.fade.className = "prompt-fade";
    this.fade.hidden = true;
    this.search = new TermSearch({
      engine: (report) => (searchInTmux() ? new TmuxSearch(() => this.slug, report) : new XtermSearch(this.term, report)),
      closed: () => this.focus(),
    });
    this.body.append(this.pill.el, this.fade, this.search.el);
    this.setTitles();

    const header = this.el.querySelector("header")!;
    header.addEventListener("dblclick", () => this.onAction(this, "fullscreen"));
    header.addEventListener("click", (e) => {
      if (this.renaming) return;
      const a = (e.target as HTMLElement).closest<HTMLElement>("[data-a]")?.dataset.a;
      if (a === "rename") return this.rename();
      if (a === "suggest") return this.suggested ? this.onRename(this.suggested) : undefined;
      if (a === "unsuggest") return this.setSuggestion(null);
      this.onAction(this, (a as TileAction | undefined) ?? "focus");
    });
    this.title.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      this.rename();
    });

    this.term = new Terminal({
      fontFamily: '"JetBrainsMono Nerd Font Mono", "JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace',
      fontSize,
      lineHeight: 1.08,
      theme: termTheme,
      cursorBlink: false,
      allowProposedApi: true,
      scrollback: 1000,
      macOptionIsMeta: false, // keep Option for Polish letters
      macOptionClickForcesSelection: true,
      // Option-click opens links outside desk. xterm would also "move the cursor"
      // there by sending arrow keys, and Up in a prompt recalls shell/Claude history.
      altClickMovesCursor: false,
      drawBoldTextInBrightColors: false,
    });
    this.term.loadAddon(this.fit);
    // OSC 52 goes to the system clipboard natively, only right after your own
    // click or key here (clip.ts). Programs asking to read the clipboard get nothing.
    this.term.loadAddon(
      new ClipboardAddon(undefined, {
        readText: () => "",
        writeText: (_sel, text) => {
          const verdict = this.clip.ask(text, Date.now());
          if (verdict === "repeat") return;
          if (verdict === "block") {
            if (text) toast(t("tile.clipboardBlocked", { name: this.name }), { kind: "warn", topic: "clipboard" });
            return;
          }
          return writeText(text).then(() => toast(t("tile.copied"), { kind: "ok", topic: "clipboard" }));
        },
      }),
    );
    // A selection starts with a press here and may end anywhere (tmux copies on release).
    let pressed = false;
    // Only real (trusted) DOM events count: not data the terminal sends by itself
    // (cursor and focus reports a program can ask for).
    this.body.addEventListener(
      "mousedown",
      (e) => {
        if (!e.isTrusted) return;
        pressed = true;
        this.clip.input(Date.now());
      },
      true,
    );
    this.released = (e: MouseEvent) => {
      if (!e.isTrusted || !pressed) return;
      pressed = false;
      this.clip.input(Date.now());
      // After xterm.js has handled this mouseup: the release it did not send.
      setTimeout(() => {
        const up = this.mouse.release();
        if (up && this.ptyId !== null) void api.ptyWrite(this.ptyId, up);
      });
    };
    window.addEventListener("mouseup", this.released, true);
    // A clicked link opens in desk's panel or outside desk (Brave / Chrome /
    // system browser, a file's default app), or not at all: Options decide
    // what a plain click does, Option and ⌘ / Ctrl pick the other places.
    const openLink = (e: MouseEvent, uri: string, relative = false) => {
      const target = linkTarget(linkClickMode(), { alt: e.altKey, mod: PLATFORM === "mac" ? e.metaKey : e.ctrlKey });
      if (!target) return;
      const outside = target === "browser";
      // A relative path (docs/plan.md) is a file of this tile's project.
      const p = relative
        ? outside
          ? openOutside(`${this.path.replace(/[\\/]+$/, "")}/${uri}`)
          : previewFile(this.path, uri)
        : outside
          ? openOutside(uri)
          : preview(uri);
      p.catch((err) => this.term.write(`\r\n\x1b[33m${err}\x1b[0m\r\n`));
    };
    // Hyperlinks a program sends (OSC 8) follow the same setting, web
    // addresses only: the program picks both the target and the text shown.
    this.term.options.linkHandler = {
      activate: (e, uri) => {
        const url = webLink(uri);
        if (url) openLink(e, url);
      },
    };
    this.term.loadAddon(new WebLinksAddon(openLink));
    this.term.registerLinkProvider({
      provideLinks: (y, callback) => {
        // A few rows around this one: a long path can be wrapped over several.
        const buf = this.term.buffer.active;
        const top = Math.max(0, y - 1 - LINK_ROWS);
        const rows: Row[] = [];
        for (let i = top; i < Math.min(buf.length, y + LINK_ROWS); i++) {
          const line = buf.getLine(i);
          rows.push({ text: line?.translateToString(true) ?? "", wrapped: line?.isWrapped ?? false });
        }
        callback(
          rowLinks(rows, y - 1 - top, this.term.cols).map((l) => ({
            range: { start: { x: l.start.col + 1, y: top + l.start.row + 1 }, end: { x: l.end.col, y: top + l.end.row + 1 } },
            text: l.path,
            activate: (e: MouseEvent, text: string) => openLink(e, text, l.relative),
          })),
        );
      },
    });
    this.term.attachCustomKeyEventHandler((e) => {
      if (e.type === "keydown" && e.isTrusted) {
        this.clip.input(Date.now());
        if (typesText(e)) this.pill.typed();
        // Ctrl+G typed as it is (⌘G on macOS goes through rewritePrompt).
        if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.code === "KeyG") this.beginRewrite();
      }
      if (actionFor(e)) return false; // app shortcut, handled by the window listener
      if (this.search.isOpen && !this.searchKey(e)) return false;
      // Copy and paste: ⌘C / ⌘V, or Ctrl+Shift+C / V off macOS (plain Ctrl+C goes to the program).
      const clip =
        PLATFORM === "mac" ? e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey : e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey;
      if (clip && (e.code === "KeyC" || e.code === "KeyV")) {
        if (e.type !== "keydown") return false;
        e.preventDefault(); // not the menu's paste as well
        if (e.code === "KeyC") {
          const text = this.term.getSelection();
          if (text) void writeText(text);
        } else {
          void readText()
            .then((t) => t && this.term.paste(t))
            .catch(() => undefined);
        }
        return false;
      }
      if (PLATFORM === "mac" && clip && e.code === "KeyG") {
        // ⌘G = Ctrl+G (Claude Code's prompt editor, rewritten by the LLM in prompt_ai.rs):
        // macOS never sends ⌘ keys to the program, so send the Ctrl+G byte.
        if (e.type === "keydown") this.rewritePrompt();
        return false;
      }
      if (isShiftEnter(e)) {
        // Shift+Enter = newline in Claude Code (sent as Meta+Enter). Its keypress is
        // swallowed too: xterm would turn it into a plain Enter and send the prompt.
        if (e.type === "keydown") {
          e.preventDefault();
          if (this.ptyId !== null) void api.ptyWrite(this.ptyId, NEWLINE);
        }
        return false;
      }
      return true;
    });
    this.term.onData((raw) => {
      this.mouse.sent(raw);
      const d = stripProbeReplies(raw);
      if (d && this.ptyId !== null) void api.ptyWrite(this.ptyId, d);
    });

    this.resizeObs = new ResizeObserver(() => this.queueFit());
    this.render();
  }

  /** Open the terminal and attach to tmux; call once the element is in the DOM. */
  async start(): Promise<void> {
    this.term.open(this.body);
    // No system menu (Cut, Spelling, Speech...) over a terminal: right click
    // belongs to the program in it.
    this.body.addEventListener("contextmenu", (e) => e.preventDefault());
    // The textarea exists only after open(); clicking a terminal makes its tile active.
    this.term.textarea?.addEventListener("focus", () => this.onAction(this, "focus"));
    this.term.onWriteParsed(() => {
      if (this.minimized) this.queuePeek();
      this.queuePill();
    });
    if (webglBudget > 0) {
      try {
        const gl = new WebglAddon();
        gl.onContextLoss(() => {
          gl.dispose();
          this.webgl = null;
        });
        // Every new atlas (first one, font size, theme, display scale) starts with
        // its scratch canvas outside the document: see atlas-font.ts. The event
        // fires before the addon stores the atlas, hence the microtask.
        gl.onChangeTextureAtlas(() => queueMicrotask(() => pinAtlasCanvas(gl, this.body)));
        this.term.loadAddon(gl);
        pinAtlasCanvas(gl, this.body);
        this.webgl = gl;
        webglBudget--;
      } catch {
        this.webgl = null;
      }
    }
    this.resizeObs.observe(this.body);
    this.fitNow();
    await this.attach();
  }

  async attach(): Promise<void> {
    const ch = new Channel<ArrayBuffer>();
    ch.onmessage = (buf) => this.hold.data(new Uint8Array(buf));
    this.ptyId = null;
    const { cols, rows } = this.term;
    try {
      this.ptyId = await api.ptyAttach(this.slug, cols, rows, ch);
    } catch (err) {
      this.term.write(`\r\n\x1b[31m${t("tile.attachFailed", { err: String(err) })}\x1b[0m\r\n${t("tile.attachFailedHint")}\r\n`);
      return;
    }
    if (this.disposed) return void api.ptyClose(this.ptyId);
    // The layout may have settled while tmux was attaching (desk starting, a
    // column splitting): that fit had no PTY to tell, so tmux would keep the
    // old size and leave the rest of the tile empty.
    if (this.term.cols !== cols || this.term.rows !== rows) void api.ptyResize(this.ptyId, this.term.cols, this.term.rows);
    this.onAction(this, "attached");
  }

  /** ⌃⌘F: the search bar over the terminal, with `seed` (the selection) as its text. */
  openSearch(seed?: string): void {
    this.search.open(seed);
  }

  /**
   * A key for the terminal while the search bar is open; false drops it. Esc
   * closes the bar and never reaches the program (in Claude it stops a turn).
   * A tmux pane is in copy mode meanwhile, where typing does nothing: the first
   * key closes the search and is dropped, as in tmux. desk's own terminals
   * (no tmux) get it.
   */
  private searchKey(e: KeyboardEvent): boolean {
    const esc = e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
    if (!esc && !typesText(e)) return true;
    const drop = esc || searchInTmux();
    if (e.type === "keydown") {
      if (drop) e.preventDefault(); // no keypress or typed text after it either
      void this.search.close();
    }
    return !drop;
  }

  /** The text selected in the terminal ("" when none). */
  selectedText(): string {
    return this.term.getSelection();
  }

  focus(): void {
    this.term.focus();
  }

  /** Type `text` into the session as if pasted (no Enter). */
  type(text: string): void {
    if (this.ptyId !== null) void api.ptyWrite(this.ptyId, text);
    this.focus();
  }

  /** Paste `text` into the session (bracketed, as ⌘V does) and focus it. */
  paste(text: string): void {
    this.term.paste(text);
    this.focus();
  }

  setTheme(t: ITheme): void {
    this.term.options.theme = t;
  }

  setFontSize(px: number): void {
    this.term.options.fontSize = px;
    this.fitNow();
  }

  /** What the mini card in the side rail shows: the last lines with text. */
  snapshot(n = 3): string[] {
    const b = this.term.buffer.active;
    const out: string[] = [];
    for (let y = b.baseY + b.cursorY; y >= 0 && out.length < n; y--) {
      const line = b.getLine(y)?.translateToString(true).trim() ?? "";
      // Skip empty lines and box borders (Claude Code's input frame).
      if (line.replace(/[\s─━│┃╭╮╰╯┌┐└┘]/g, "").length > 1) out.unshift(line);
    }
    return out;
  }

  /** Header text for the mini card: label, project, state. */
  summary(): { label: string; name: string; state: string } {
    return {
      label: this.label(),
      name: this.name,
      state: this.agent === "claude" ? stateLabel(this.state) : "",
    };
  }

  /** Project color: left edge, name and dot in the header. */
  setColor(color: string): void {
    this.el.style.setProperty("--proj", color);
  }

  /** The Claude account: a label in the header and the left edge in its
   *  color (the project keeps its color on the dot and the name). */
  setAccount(account: TileAccount | null): void {
    if (account?.name === this.account?.name && account?.color === this.account?.color) return;
    this.account = account;
    this.el.classList.toggle("has-account", account !== null);
    if (account) this.el.style.setProperty("--acct", account.color);
    else this.el.style.removeProperty("--acct");
    this.render();
  }

  get accountName(): string | null {
    return this.account?.name ?? null;
  }

  setActive(active: boolean): void {
    this.active = active;
    this.el.classList.toggle("active", active);
    this.queuePill();
  }

  /** How the Ctrl+G rewrite in this session goes (the `prompt-ai` event). */
  promptStatus(s: PromptAiStatus): void {
    this.pill.status(s);
    this.hold.status(s.phase);
    this.queuePill();
  }

  /** Options turned prompt rewriting on or off. */
  refreshPill(): void {
    this.queuePill();
  }

  /** Ctrl+G in Claude Code: the company model rewrites the prompt (prompt_ai.rs). */
  private rewritePrompt(): void {
    if (this.ptyId === null) return;
    this.beginRewrite();
    void api.ptyWrite(this.ptyId, "\x07");
    this.focus();
  }

  /**
   * Ctrl+G is on its way to Claude with something typed: keep the frame
   * (Claude clears its screen for the editor) and say so at once, before the
   * wrapper's first news.
   */
  private beginRewrite(): void {
    if (this.agent !== "claude" || !promptAiOn() || this.hold.held) return;
    const { box, draft } = readPrompt(this.term.buffer.active, this.term.rows);
    if (!box || !draft.trim()) return;
    this.hold.start();
    this.placeFade(box.top + 1, box.bottom);
    if (!this.pill.busy) this.pill.status({ phase: "checking", message: null, ts: 0 });
  }

  private onHold(held: boolean, news: boolean): void {
    if (held) return;
    this.fade.hidden = true;
    // Ctrl+G started nothing: take back the "Poprawiam" said in advance.
    if (!news) this.pill.clear();
    this.queuePill();
  }

  /** Fades rows [from, to) of the frozen frame: the prompt being rewritten. */
  private placeFade(from: number, to: number): void {
    const screen = this.body.querySelector<HTMLElement>(".xterm-screen");
    if (!screen) return;
    const s = screen.getBoundingClientRect();
    const o = this.body.getBoundingClientRect();
    const rowH = s.height / this.term.rows;
    Object.assign(this.fade.style, {
      left: `${s.left - o.left}px`,
      top: `${s.top - o.top + from * rowH}px`,
      width: `${s.width}px`,
      height: `${(to - from) * rowH}px`,
    });
    this.fade.hidden = false;
  }

  /** The pill's "Cofnij": the next Ctrl+G puts the draft back instead of asking the model. */
  private undoRewrite(): void {
    const pty = this.ptyId;
    if (pty === null) return;
    api
      .promptAiUndo(this.slug)
      .then(() => {
        this.beginRewrite();
        return api.ptyWrite(pty, "\x07");
      })
      .catch((err) => toast(String(err), { kind: "error", topic: "sessions" }));
    this.focus();
  }

  private queuePill(): void {
    if (this.pillQueued || this.agent !== "claude") return;
    this.pillQueued = true;
    requestAnimationFrame(() => {
      this.pillQueued = false;
      if (!this.disposed) this.placePill();
    });
  }

  /**
   * Puts the pill on the top rule of Claude's prompt box, at the prompt's
   * text, and offers a rewrite while three letters or more are typed there
   * (in the tile you type in). While a rewrite runs the screen shows the box
   * faded (prompt_screen.rs), so the pill stays where it was.
   */
  private placePill(): void {
    const screen = this.body.querySelector<HTMLElement>(".xterm-screen");
    if (!screen || this.minimized || (!this.active && !this.pill.busy) || !promptAiOn()) {
      this.pill.setOffer(false);
      return;
    }
    const { rows, box, draft } = readPrompt(this.term.buffer.active, this.term.rows);
    const offer = this.active && hasDraft(draft);
    this.pill.setOffer(offer);
    // Measured only when the pill shows: no layout read on every write otherwise.
    if (!offer && !this.pill.busy) return;
    const s = screen.getBoundingClientRect();
    const o = this.body.getBoundingClientRect();
    const rowH = s.height / this.term.rows;
    const colW = s.width / this.term.cols;
    if (box) {
      const spot = pillSpot(rows, box, Math.ceil(this.pill.el.offsetWidth / colW) + 1);
      // On the rule its bottom edge goes just under the rule's middle (it sits
      // on the box's frame); on a row of the box it is centered on that row.
      const below = spot.centered ? this.pill.el.offsetHeight / 2 : 4;
      this.pill.place(s.left - o.left + spot.col * colW, s.top - o.top + (spot.row + 0.5) * rowH + below);
      this.pill.placed = true;
    } else if (!this.pill.placed) {
      this.pill.place(s.left - o.left + 2 * colW, s.top - o.top + s.height - 3 * rowH);
    }
  }

  update(patch: {
    branch?: string | null;
    state?: TileState;
    since?: number;
    about?: string | null;
    running?: string | null;
    index?: number;
    grouped?: boolean;
  }): void {
    const next = {
      branch: patch.branch === undefined ? this.branch : patch.branch,
      state: patch.state ?? this.state,
      since: patch.since ?? this.since,
      about: patch.about === undefined ? this.about : patch.about,
      running: patch.running === undefined ? this.running : patch.running,
      index: patch.index ?? this.index,
      grouped: patch.grouped ?? this.grouped,
    };
    if (
      next.branch === this.branch &&
      next.state === this.state &&
      next.since === this.since &&
      next.about === this.about &&
      next.running === this.running &&
      next.index === this.index &&
      next.grouped === this.grouped
    )
      return;
    Object.assign(this, next);
    this.render();
  }

  get isMinimized(): boolean {
    return this.minimized;
  }

  /** Fold the tile to its header (the session keeps running), or unfold it. */
  setMinimized(on: boolean): void {
    if (on === this.minimized) return;
    this.minimized = on;
    this.el.classList.toggle("minimized", on);
    const btn = this.el.querySelector<HTMLElement>('[data-a="minimize"]')!;
    btn.textContent = on ? "▢" : "–";
    this.setTitles();
    this.queuePill();
    if (on) this.queuePeek();
    else {
      this.peek.textContent = "";
      this.setTip();
      this.queueFit();
    }
  }

  /** Hovering the title: agent and folder, and the last line of a folded tile
   *  (a lane folded to a strip has no room to show it). */
  /** "in background: shell · gh run watch", when the last turn left something running. */
  private runningTip(): string {
    if (this.running === null) return "";
    return [t("state.background"), this.running].filter(Boolean).join(": ");
  }

  private setTip(): void {
    const last = this.minimized ? (this.peek.textContent ?? "") : "";
    // A folded tile has no room for what its state is about either.
    const state = this.agent === "claude" ? [stateLabel(this.state), this.about].filter(Boolean).join(": ") : "";
    this.title.title = [`${this.agent} · ${this.path}`, state, this.agent === "claude" ? this.runningTip() : "", last].filter(Boolean).join("\n");
  }

  private queuePeek(): void {
    if (this.peekQueued) return;
    this.peekQueued = true;
    requestAnimationFrame(() => {
      this.peekQueued = false;
      if (this.minimized && !this.disposed) this.peek.textContent = this.snapshot(1)[0] ?? "";
      this.setTip();
    });
  }

  queueFit(): void {
    if (this.fitQueued || fitsHeld) return;
    this.fitQueued = true;
    requestAnimationFrame(() => {
      this.fitQueued = false;
      this.fitNow();
    });
  }

  private fitNow(): void {
    if (this.disposed || !this.body.isConnected || this.body.clientWidth < 20 || this.body.clientHeight < 20) return;
    const { cols, rows } = this.term;
    this.fit.fit();
    if (this.ptyId !== null && (cols !== this.term.cols || rows !== this.term.rows)) {
      void api.ptyResize(this.ptyId, this.term.cols, this.term.rows);
    }
    this.queuePill(); // the cells moved
  }

  /** Header tooltips and state in the current language (Options changed it). */
  relabel(): void {
    this.setTitles();
    this.search.relabel();
    this.render();
  }

  private setTitles(): void {
    for (const [a, key] of Object.entries(BUTTON_TITLES)) {
      const title = a === "minimize" && this.minimized ? t("tile.expand") : t(key);
      this.el.querySelector<HTMLElement>(`[data-a="${a}"]`)!.title = title;
    }
  }

  private render(): void {
    this.el.className = this.el.className.replace(/\bstate-\S+/, `state-${this.state}`);
    this.badge.textContent = this.index > 0 && this.index < 10 ? String(this.index) : "";
    this.el.classList.toggle("grouped", this.grouped);
    const label = this.grouped
      ? `<b>${escapeHtml(this.label())}</b>`
      : `<span class="${this.customName ? "named" : "agent"}">${escapeHtml(this.label())}</span>`;
    const account = this.account
      ? ` <span class="account" data-a="account" title="${escapeHtml(t("tile.account", { name: this.account.name }))}">${escapeHtml(this.account.name)}</span>`
      : "";
    const suggestion = this.suggested
      ? ` <span class="suggest" data-a="suggest" title="${escapeHtml(t("tile.suggestTake"))}">${escapeHtml(this.suggested)}</span><span class="unsuggest" data-a="unsuggest" title="${escapeHtml(t("tile.suggestDrop"))}">×</span>`
      : "";
    const parts = [
      label + suggestion + account,
      this.grouped ? "" : `<b>${escapeHtml(this.name)}</b>`,
      this.branch && !this.grouped
        ? `<span class="branch" data-a="branch" title="${t("common.changeBranch")}">${escapeHtml(this.branch)}</span>`
        : "",
    ].filter(Boolean);
    // Only Claude Code reports working/waiting/idle through desk's hooks.
    const claude = this.agent === "claude";
    this.chip.hidden = !claude;
    this.chip.innerHTML = claude
      ? `<span class="st"></span><span class="chip-label">${escapeHtml(chipLabel(this.state))}</span>${timeHtml(this.state, this.since, Date.now() / 1000)}`
      : "";
    this.chip.title = stateLabel(this.state);
    this.bg.hidden = !claude || this.running === null;
    this.bg.title = this.runningTip();
    const about = claude ? (this.about ?? "") : "";
    this.why.textContent = about;
    this.why.title = about;
    if (!this.renaming) this.title.innerHTML = parts.join(`<span class="sep"> · </span>`);
    this.setTip();
  }

  private renaming = false;

  setName(name: string | null): void {
    this.customName = name || null;
    // Named: the suggestion was taken, or is not wanted.
    if (this.customName) this.suggested = null;
    this.render();
  }

  get suggestion(): string | null {
    return this.suggested;
  }

  /** A name to suggest in the header (null: none). */
  setSuggestion(name: string | null): void {
    if (name === this.suggested) return;
    this.suggested = name;
    this.render();
  }

  /** Edit the tile's name in its header: Enter or leaving the field saves, Esc cancels. */
  rename(): void {
    if (this.renaming) return;
    this.renaming = true;
    const input = document.createElement("input");
    input.className = "rename";
    input.spellcheck = false;
    input.placeholder = t("tile.namePlaceholder");
    // ✎ on a suggestion starts from it: Enter takes it, typing replaces it.
    input.value = this.customName ?? this.suggested ?? "";
    // Selecting text in the field must not start fullscreen or a drag.
    for (const type of ["click", "dblclick", "mousedown", "pointerdown"]) input.addEventListener(type, (e) => e.stopPropagation());
    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      this.renaming = false;
      if (save) this.onRename(input.value.trim());
      this.render();
      this.focus();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") finish(true);
      else if (e.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
    this.title.replaceChildren(input);
    input.focus();
    input.select();
  }

  private label(): string {
    if (this.customName) return this.customName;
    if (this.detail) return `▶ ${this.detail}`;
    if (this.chat) return this.instance > 0 ? t("tile.chatN", { n: this.instance + 1 }) : t("tile.chat");
    return agentLabel(this);
  }

  /** Detach from tmux (the session keeps running) and free the terminal. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.hold.cancel();
    this.pill.dispose();
    this.search.dispose();
    this.resizeObs.disconnect();
    window.removeEventListener("mouseup", this.released, true);
    if (this.ptyId !== null) void api.ptyClose(this.ptyId);
    if (this.webgl) webglBudget++;
    this.term.dispose();
    this.el.remove();
  }
}

let fitsHeld = false;

/**
 * While a line between tiles is dragged, terminals keep their size: one
 * resize for tmux when it is let go (App fits them all again), not one a frame.
 */
export function holdFits(on: boolean): void {
  fitsHeld = on;
}

/** A key that changes what is typed (not a modifier, arrow or shortcut). */
function typesText(e: KeyboardEvent): boolean {
  if (e.metaKey || (e.ctrlKey && e.key.length === 1)) return false;
  return e.key.length === 1 || e.key === "Backspace" || e.key === "Delete" || e.key === "Enter";
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
