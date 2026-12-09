import { describe, expect, it } from "vitest";
import { PROJECT_SIZE_FRESH_MS, ProjectSizes } from "./project-size";

const HOUR = PROJECT_SIZE_FRESH_MS;
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};

function storage(initial?: string) {
  const data = new Map<string, string>(initial === undefined ? [] : [["desk.projectSizes", initial]]);
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

/** A size count the test answers by hand, one call at a time. */
function io() {
  const calls: { path: string; skip: string[]; answer: (bytes: number | null) => void }[] = [];
  let inFlight = 0;
  let most = 0;
  return {
    calls,
    most: () => most,
    size: (path: string, skip: string[]) =>
      new Promise<number | null>((resolve) => {
        most = Math.max(most, ++inFlight);
        calls.push({ path, skip, answer: (b) => (inFlight--, resolve(b)) });
      }),
  };
}
const item = (path: string, skip: string[] = []) => ({ path, skip });

describe("ProjectSizes", () => {
  it("counts only sizes older than an hour, with the folders to skip", async () => {
    const now = 10 * HOUR;
    const store = storage(JSON.stringify({ "/a": { bytes: 5, at: now - 1000, skip: [] }, "/b": { bytes: 7, at: now - 2 * HOUR, skip: ["/b/wt"] } }));
    const fake = io();
    const sizes = new ProjectSizes(fake, store, () => now);
    sizes.refresh([item("/a"), item("/b", ["/b/wt"])], () => {});
    await settle();
    expect(fake.calls.map((c) => [c.path, c.skip])).toEqual([["/b", ["/b/wt"]]]);
    expect(sizes.get("/a")).toBe(5);
    fake.calls[0]!.answer(9);
    await settle();
    expect(sizes.get("/b")).toBe(9);
  });

  it("a size kept without what it left out is counted once more", async () => {
    const store = storage(JSON.stringify({ "/a": { bytes: 5, at: 0 } }));
    const fake = io();
    const sizes = new ProjectSizes(fake, store, () => 1000);
    expect(sizes.get("/a")).toBe(5);
    sizes.refresh([item("/a")], () => {});
    await settle();
    expect(fake.calls.map((c) => c.path)).toEqual(["/a"]);
  });

  it("a count that failed is not tried again within the hour and shows no size", async () => {
    let now = 0;
    const fake = io();
    const sizes = new ProjectSizes(fake, null, () => now);
    sizes.refresh([item("/big")], () => {});
    await settle();
    fake.calls[0]!.answer(null);
    await settle();
    expect(sizes.get("/big")).toBeUndefined();
    now = HOUR - 1;
    sizes.refresh([item("/big")], () => {});
    await settle();
    expect(fake.calls).toHaveLength(1);
    now = HOUR;
    sizes.refresh([item("/big")], () => {});
    await settle();
    expect(fake.calls).toHaveLength(2);
  });

  it("a second refresh while counting replaces the queue and never counts two at once", async () => {
    const fake = io();
    const sizes = new ProjectSizes(fake, null, () => 0);
    let changedFirst = 0;
    let changedSecond = 0;
    sizes.refresh([item("/a"), item("/b"), item("/c")], () => changedFirst++);
    await settle();
    sizes.refresh([item("/a"), item("/c"), item("/d")], () => changedSecond++);
    await settle();
    expect(fake.calls.map((c) => c.path)).toEqual(["/a"]);
    fake.calls[0]!.answer(1);
    await settle();
    fake.calls[1]!.answer(2);
    await settle();
    fake.calls[2]!.answer(3);
    await settle();
    expect(fake.calls.map((c) => c.path)).toEqual(["/a", "/c", "/d"]);
    expect(fake.most()).toBe(1);
    expect([changedFirst, changedSecond]).toEqual([0, 3]);
  });

  it("forgets projects that are gone and keeps the sizes for the next start", async () => {
    const store = storage(JSON.stringify({ "/old": { bytes: 1, at: 0 } }));
    const fake = io();
    const sizes = new ProjectSizes(fake, store, () => 0);
    sizes.refresh([item("/a")], () => {});
    await settle();
    fake.calls[0]!.answer(42);
    await settle();
    expect(sizes.get("/old")).toBeUndefined();
    const again = new ProjectSizes(io(), store, () => 0);
    expect(again.get("/a")).toBe(42);
    expect(again.get("/old")).toBeUndefined();
  });

  it("counts again at once when the worktrees inside changed, and says what the count left out", async () => {
    const fake = io();
    const sizes = new ProjectSizes(fake, null, () => 0);
    sizes.refresh([item("/a")], () => {});
    await settle();
    fake.calls[0]!.answer(10);
    await settle();
    expect(sizes.skipped("/a")).toEqual([]);
    sizes.refresh([item("/a", ["/a/wt"])], () => {});
    await settle();
    expect(fake.calls.map((c) => [c.path, c.skip])).toEqual([
      ["/a", []],
      ["/a", ["/a/wt"]],
    ]);
    fake.calls[1]!.answer(4);
    await settle();
    expect(sizes.get("/a")).toBe(4);
    expect(sizes.skipped("/a")).toEqual(["/a/wt"]);
  });

  it("an empty list of projects forgets nothing", async () => {
    const store = storage(JSON.stringify({ "/a": { bytes: 5, at: 0, skip: [] } }));
    const sizes = new ProjectSizes(io(), store, () => 0);
    sizes.refresh([], () => {});
    await settle();
    expect(sizes.get("/a")).toBe(5);
    expect(new ProjectSizes(io(), store, () => 0).get("/a")).toBe(5);
  });

  it("a failed count again keeps the last size it had, for another hour", async () => {
    let now = 2 * HOUR;
    const fake = io();
    const sizes = new ProjectSizes(fake, null, () => now);
    sizes.refresh([item("/big")], () => {});
    await settle();
    fake.calls[0]!.answer(70);
    await settle();
    now += HOUR;
    sizes.refresh([item("/big", ["/big/wt"])], () => {});
    await settle();
    fake.calls[1]!.answer(null);
    await settle();
    expect(sizes.get("/big")).toBe(70);
    expect(sizes.skipped("/big")).toEqual([]);
    now += HOUR - 1;
    sizes.refresh([item("/big", ["/big/wt"])], () => {});
    await settle();
    expect(fake.calls).toHaveLength(2);
  });

  it("starts empty from a broken store", () => {
    const sizes = new ProjectSizes(io(), storage("{not json"), () => 0);
    expect(sizes.get("/a")).toBeUndefined();
  });
});
