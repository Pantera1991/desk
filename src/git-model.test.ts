import { afterEach, describe, expect, it, vi } from "vitest";
import type { Commit, PushPreview, PushTags, RepoRefs } from "./api";
import { layoutGraph } from "./git-graph";
import { busyAsker, type GitReport } from "./git-link";
import { GitModel, LOG_PAGE } from "./git-model";
import { offersPushInTerminal } from "./git-view";

const refs = (head: string): RepoRefs => ({ head, headCommit: null, refs: [], merging: false });
const commit = (hash: string, parents: string[] = []): Commit => ({ hash, parents, author: "a", time: 0, subject: hash });

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(over: Partial<ConstructorParameters<typeof GitModel>[0]["api"]> = {}) {
  const gitRefs = vi.fn(async (p: string) => refs(p));
  const api = {
    gitRefs,
    gitLog: vi.fn(async () => [commit("a")]),
    gitCheckout: vi.fn(async () => "ok"),
    gitMerge: vi.fn(async () => "ok"),
    gitCreateBranch: vi.fn(async () => "ok"),
    gitPush: vi.fn(async (_p: string, _tags: PushTags) => "pushed"),
    gitPushPreview: vi.fn(async (_p: string): Promise<PushPreview> => ({ remote: "origin", branch: "dev", remoteBranch: "dev", newBranch: false, total: 0, commits: [], files: [] })),
    gitFetch: vi.fn(async () => "fetched"),
    ...over,
  };
  const changed = vi.fn();
  const report = vi.fn<(r: GitReport) => void>();
  const busy = vi.fn<(project: string) => Promise<boolean>>(async () => false);
  const confirm = vi.fn<(message: string) => Promise<boolean>>(async () => true);
  const model = new GitModel({ api, changed, report, busy, confirm });
  return { api, gitRefs, changed, report, busy, confirm, model };
}

