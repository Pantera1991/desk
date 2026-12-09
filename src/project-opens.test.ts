import { describe, expect, it } from "vitest";
import { OPENS_DAYS, ProjectOpens } from "./project-opens";

const DAY = 86_400_000;

function storage(initial?: string) {
  const data = new Map<string, string>(initial === undefined ? [] : [["desk.projectOpens", initial]]);
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe("ProjectOpens", () => {
  it("counts the opens of each project", () => {
    const opens = new ProjectOpens();
    opens.record("/h/a");
    opens.record("/h/a");
    opens.record("/h/b");
    expect(opens.count("/h/a")).toBe(2);
    expect(opens.count("/h/b")).toBe(1);
    expect(opens.count("/h/never")).toBe(0);
  });

  it("an open older than 30 days no longer counts", () => {
    let now = 100 * DAY;
    const opens = new ProjectOpens(null, () => now);
    opens.record("/h/a");
    now += (OPENS_DAYS - 1) * DAY;
    opens.record("/h/a");
    expect(opens.count("/h/a")).toBe(2);
    now += DAY;
    expect(opens.count("/h/a")).toBe(1);
    now += OPENS_DAYS * DAY;
    expect(opens.count("/h/a")).toBe(0);
  });

  it("remembers the counts between starts and drops the days that ran out", () => {
    let now = 100 * DAY;
    const store = storage();
    const first = new ProjectOpens(store, () => now);
    first.record("/h/a");
    first.record("/h/old");
    expect(new ProjectOpens(store, () => now).count("/h/a")).toBe(1);
    now += OPENS_DAYS * DAY;
    const later = new ProjectOpens(store, () => now);
    later.record("/h/a");
    expect(later.count("/h/a")).toBe(1);
    expect(JSON.parse(store.data.get("desk.projectOpens")!)).toEqual({ "/h/a": { [String(100 + OPENS_DAYS)]: 1 } });
  });

  it("starts from nothing on a broken store", () => {
    expect(new ProjectOpens(storage("not json")).count("/h/a")).toBe(0);
    const odd = new ProjectOpens(storage(JSON.stringify({ "/h/a": { x: 3, "5": "many" }, "/h/b": null })));
    expect(odd.count("/h/a")).toBe(0);
    odd.record("/h/b");
    expect(odd.count("/h/b")).toBe(1);
  });
});
