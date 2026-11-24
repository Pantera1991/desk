import { describe, expect, it } from "vitest";
import { layoutGraph, LANE_COLORS } from "./git-graph";

const c = (hash: string, ...parents: string[]) => ({ hash, parents });

describe("layoutGraph", () => {
  it("a straight line stays in lane 0", () => {
    const { rows } = layoutGraph([c("A", "B"), c("B", "C"), c("C")]);
    expect(rows.map((r) => r.lane)).toEqual([0, 0, 0]);
    expect(rows[0].up).toEqual([]);
    expect(rows[0].down).toEqual([{ from: 0, to: 0, color: rows[0].color }]);
    expect(rows[2].down).toEqual([]);
    expect(rows.every((r) => !r.merge)).toBe(true);
  });

  it("a branch and its merge", () => {
    const { rows, state } = layoutGraph([c("M", "B", "D"), c("D", "B"), c("B")]);
    const [m, d, b] = rows;
    expect(m.lane).toBe(0);
    expect(m.merge).toBe(true);
    expect(m.down).toEqual([
      { from: 0, to: 0, color: m.color },
      { from: 0, to: 1, color: d.color },
    ]);
    expect(d.lane).toBe(1);
    expect(d.merge).toBe(false);
    expect(d.up).toEqual([
      { from: 0, to: 0, color: m.color },
      { from: 1, to: 1, color: d.color },
    ]);
    expect(d.down).toEqual([
      { from: 1, to: 1, color: d.color },
      { from: 0, to: 0, color: m.color },
    ]);
    expect(b.lane).toBe(0);
    expect(b.up).toEqual([
      { from: 0, to: 0, color: m.color },
      { from: 1, to: 0, color: d.color },
    ]);
    expect(b.down).toEqual([]);
    expect(state.lanes).toEqual([]);
  });

  it("parallel branch tips get their own lanes", () => {
    const { rows } = layoutGraph([c("X", "P"), c("Y", "Q"), c("P"), c("Q")]);
    expect(rows[0].lane).toBe(0);
    expect(rows[1].lane).toBe(1);
    expect(rows[0].color).not.toBe(rows[1].color);
    expect(rows[2].lane).toBe(0);
    expect(rows[3].lane).toBe(1);
  });

  it("a freed lane is reused", () => {
    // Lanes 0, 1, 2 wait for AP, XP, YP. XP is a root, which frees the middle
    // lane 1, so the next new tip N takes it instead of opening lane 3.
    const { rows } = layoutGraph([c("A", "AP"), c("X", "XP"), c("Y", "YP"), c("XP"), c("N", "NP")]);
    expect(rows.slice(0, 4).map((r) => r.lane)).toEqual([0, 1, 2, 1]);
    expect(rows[4].lane).toBe(1);
  });

  it("colors wrap around after LANE_COLORS lanes", () => {
    const tips = Array.from({ length: LANE_COLORS + 1 }, (_, i) => c(`T${i}`, `P${i}`));
    const { rows } = layoutGraph(tips);
    expect(rows[LANE_COLORS].lane).toBe(LANE_COLORS);
    expect(rows[LANE_COLORS].color).toBe(rows[0].color);
  });

  it("pages continue from the previous state", () => {
    const all = [c("M", "B", "D"), c("D", "B"), c("E", "F"), c("B", "C"), c("F", "C"), c("C")];
    const whole = layoutGraph(all);
    for (let cut = 1; cut < all.length; cut++) {
      const first = layoutGraph(all.slice(0, cut));
      const rest = layoutGraph(all.slice(cut), first.state);
      expect([...first.rows, ...rest.rows]).toEqual(whole.rows);
      expect(rest.state).toEqual(whole.state);
    }
  });

  it("does not mutate the state it is given", () => {
    const first = layoutGraph([c("A", "B", "C")]);
    const copy = structuredClone(first.state);
    const one = layoutGraph([c("B"), c("C")], first.state);
    expect(first.state).toEqual(copy);
    expect(layoutGraph([c("B"), c("C")], first.state)).toEqual(one);
  });
});
