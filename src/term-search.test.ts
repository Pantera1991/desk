import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SearchFound, SearchStep } from "./api";

const termSearch = vi.fn<(slug: string, text: string, step: SearchStep) => Promise<SearchFound>>();
const termSearchEnd = vi.fn<(slug: string) => Promise<void>>();
vi.mock("./api", () => ({
  api: {
    termSearch: (slug: string, text: string, step: SearchStep) => termSearch(slug, text, step),
    termSearchEnd: (slug: string) => termSearchEnd(slug),
  },
}));

/** xterm.js's search addon: it selects in the page, which tests have none of. */
type Results = { resultIndex: number; resultCount: number };
const addon = {
  listener: (_e: Results) => undefined as void,
  findNext: vi.fn<(text: string, opts: Record<string, unknown>) => boolean>(),
  findPrevious: vi.fn<(text: string, opts: Record<string, unknown>) => boolean>(),
  clearDecorations: vi.fn(),
  dispose: vi.fn(),
};
vi.mock("@xterm/addon-search", () => ({
  SearchAddon: class {
    onDidChangeResults = (f: (e: Results) => void) => {
      addon.listener = f;
      return { dispose: () => undefined };
    };
    findNext = (text: string, opts: Record<string, unknown>) => addon.findNext(text, opts);
    findPrevious = (text: string, opts: Record<string, unknown>) => addon.findPrevious(text, opts);
    clearDecorations = () => addon.clearDecorations();
    dispose = () => addon.dispose();
  },
}));

import type { Terminal } from "@xterm/xterm";
import { setLanguage } from "./i18n";
import {
  countLabel,
  countTitle,
  decorations,
  exactCase,
  fromTmux,
  mix,
  NOT_FOUND,
  rgb,
  TermSearch,
  TmuxSearch,
  XtermSearch,
  type SearchEngine,
  type SearchResult,
} from "./term-search";

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("terminal search: what the bar says", () => {
  afterEach(() => setLanguage("pl"));

  it("counts as the editor's bar does", () => {
    expect(countLabel(null)).toBe("");
    expect(countLabel(NOT_FOUND)).toBe("0");
    expect(countLabel({ found: true, count: 17, index: 3, partial: false })).toBe("3/17");
    // tmux never knows which match it is.
    expect(countLabel({ found: true, count: 17, index: null, partial: false })).toBe("17");
    expect(countLabel({ found: true, count: 1000, index: 4, partial: true })).toBe("1000+");
    // tmux older than 3.5 does not count.
    expect(countLabel({ found: true, count: null, index: null, partial: false })).toBe("");
  });

  it("says the count in words", () => {
    expect(countTitle({ found: true, count: 5, index: null, partial: false })).toBe("5 trafień w historii");
    expect(countTitle({ found: true, count: 2, index: null, partial: false })).toBe("2 trafienia w historii");
    expect(countTitle({ found: true, count: 1000, index: null, partial: true })).toBe("Co najmniej 1000 trafień w historii");
    expect(countTitle(NOT_FOUND)).toBe("Brak trafień");
    setLanguage("en");
    expect(countTitle({ found: true, count: 1, index: null, partial: false })).toBe("1 match in the history");
  });

  it("matches exactly once the text has a capital letter, as tmux does", () => {
    expect(exactCase("error")).toBe(false);
    expect(exactCase("Error")).toBe(true);
    expect(exactCase("zażółć")).toBe(false);
    expect(exactCase("ŻÓŁW")).toBe(true);
    expect(exactCase("--- 404")).toBe(false);
  });

  it("takes tmux's answer: a count only with a match", () => {
    expect(fromTmux({ found: true, count: 12, partial: false })).toEqual({ found: true, count: 12, index: null, partial: false });
    expect(fromTmux({ found: true, count: 1000, partial: true }).partial).toBe(true);
    expect(fromTmux({ found: false, count: null, partial: false })).toEqual(NOT_FOUND);
    expect(fromTmux(null)).toEqual(NOT_FOUND);
  });
});