describe("GitModel", () => {
  it("a late answer for the previous project is dropped", async () => {
    const slow = deferred<RepoRefs>();
    const { model } = setup({ gitRefs: vi.fn((p: string) => (p === "/a" ? slow.promise : Promise.resolve(refs("b")))) });
    await model.setProject("/b");
    await model.setProject(null);
    const first = model.setProject("/a");
    const second = model.setProject("/b");
    expect(model.refs).toBeNull();
    expect(model.commits).toEqual([]);
    expect(model.rows).toEqual([]);
    await second;
    slow.resolve(refs("a"));
    await first;
    expect(model.project).toBe("/b");
    expect(model.refs?.head).toBe("b");
  });

  it("a push passes its tags on and remembers them", async () => {
    const { model, api } = setup();
    await model.setProject("/a");
    expect(model.pushTags).toBe("none");
    await model.run("push", undefined, undefined, "follow");
    expect(api.gitPush).toHaveBeenCalledWith("/a", "follow");
    expect(model.pushTags).toBe("follow");
  });

  it("a failing preview leaves a push failure and returns null", async () => {
    const { model } = setup({ gitPushPreview: vi.fn(() => Promise.reject("HEAD is not on a branch")) });
    await model.setProject("/a");
    expect(await model.preview()).toBeNull();
    expect(model.result).toEqual({ ok: false, message: "HEAD is not on a branch", terminal: false, action: "push" });
  });

  it("a preview while an action runs returns null without asking", async () => {
    const push = deferred<string>();
    const { model, api } = setup({ gitPush: vi.fn(() => push.promise) });
    await model.setProject("/a");
    const first = model.run("push");
    expect(await model.preview()).toBeNull();
    expect(api.gitPushPreview).not.toHaveBeenCalled();
    push.resolve("ok");
    await first;
  });

  it("actions are refused while one runs", async () => {
    const push = deferred<string>();
    const { model, api } = setup({ gitPush: vi.fn(() => push.promise), gitFetch: vi.fn(async () => "x") });
    await model.setProject("/a");
    const first = model.run("push");
    await model.run("fetch");
    expect(api.gitFetch).not.toHaveBeenCalled();
    expect(model.running).toBe("push");
    push.resolve("ok");
    await first;
    expect(model.running).toBeNull();
  });

  it("more appends and continues the graph", async () => {
    const page1 = Array.from({ length: LOG_PAGE }, (_, i) => commit(`c${i}`, [`c${i + 1}`]));
    const page2 = [commit(`c${LOG_PAGE}`, [`c${LOG_PAGE + 1}`]), commit(`c${LOG_PAGE + 1}`)];
    const gitLog = vi.fn(async (_p: string, skip: number) => (skip === 0 ? page1 : page2));
    const { model } = setup({ gitLog });
    await model.setProject("/a");
    expect(model.done).toBe(false);
    await model.more();
    expect(gitLog).toHaveBeenLastCalledWith("/a", LOG_PAGE);
    expect(model.done).toBe(true);
    expect(model.commits).toHaveLength(LOG_PAGE + 2);
    expect(model.rows).toEqual(layoutGraph([...page1, ...page2]).rows);
    await model.more();
    expect(gitLog).toHaveBeenCalledTimes(2);
  });

  it("a page that overlaps the last one (a commit made meanwhile) adds no duplicate", async () => {
    const page1 = fullPage(0);
    // One new commit on top shifted the log: page 2 starts with page 1's last commit.
    const page2 = [page1[LOG_PAGE - 1], commit("p1-0", ["p1-1"]), commit("p1-1")];
    const gitLog = vi.fn(async (_p: string, skip: number) => (skip === 0 ? page1 : page2));
    const { model } = setup({ gitLog });
    await model.setProject("/a");
    await model.more();
    const hashes = model.commits.map((c) => c.hash);
    expect(new Set(hashes).size).toBe(hashes.length);
    expect(hashes).toHaveLength(LOG_PAGE + 2);
    expect(model.rows).toHaveLength(LOG_PAGE + 2);
    expect(model.rows).toEqual(layoutGraph([...page1, ...page2.slice(1)]).rows);
  });

  it("the next page skips past the duplicates too", async () => {
    const page1 = fullPage(0);
    const page2 = [page1[LOG_PAGE - 1], ...fullPage(1).slice(0, LOG_PAGE - 1)];
    const gitLog = vi.fn(async (_p: string, skip: number) => (skip === 0 ? page1 : skip === LOG_PAGE ? page2 : []));
    const { model } = setup({ gitLog });
    await model.setProject("/a");
    await model.more();
    await model.more();
    expect(gitLog).toHaveBeenLastCalledWith("/a", 2 * LOG_PAGE);
  });

  it("a busy project asks before checkout", async () => {
    const { model, api, busy, confirm } = setup();
    busy.mockResolvedValue(true);
    confirm.mockResolvedValue(false);
    await model.setProject("/home/x/proj");
    await model.run("checkout", "refs/heads/dev");
    expect(busy).toHaveBeenCalledWith("/home/x/proj");
    expect(confirm).toHaveBeenCalledOnce();
    expect(confirm.mock.calls[0][0]).toContain("proj");
    expect(api.gitCheckout).not.toHaveBeenCalled();
    expect(model.running).toBeNull();
    confirm.mockResolvedValue(true);
    await model.run("checkout", "refs/heads/dev");
    expect(api.gitCheckout).toHaveBeenCalledWith("/home/x/proj", "refs/heads/dev");
  });

  it("a terminal failure is kept for the button", async () => {
    const { model } = setup({ gitPush: vi.fn(() => Promise.reject({ message: "needs ssh", terminal: true })) });
    await model.setProject("/a");
    await model.run("push");
    expect(model.result).toEqual({ ok: false, message: "needs ssh", terminal: true, action: "push" });
    expect(offersPushInTerminal(model.result)).toBe(true);
  });

  it("a fetch that needs a terminal shows its message and offers no push", async () => {
    const { model } = setup({ gitFetch: vi.fn(() => Promise.reject({ message: "auth failed", terminal: true })) });
    await model.setProject("/a");
    await model.run("fetch");
    expect(model.result).toEqual({ ok: false, message: "auth failed", terminal: true, action: "fetch" });
    expect(offersPushInTerminal(model.result)).toBe(false);
  });

  it("the same project again keeps the result and loads nothing", async () => {
    const gitLog = vi.fn(async () => [commit("a")]);
    const { model, gitRefs } = setup({ gitLog, gitPush: vi.fn(() => Promise.reject({ message: "needs ssh", terminal: true })) });
    await model.setProject("/a");
    await model.run("push");
    const result = model.result;
    gitRefs.mockClear();
    gitLog.mockClear();
    await model.setProject("/a");
    expect(model.result).toBe(result);
    expect(gitRefs).not.toHaveBeenCalled();
    expect(gitLog).not.toHaveBeenCalled();
  });

  it("success reports changed and reloads", async () => {
    const { model, api, gitRefs, report, changed } = setup();
    await model.setProject("/a");
    gitRefs.mockClear();
    await model.run("newBranch", undefined, "feat");
    expect(api.gitCreateBranch).toHaveBeenCalledWith("/a", "feat");
    expect(gitRefs).toHaveBeenCalledOnce();
    expect(model.result).toEqual({ ok: true, message: "ok", terminal: false, action: "newBranch" });
    expect(report).toHaveBeenCalledWith({ op: "changed", project: "/a" });
    expect(changed).toHaveBeenCalled();
  });

  it("a failing busy question runs nothing and does not block later actions", async () => {
    const { model, api, busy } = setup();
    busy.mockRejectedValueOnce(new Error("send failed"));
    await model.setProject("/a");
    await model.run("checkout", "refs/heads/dev");
    expect(api.gitCheckout).not.toHaveBeenCalled();
    expect(model.running).toBeNull();
    await model.run("checkout", "refs/heads/dev");
    expect(api.gitCheckout).toHaveBeenCalledOnce();
  });

  it("an action finishing after a project switch leaves the new project alone", async () => {
    const push = deferred<string>();
    const { model, report } = setup({ gitPush: vi.fn(() => push.promise) });
    await model.setProject("/a");
    const action = model.run("push");
    await model.setProject("/b");
    push.resolve("ok");
    await action;
    expect(model.result).toBeNull();
    expect(model.refs?.head).toBe("/b");
    expect(model.running).toBeNull();
    expect(report).toHaveBeenCalledWith({ op: "changed", project: "/a" });
  });

  it("a failure does not report changed", async () => {
    const { model, report } = setup({ gitFetch: vi.fn(() => Promise.reject("no network")) });
    await model.setProject("/a");
    await model.run("fetch");
    expect(model.result).toEqual({ ok: false, message: "no network", terminal: false, action: "fetch" });
    expect(report).not.toHaveBeenCalled();
  });

  it("a load error clears refs and commits", async () => {
    const { model } = setup({ gitRefs: vi.fn(() => Promise.reject("not a repository")) });
    await model.setProject("/a");
    expect(model.error).toBe("not a repository");
    expect(model.refs).toBeNull();
    expect(model.commits).toEqual([]);
  });

  it("an action that needs a ref or a name throws without one", async () => {
    const { model } = setup();
    await model.setProject("/a");
    await expect(model.run("merge")).rejects.toThrow();
    await expect(model.run("newBranch")).rejects.toThrow();
    expect(model.running).toBeNull();
  });

  it("clearResult and fail set the result line and redraw", async () => {
    const { model, changed } = setup();
    await model.setProject("/a");
    changed.mockClear();
    model.fail("boom");
    expect(model.result).toEqual({ ok: false, message: "boom", terminal: false, action: null });
    model.clearResult();
    expect(model.result).toBeNull();
    expect(changed).toHaveBeenCalledTimes(2);
  });
});

