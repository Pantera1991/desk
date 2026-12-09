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
    const store = storage(JSON.stringify({ "/a": { bytes: 5, at: now - 1000 }, "/b": { bytes: 7, at: now - 2 * HOUR } }));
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

  it("starts empty from a broken store", () => {
    const sizes = new ProjectSizes(io(), storage("{not json"), () => 0);
    expect(sizes.get("/a")).toBeUndefined();
  });
});
