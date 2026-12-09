import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FilesSettings } from "./files-link";
import type { GitReport } from "./git-link";

const m = vi.hoisted(() => ({
  emitTo: vi.fn((_target: string, _event: string, _payload?: unknown) => Promise.resolve()),
  listeners: new Map<string, (e: { payload: unknown }) => void>(),
  gitWindowOpen: vi.fn(() => Promise.resolve()),
  gitWindowHide: vi.fn(() => Promise.resolve()),
  gitPushCommand: vi.fn((_p: string, _t: string) => Promise.resolve("git push")),
  toast: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  emitTo: (target: string, event: string, payload?: unknown) => m.emitTo(target, event, payload),
  listen: (event: string, cb: (e: { payload: unknown }) => void) => {
    m.listeners.set(event, cb);
    return Promise.resolve(() => m.listeners.delete(event));
  },
}));
vi.mock("./api", () => ({
  api: {
    gitWindowOpen: () => m.gitWindowOpen(),
    gitWindowHide: () => m.gitWindowHide(),
    gitPushCommand: (p: string, t: string) => m.gitPushCommand(p, t),
  },
}));
vi.mock("./ui", () => ({ toast: (...a: unknown[]) => m.toast(...a) }));

import { GitWindowLink, type GitWindowContext } from "./git-window";

const settings: FilesSettings = {
  browser: "auto",
  linkClick: "desk",
  fileEditor: "",
  externalEditors: [],
  language: "en",
  theme: "desk",
  uiScale: 1,
  keys: {},
  treeLeft: true,
};

const flush = () => new Promise((r) => setTimeout(r, 0));

function ctx(over: Partial<GitWindowContext> = {}): GitWindowContext {
  return {
    project: () => "/p",
    settings: () => settings,
    busy: () => false,
    changed: vi.fn(),
    runInTerminal: vi.fn(),
    stateChanged: vi.fn(),
    ...over,
  };
}

function say(report: GitReport): void {
  m.listeners.get("git:said")!({ payload: report });
}

/** What was sent to the git window, in order. */
function sent(): unknown[] {
  return m.emitTo.mock.calls.map((c) => c[2]);
}

async function make(over: Partial<GitWindowContext> = {}): Promise<{ link: GitWindowLink; c: GitWindowContext }> {
  const c = ctx(over);
  const link = new GitWindowLink(c);
  await flush();
  m.emitTo.mockClear();
  return { link, c };
}

beforeEach(() => {
  vi.clearAllMocks();
  m.listeners.clear();
  m.gitPushCommand.mockImplementation(() => Promise.resolve("git push"));
});