/** Lets every pending microtask run: a search that does not wait would give up meanwhile. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A full page (so the log is not done) of a straight line named `p<n>-<i>`. */
const fullPage = (n: number): Commit[] =>
  Array.from({ length: LOG_PAGE }, (_, i) => commit(`p${n}-${i}`, [i + 1 < LOG_PAGE ? `p${n}-${i + 1}` : `p${n + 1}-0`]));

describe("GitModel.loadUntil", () => {
  it("waits for a page a scroll is already fetching and finds the tip on it", async () => {
    const page2 = deferred<Commit[]>();
    const gitLog = vi.fn((_p: string, skip: number) => (skip === 0 ? Promise.resolve(fullPage(0)) : page2.promise));
    const { model } = setup({ gitLog });
    await model.setProject("/a");
    const scroll = model.more();
    const found = model.loadUntil("p1-3", 10);
    await settle();
    page2.resolve(fullPage(1));
    await scroll;
    expect(await found).toBe(true);
    expect(gitLog).toHaveBeenCalledTimes(2);
  });

  it("waits for a reload in flight before looking", async () => {
    const log = deferred<Commit[]>();
    const { model } = setup({ gitLog: vi.fn(() => log.promise) });
    const loading = model.setProject("/a");
    const found = model.loadUntil("p0-7", 10);
    await settle();
    log.resolve(fullPage(0));
    await loading;
    expect(await found).toBe(true);
  });

  it("gives up after maxPages more pages", async () => {
    const gitLog = vi.fn(async (_p: string, skip: number) => fullPage(skip / LOG_PAGE));
    const { model } = setup({ gitLog });
    await model.setProject("/a");
    expect(await model.loadUntil("nowhere", 3)).toBe(false);
    expect(gitLog).toHaveBeenCalledTimes(4);
  });

  it("stops when the project changes and fetches no more pages of the old one", async () => {
    const page2 = deferred<Commit[]>();
    const gitLog = vi.fn((p: string, skip: number) =>
      p === "/a" && skip > 0 ? page2.promise : Promise.resolve(fullPage(skip / LOG_PAGE)),
    );
    const { model } = setup({ gitLog });
    await model.setProject("/a");
    const search = model.loadUntil("nowhere", 10);
    await model.setProject("/b");
    page2.resolve(fullPage(1));
    expect(await search).toBe(false);
    expect(gitLog.mock.calls.filter(([p, skip]) => p === "/a" && skip > 0)).toHaveLength(1);
  });
});

describe("busyAsker", () => {
  afterEach(() => vi.useRealTimers());

  it("resolves with the matching answer", async () => {
    const sent: GitReport[] = [];
    const asker = busyAsker((r) => sent.push(r));
    const answer = asker.ask("/a");
    expect(sent).toEqual([{ op: "busy?", id: 1, project: "/a" }]);
    asker.answer(99, true);
    asker.answer(1, true);
    await expect(answer).resolves.toBe(true);
  });

  it("falls back to false after 2 s", async () => {
    vi.useFakeTimers();
    const asker = busyAsker(() => undefined);
    const answer = asker.ask("/a");
    await vi.advanceTimersByTimeAsync(2000);
    await expect(answer).resolves.toBe(false);
  });
});