describe("terminal search: colors of the marks", () => {
  it("reads theme colors in hex only", () => {
    expect(rgb("#ff8000")).toEqual([255, 128, 0]);
    expect(rgb("#f80")).toEqual([255, 136, 0]);
    expect(rgb("#ff800080")).toEqual([255, 128, 0]);
    expect(rgb("rgb(1,2,3)")).toBeNull();
    expect(rgb(undefined)).toBeNull();
  });

  it("lays a color over the background, as #rrggbb", () => {
    expect(mix("#000000", "#ffffff", 0.5, "#123456")).toBe("#808080");
    expect(mix("#102030", "#102030", 0.4, "#123456")).toBe("#102030");
    expect(mix("rgba(0,0,0,1)", "#ffffff", 0.5, "#123456")).toBe("#123456");
  });

  it("marks matches in the theme's cyan and the shown one in its magenta", () => {
    const d = decorations({ background: "#000000", cyan: "#00ffff", magenta: "#ff00ff" });
    expect(d.matchBackground).toBe("#006666");
    expect(d.activeMatchBackground).toBe("#990099");
    expect(d.activeMatchBorder).toBe("#ff00ff");
    for (const c of Object.values(decorations(undefined))) expect(c).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("terminal search in tmux", () => {
  beforeEach(() => {
    termSearch.mockReset();
    termSearchEnd.mockReset().mockResolvedValue(undefined);
  });

  it("runs one tmux call at a time, in order, and reports each", async () => {
    const calls: string[] = [];
    termSearch.mockImplementation(async (_slug, text, step) => {
      calls.push(`${step}:${text}`);
      return { found: true, count: 3, partial: false };
    });
    const results: SearchResult[] = [];
    const s = new TmuxSearch(() => "proj-1a2b", (r) => results.push(r));
    s.find("err", "first");
    s.find("err", "older");
    s.find("err", "newer");
    await tick();
    await s.end();
    expect(calls).toEqual(["first:err", "older:err", "newer:err"]);
    expect(termSearch.mock.calls[0][0]).toBe("proj-1a2b");
    expect(results).toHaveLength(3);
    expect(results[0]).toEqual({ found: true, count: 3, index: null, partial: false });
    expect(termSearchEnd).toHaveBeenCalledTimes(1);
  });

  it("drops calls for a text typed over, and reports nothing after the end", async () => {
    let release: () => void = () => undefined;
    termSearch.mockImplementationOnce(() => new Promise((r) => (release = () => r({ found: true, count: 1, partial: false }))));
    termSearch.mockResolvedValue({ found: true, count: 2, partial: false });
    const results: SearchResult[] = [];
    const s = new TmuxSearch(() => "s", (r) => results.push(r));
    s.find("e", "first");
    await tick();
    s.find("e", "older"); // queued behind "e"
    s.find("er", "first"); // typed over: "e"'s step is dropped
    s.find("err", "first");
    release();
    await s.end();
    // "e" was running already; "er" never ran; nothing reported after end().
    expect(termSearch.mock.calls.map((c) => c[1])).toEqual(["e"]);
    expect(results).toEqual([]);
    expect(termSearchEnd).toHaveBeenCalledTimes(1);
  });

  it("leaves copy mode only when it entered it, and survives a failed call", async () => {
    const s = new TmuxSearch(() => "s", () => undefined);
    await s.end();
    expect(termSearchEnd).not.toHaveBeenCalled();
    termSearch.mockRejectedValue("desk is locked");
    const results: SearchResult[] = [];
    const t = new TmuxSearch(() => "s", (r) => results.push(r));
    t.find("x", "first");
    await tick();
    await t.end();
    expect(results).toEqual([NOT_FOUND]);
    expect(termSearchEnd).toHaveBeenCalledTimes(1);
  });
});

describe("terminal search in xterm.js (desk's own sessions)", () => {
  const term = { loadAddon: vi.fn(), clearSelection: vi.fn(), options: { theme: { background: "#000000" } } };
  const answer = (found: boolean, resultIndex: number, resultCount: number) => () => {
    addon.listener({ resultIndex, resultCount });
    return found;
  };
  const last = (r: SearchResult[]) => r[r.length - 1];

  beforeEach(() => {
    for (const f of [addon.findNext, addon.findPrevious, addon.clearDecorations, term.clearSelection]) f.mockReset();
  });

  it("starts a new text from the end, upwards, and reports each step once", () => {
    const results: SearchResult[] = [];
    const s: SearchEngine = new XtermSearch(term as unknown as Terminal, (r) => results.push(r));
    addon.findPrevious.mockImplementation(answer(true, 2, 3));
    s.find("alpha", "first");
    expect(term.clearSelection).toHaveBeenCalledTimes(1);
    expect(addon.findPrevious.mock.calls[0][1]).toMatchObject({ caseSensitive: false, decorations: { matchBackground: expect.any(String) } });
    expect(results).toEqual([{ found: true, count: 3, index: 3, partial: false }]);
    s.find("alpha", "older");
    expect(term.clearSelection).toHaveBeenCalledTimes(1); // a step keeps its place
    addon.findNext.mockImplementation(answer(true, 0, 3));
    s.find("Alpha", "newer");
    expect(addon.findNext.mock.calls[0][1]).toMatchObject({ caseSensitive: true });
    expect(last(results)).toEqual({ found: true, count: 3, index: 1, partial: false });
    expect(results).toHaveLength(3);
  });

  it("follows new output, and says when there is nothing or too much", () => {
    const results: SearchResult[] = [];
    const s = new XtermSearch(term as unknown as Terminal, (r) => results.push(r));
    // The addon marks again after new output.
    addon.listener({ resultIndex: 4, resultCount: 5 });
    expect(last(results)).toEqual({ found: true, count: 5, index: 5, partial: false });
    addon.findPrevious.mockImplementation(answer(false, -1, 0));
    s.find("zzz", "first");
    expect(last(results)).toEqual(NOT_FOUND);
    // Past the highlight limit the addon does not know the place.
    addon.findPrevious.mockImplementation(answer(true, -1, 1000));
    s.find("e", "first");
    expect(last(results)).toEqual({ found: true, count: 1000, index: null, partial: true });
  });

  it("clears the marks and the selection at the end", async () => {
    const s = new XtermSearch(term as unknown as Terminal, () => undefined);
    await s.end();
    expect(addon.clearDecorations).toHaveBeenCalled();
    expect(term.clearSelection).toHaveBeenCalled();
    s.dispose();
    expect(addon.dispose).toHaveBeenCalled();
  });
});

/** Just enough of an element for the bar. */
class FakeEl {
  hidden = false;
  className = "";
  innerHTML = "";
  textContent = "";
  title = "";
  value = "";
  placeholder = "";
  focused = false;
  attrs: Record<string, string> = {};
  listeners: Record<string, ((e: unknown) => void)[]> = {};
  classes = new Set<string>();
  classList = {
    toggle: (c: string, on: boolean) => (on ? this.classes.add(c) : this.classes.delete(c)),
  };
  constructor(
    private parts: Record<string, FakeEl> = {},
    public dataset: Record<string, string> = {},
  ) {}
  querySelector(sel: string): FakeEl {
    return (this.parts[sel] ??= new FakeEl());
  }
  setAttribute(k: string, v: string): void {
    this.attrs[k] = v;
  }
  addEventListener(type: string, f: (e: unknown) => void): void {
    (this.listeners[type] ??= []).push(f);
  }
  fire(type: string, e: Record<string, unknown> = {}): Record<string, unknown> {
    const ev = { target: this, preventDefault: vi.fn(), isComposing: false, ...e };
    for (const f of this.listeners[type] ?? []) f(ev);
    return ev;
  }
  closest(): FakeEl | null {
    return this.dataset.s ? this : null;
  }
  focus(): void {
    this.focused = true;
  }
  select(): void {}
}

describe("the search bar", () => {
  let root: FakeEl;
  let input: FakeEl;
  let count: FakeEl;
  let finds: [string, SearchStep][];
  let ends: number;
  let report: (r: SearchResult) => void;
  let closed: ReturnType<typeof vi.fn<() => void>>;
  let bar: TermSearch;

  beforeEach(() => {
    vi.useFakeTimers();
    input = new FakeEl();
    count = new FakeEl();
    const buttons = Object.fromEntries(
      ["older", "newer", "close"].map((s) => [`[data-s="${s}"]`, new FakeEl({}, { s })]),
    );
    root = new FakeEl({ input, ".ds-count": count, ...buttons });
    vi.stubGlobal("document", { createElement: () => root });
    finds = [];
    ends = 0;
    closed = vi.fn<() => void>();
    bar = new TermSearch({
      engine: (r) => {
        report = r;
        return {
          find: (text, step) => void finds.push([text, step]),
          end: async () => void ends++,
          dispose: () => undefined,
        };
      },
      closed,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const type = (text: string) => {
    input.value = text;
    input.fire("input");
  };
  const key = (k: string, shiftKey = false) => input.fire("keydown", { key: k, shiftKey });
  const click = (s: string) => root.fire("click", { target: root.querySelector(`[data-s="${s}"]`) });

  it("searches once typing settles, then steps with Enter and the arrows", () => {
    bar.open();
    expect(root.hidden).toBe(false);
    expect(input.focused).toBe(true);
    type("e");
    type("er");
    expect(finds).toEqual([]);
    vi.advanceTimersByTime(200);
    expect(finds).toEqual([["er", "first"]]);
    report({ found: true, count: 4, index: null, partial: false });
    expect(count.textContent).toBe("4");
    key("Enter");
    key("Enter", true);
    click("older");
    click("newer");
    expect(finds.slice(1)).toEqual([
      ["er", "older"],
      ["er", "newer"],
      ["er", "older"],
      ["er", "newer"],
    ]);
  });

  it("searches anew on Enter for a text not searched yet", () => {
    bar.open();
    type("err");
    key("Enter");
    expect(finds).toEqual([["err", "first"]]);
    vi.advanceTimersByTime(200);
    expect(finds).toHaveLength(1);
  });

  it("marks a text that is not there", () => {
    bar.open();
    type("zzz");
    vi.advanceTimersByTime(200);
    report(NOT_FOUND);
    expect(count.textContent).toBe("0");
    expect(root.classes.has("ds-none")).toBe(true);
    report({ found: true, count: 1, index: 1, partial: false });
    expect(root.classes.has("ds-none")).toBe(false);
  });

  it("closes on Esc: back to the live terminal, nothing reported after", async () => {
    bar.open();
    type("err");
    vi.advanceTimersByTime(200);
    key("Escape");
    expect(bar.isOpen).toBe(false);
    expect(root.hidden).toBe(true);
    expect(ends).toBe(1);
    expect(closed).toHaveBeenCalled();
    report({ found: true, count: 2, index: null, partial: false });
    expect(count.textContent).toBe("");
  });

  it("opens with the selection, or searches the last text again", () => {
    bar.open("needle");
    expect(input.value).toBe("needle");
    expect(finds).toEqual([["needle", "first"]]);
    void bar.close();
    bar.open();
    expect(finds).toEqual([
      ["needle", "first"],
      ["needle", "first"],
    ]);
    // Open already: the same keys only give the field the focus again.
    bar.open();
    expect(finds).toHaveLength(2);
  });

  it("an emptied field ends the search", () => {
    bar.open();
    type("err");
    vi.advanceTimersByTime(200);
    type("");
    vi.advanceTimersByTime(200);
    expect(ends).toBe(1);
    expect(count.textContent).toBe("");
    key("Enter");
    expect(finds).toHaveLength(1);
  });
});