describe("GitWindowLink", () => {
  it("says hello on construction, to the git window", async () => {
    new GitWindowLink(ctx());
    await flush();
    expect(m.emitTo).toHaveBeenCalledWith("git", "git:do", { op: "hello" });
  });

  it("a first open sends the project and Options once, on ready", async () => {
    const { link } = await make();
    await link.toggle();
    await flush();
    expect(m.gitWindowOpen).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual([]);
    say({ op: "ready" });
    say({ op: "state", open: true });
    expect(sent()).toEqual([
      { op: "settings", settings },
      { op: "project", project: "/p" },
    ]);
    expect(link.isOpen).toBe(true);
  });

  it("projectChanged and settingsChanged send while open, not while closed", async () => {
    const { link } = await make();
    say({ op: "ready" });
    say({ op: "state", open: true });
    m.emitTo.mockClear();
    link.projectChanged();
    link.settingsChanged();
    expect(sent()).toEqual([
      { op: "project", project: "/p" },
      { op: "settings", settings },
    ]);
    say({ op: "state", open: false });
    m.emitTo.mockClear();
    link.projectChanged();
    link.settingsChanged();
    expect(sent()).toEqual([]);
  });

  it("showing the window again sends the project and Options fresh", async () => {
    const { link } = await make();
    say({ op: "ready" });
    say({ op: "state", open: true });
    say({ op: "state", open: false });
    m.emitTo.mockClear();
    say({ op: "state", open: true });
    expect(sent()).toEqual([
      { op: "settings", settings },
      { op: "project", project: "/p" },
    ]);
    expect(link.isOpen).toBe(true);
  });

  it("opening a loaded window sends the project and Options once, without waiting for state", async () => {
    const { link, c } = await make();
    say({ op: "ready" });
    say({ op: "state", open: false });
    m.emitTo.mockClear();
    await link.toggle();
    expect(m.gitWindowOpen).toHaveBeenCalledTimes(1);
    expect(link.isOpen).toBe(true);
    expect(c.stateChanged).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual([
      { op: "settings", settings },
      { op: "project", project: "/p" },
    ]);
    say({ op: "state", open: true });
    say({ op: "state", open: true });
    expect(sent()).toHaveLength(2);
    expect(c.stateChanged).toHaveBeenCalledTimes(1);
  });

  it("an open right after ready does not send the project twice", async () => {
    const { link } = await make();
    say({ op: "ready" });
    await link.toggle();
    say({ op: "state", open: true });
    expect(sent()).toEqual([
      { op: "settings", settings },
      { op: "project", project: "/p" },
    ]);
    expect(link.isOpen).toBe(true);
  });

  it("after a main page reload an open window is found open", async () => {
    const c = ctx();
    const link = new GitWindowLink(c);
    await flush();
    expect(sent()).toEqual([{ op: "hello" }]);
    m.emitTo.mockClear();
    say({ op: "ready" });
    say({ op: "state", open: true });
    expect(link.isOpen).toBe(true);
    expect(c.stateChanged).toHaveBeenCalledTimes(1);
    m.emitTo.mockClear();
    link.projectChanged();
    expect(sent()).toEqual([{ op: "project", project: "/p" }]);
    await link.toggle();
    expect(m.gitWindowHide).toHaveBeenCalledTimes(1);
    expect(m.gitWindowOpen).not.toHaveBeenCalled();
  });

  it("a second click while opening does nothing", async () => {
    const { link } = await make();
    await Promise.all([link.toggle(), link.toggle()]);
    expect(m.gitWindowOpen).toHaveBeenCalledTimes(1);
  });

  it("toasts when the window cannot be hidden", async () => {
    m.gitWindowHide.mockImplementationOnce(() => Promise.reject("nope"));
    const { link } = await make();
    say({ op: "state", open: true });
    await link.toggle();
    expect(m.toast).toHaveBeenCalledWith("nope", { kind: "error" });
  });

  it("sends nothing while the window does not exist", async () => {
    const { link } = await make();
    link.projectChanged();
    link.settingsChanged();
    await flush();
    expect(sent()).toEqual([]);
    expect(m.gitWindowOpen).not.toHaveBeenCalled();
  });

  it("toggle hides an open window", async () => {
    const { link } = await make();
    say({ op: "state", open: true });
    expect(link.isOpen).toBe(true);
    await link.toggle();
    expect(m.gitWindowHide).toHaveBeenCalledTimes(1);
    expect(m.gitWindowOpen).not.toHaveBeenCalled();
  });

  it("toasts when the window cannot be opened", async () => {
    m.gitWindowOpen.mockImplementationOnce(() => Promise.reject("locked"));
    const { link } = await make();
    await link.toggle();
    expect(m.toast).toHaveBeenCalledWith("locked", expect.anything());
  });

  it("busy? is answered from the context", async () => {
    const busy = vi.fn((p: string) => p === "/busy");
    await make({ busy });
    say({ op: "ready" });
    m.emitTo.mockClear();
    say({ op: "busy?", id: 7, project: "/busy" });
    say({ op: "busy?", id: 8, project: "/idle" });
    expect(sent()).toEqual([
      { op: "busy", id: 7, busy: true },
      { op: "busy", id: 8, busy: false },
    ]);
  });

  it("pushInTerminal asks Rust for the command and opens a run tile", async () => {
    const { c } = await make();
    say({ op: "pushInTerminal", project: "/p", tags: "all" });
    await flush();
    expect(m.gitPushCommand).toHaveBeenCalledWith("/p", "all");
    expect(c.runInTerminal).toHaveBeenCalledWith("/p", "git push");
  });

  it("pushInTerminal that Rust refuses toasts and opens no tile", async () => {
    m.gitPushCommand.mockImplementationOnce(() => Promise.reject("no remote"));
    const { c } = await make();
    say({ op: "pushInTerminal", project: "/p", tags: "none" });
    await flush();
    expect(m.toast).toHaveBeenCalledWith("no remote", { kind: "error" });
    expect(c.runInTerminal).not.toHaveBeenCalled();
  });

  it("changed runs the poll", async () => {
    const { c } = await make();
    say({ op: "changed", project: "/p" });
    expect(c.changed).toHaveBeenCalledTimes(1);
  });

  it("state open false unpresses the button", async () => {
    const { link, c } = await make();
    say({ op: "state", open: true });
    expect(link.isOpen).toBe(true);
    expect(c.stateChanged).toHaveBeenCalledTimes(1);
    say({ op: "state", open: true });
    expect(c.stateChanged).toHaveBeenCalledTimes(1); // no change, no re-render
    say({ op: "state", open: false });
    expect(link.isOpen).toBe(false);
    expect(c.stateChanged).toHaveBeenCalledTimes(2);
  });
});
