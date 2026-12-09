import { describe, expect, it } from "vitest";
import {
  add,
  cardLayout,
  toggleFold,
  autoColumns,
  autoLanes,
  distribute,
  flatten,
  grow,
  group,
  groups,
  move,
  moveGroup,
  moveGroupToNewLane,
  moveInGroup,
  place,
  prune,
  remove,
  reorderCard,
  restore,
  setLaneCount,
  shortestLane,
  split,
  tabDrop,
} from "./lanes";

// Session keys as in sessions.ts: "/a" is the main session, "codex#0:/a" another one of /a.
const of = (k: string) => k.slice(k.indexOf(":") + 1);

describe("lanes", () => {
  it("adds to the shortest lane and never twice", () => {
    let l = [["/a", "/b"], ["/c"], []];
    expect(shortestLane(l)).toBe(2);
    l = add(l, "/d");
    expect(l).toEqual([["/a", "/b"], ["/c"], ["/d"]]);
    expect(add(l, "/a")).toBe(l);
  });

  it("adds to a layout with no lanes", () => {
    expect(add([], "/a")).toEqual([["/a"]]);
  });

  it("moves within and across lanes", () => {
    const l = [["/a", "/b", "/c"], ["/d"]];
    expect(move(l, "/a", 0, 2)).toEqual([["/b", "/c", "/a"], ["/d"]]);
    expect(move(l, "/c", 1, 0)).toEqual([["/a", "/b"], ["/c", "/d"]]);
    expect(move(l, "/c", 1, 99)).toEqual([["/a", "/b"], ["/d", "/c"]]);
    expect(move(l, "/c", 5, 0)).toBe(l);
  });

  it("removes", () => {
    expect(remove([["/a"], ["/b"]], "/a")).toEqual([[], ["/b"]]);
  });

  it("shrinking lanes keeps every tile", () => {
    const l = [["/a"], ["/b", "/c"], ["/d"], ["/e"]];
    const two = setLaneCount(l, 2);
    expect(two).toHaveLength(2);
    expect(flatten(two).sort()).toEqual(["/a", "/b", "/c", "/d", "/e"]);
    expect(setLaneCount(l, 6)).toHaveLength(6);
    expect(setLaneCount(l, 0)).toHaveLength(1);
  });

  it("restores saved tiles plus autostart, in order", () => {
    const saved = [["/a"], ["/b"], [], []];
    expect(restore(saved, ["/b", "/x"], 4)).toEqual([["/a"], ["/b"], ["/x"], []]);
    expect(restore([], [], 4)).toEqual([[], [], [], []]);
  });

  it("adds a project's next session under its card", () => {
    const l = [["/a", "/b"], ["/c"]];
    expect(add(l, "claude#1:/a", of)).toEqual([["/a", "claude#1:/a", "/b"], ["/c"]]);
    expect(add(l, "codex#0:/c", of)).toEqual([["/a", "/b"], ["/c", "codex#0:/c"]]);
    expect(add(l, "/d", of)).toEqual([["/a", "/b"], ["/c", "/d"]]);
  });

  it("splits a lane into project cards", () => {
    expect(groups(["/a", "claude#1:/a", "/b", "codex#0:/b"], of)).toEqual([
      ["/a", "claude#1:/a"],
      ["/b", "codex#0:/b"],
    ]);
  });

  it("pulls scattered sessions of a project together", () => {
    const l = [["/a", "/b", "claude#1:/a"], ["codex#0:/a", "/c"]];
    expect(group(l, of)).toEqual([["/a", "claude#1:/a", "codex#0:/a", "/b"], ["/c"]]);
  });

  it("moves a whole project card", () => {
    const l = [["/a", "claude#1:/a", "/b"], ["/c"]];
    expect(moveGroup(l, "/a", of, 1, 1)).toEqual([["/b"], ["/c", "/a", "claude#1:/a"]]);
    expect(moveGroup(l, "/a", of, 0, 1)).toEqual([["/b", "/a", "claude#1:/a"], ["/c"]]);
    expect(moveGroup(l, "/x", of, 0, 0)).toBe(l);
  });

  it("balances sessions across columns in order", () => {
    expect(distribute([1, 1, 1, 1], 2)).toEqual([2, 2]);
    expect(distribute([3, 1, 1, 1], 2)).toEqual([1, 3]);
    expect(distribute([1, 1], 5)).toEqual([1, 1]);
    expect(distribute([2, 1, 1], 3)).toEqual([1, 1, 1]);
  });

  it("picks columns from what is open and the window size", () => {
    const W = 2000;
    const H = 1100;
    expect(autoColumns([1], W, H)).toBe(1);
    expect(autoColumns([1, 1], W, H)).toBe(2);
    expect(autoColumns([1, 1, 1], W, H)).toBe(3);
    expect(autoColumns([2, 1], W, H)).toBe(2); // a project with two sessions stays one card
    expect(autoColumns([1, 1, 1, 1, 1, 1], W, H)).toBe(4);
    expect(autoColumns([1, 1, 1], 900, H)).toBe(1); // narrow window: no 300px columns
    expect(autoColumns(Array(20).fill(1), W, H)).toBeLessThanOrEqual(4); // never below the minimum width
  });

  it("lays out lanes automatically, keeping the card order", () => {
    const lanes = [["/a", "claude#1:/a", "/b"], ["/c"], [], []];
    expect(autoLanes(lanes, of, 2000, 1100)).toEqual([["/a", "claude#1:/a"], ["/b"], ["/c"]]);
    expect(autoLanes([[], []], of, 2000, 1100)).toEqual([[]]);
  });

  it("places a new project in an empty lane, then a new one while there is room", () => {
    expect(place([[]], "/a", of, 3)).toEqual([["/a"]]);
    expect(place([["/a"]], "/b", of, 3)).toEqual([["/a"], ["/b"]]);
    expect(place([["/a"], ["/b"], ["/c"]], "/d", of, 3)).toEqual([["/a", "/d"], ["/b"], ["/c"]]);
    expect(place([["/a", "/b"], ["/c"]], "/d", of, 2)).toEqual([["/a", "/b"], ["/c", "/d"]]);
  });

  it("places another session of a project in its card, wherever there is room", () => {
    const l = [["/a"], ["/b"]];
    expect(place(l, "claude#1:/b", of, 6)).toEqual([["/a"], ["/b", "claude#1:/b"]]);
    expect(place(l, "/a", of, 6)).toBe(l);
  });

  it("moves a project card to a new lane", () => {
    const l = [["/a", "claude#1:/a", "/b"], ["/c"]];
    expect(moveGroupToNewLane(l, "/a", of, 0)).toEqual([["/a", "claude#1:/a"], ["/b"], ["/c"]]);
    expect(moveGroupToNewLane(l, "/b", of, 2)).toEqual([["/a", "claude#1:/a"], ["/c"], ["/b"]]);
    expect(moveGroupToNewLane(l, "/c", of, 1)).toEqual([["/a", "claude#1:/a", "/b"], ["/c"], []]);
    expect(moveGroupToNewLane(l, "/x", of, 0)).toBe(l);
  });

  it("reorders sessions inside their card only", () => {
    const l = [["/b", "/a", "claude#1:/a", "shell#0:/a"], ["/c"]];
    expect(moveInGroup(l, "shell#0:/a", of, 0)).toEqual([["/b", "shell#0:/a", "/a", "claude#1:/a"], ["/c"]]);
    expect(moveInGroup(l, "/a", of, 2)).toEqual([["/b", "claude#1:/a", "shell#0:/a", "/a"], ["/c"]]);
    expect(moveInGroup(l, "/a", of, 99)).toEqual([["/b", "claude#1:/a", "shell#0:/a", "/a"], ["/c"]]);
    expect(moveInGroup(l, "/x", of, 0)).toBe(l);
  });

  it("moves a card in reading order, each lane keeping its number of cards", () => {
    const l = [["/a", "claude#1:/a", "/b"], ["/c"]];
    // To the front: the cards flow through the lanes, so /b goes on to the second one.
    expect(reorderCard(l, "/c", of, "/a")).toEqual([["/c", "/a", "claude#1:/a"], ["/b"]]);
    expect(reorderCard(l, "/a", of, null)).toEqual([["/b", "/c"], ["/a", "claude#1:/a"]]);
    // Inside one lane the others stay where they are.
    expect(reorderCard(l, "/b", of, "/a")).toEqual([["/b", "/a", "claude#1:/a"], ["/c"]]);
    // An empty lane stays empty, so the grid keeps its columns.
    expect(reorderCard([["/a"], [], ["/b"]], "/b", of, "/a")).toEqual([["/b"], [], ["/a"]]);
    expect(reorderCard(l, "/x", of, "/a")).toBe(l);
    expect(reorderCard(l, "/a", of, "/x")).toBe(l);
    expect(reorderCard(l, "/a", of, "/a")).toBe(l);
  });

  describe("dropping a tab in a row of tabs", () => {
    // Tabs in ⌘1–9 order: /a has three sessions (tabs 0–2), /b two (3–4), /c one (5).
    const keys = ["/a", "claude#1:/a", "claude#2:/a", "/b", "claude#1:/b", "/c"];

    it("moves a session among its project's sessions, to the nearest gap", () => {
      expect(tabDrop(keys, "claude#2:/a", of, 0.3)).toEqual({ slot: 0, kind: "session", before: "/a" });
      expect(tabDrop(keys, "/a", of, 1.6)).toEqual({ slot: 2, kind: "session", before: "claude#2:/a" });
      expect(tabDrop(keys, "/a", of, 2.7)).toEqual({ slot: 3, kind: "session", before: null });
      expect(tabDrop(keys, "/a", of, 3)).toEqual({ slot: 3, kind: "session", before: null });
    });

    it("changes nothing right next to the tab itself", () => {
      expect(tabDrop(keys, "/a", of, 0.4)).toBeNull();
      expect(tabDrop(keys, "/a", of, 1.2)).toBeNull();
      expect(tabDrop(keys, "/c", of, 5.5)).toBeNull();
    });

    it("moves the whole card past another project, to that card's nearer end", () => {
      expect(tabDrop(keys, "/c", of, 0.2)).toEqual({ slot: 0, kind: "card", before: "/a" });
      expect(tabDrop(keys, "/c", of, 1.4)).toEqual({ slot: 0, kind: "card", before: "/a" });
      expect(tabDrop(keys, "/c", of, 3.2)).toEqual({ slot: 3, kind: "card", before: "/b" });
      expect(tabDrop(keys, "claude#1:/a", of, 5.8)).toEqual({ slot: 6, kind: "card", before: null });
      expect(tabDrop(keys, "/a", of, 99)).toEqual({ slot: 6, kind: "card", before: null });
      expect(tabDrop(keys, "/c", of, -5)).toEqual({ slot: 0, kind: "card", before: "/a" });
    });

    it("the near end of a neighbour is the edge of its own card", () => {
      // Half way into /b from /a's side: /a's last place.
      expect(tabDrop(keys, "/a", of, 3.4)).toEqual({ slot: 3, kind: "session", before: null });
      expect(tabDrop(keys, "claude#1:/b", of, 2.6)).toEqual({ slot: 3, kind: "session", before: "/b" });
      // Already there: nothing to do.
      expect(tabDrop(keys, "claude#2:/a", of, 3.4)).toBeNull();
      expect(tabDrop(keys, "/b", of, 2.6)).toBeNull();
      expect(tabDrop(keys, "/c", of, 4.6)).toBeNull();
    });

    it("a row of projects moves cards, a row of one project's sessions moves sessions", () => {
      const projects = ["/a", "/b", "/c"];
      const self = (p: string) => p;
      expect(tabDrop(projects, "/c", self, 0.4)).toEqual({ slot: 0, kind: "card", before: "/a" });
      expect(tabDrop(projects, "/a", self, 2.6)).toEqual({ slot: 3, kind: "card", before: null });
      expect(tabDrop(projects, "/a", self, 1.3)).toBeNull();
      const sessions = keys.slice(0, 3);
      const mine = () => "/a";
      expect(tabDrop(sessions, "claude#2:/a", mine, 0.2)).toEqual({ slot: 0, kind: "session", before: "/a" });
      expect(tabDrop(sessions, "/a", mine, 9)).toEqual({ slot: 3, kind: "session", before: null });
    });

    it("ignores a tab it does not know", () => {
      expect(tabDrop(keys, "/x", of, 0)).toBeNull();
    });
  });

  it("drops empty lanes together with their widths", () => {
    expect(prune([["/a"], [], ["/b"]], [2, 1, 3])).toEqual({ lanes: [["/a"], ["/b"]], widths: [2, 3] });
    expect(prune([[], []], [1, 1])).toEqual({ lanes: [[]], widths: [1] });
    expect(prune([["/a"]], [])).toEqual({ lanes: [["/a"]], widths: [1] });
  });

  it("splits two neighbours' weight by where the line was dragged", () => {
    expect(split(2, 100, 100, 50, 10)).toEqual([1.5, 0.5]);
    expect(split(2, 100, 100, -500, 10)).toEqual([0.1, 1.9]); // neither side below the minimum
    expect(split(3, 300, 0, 0, 0)).toEqual([3, 0]);
  });

  it("grow keeps the ratios but never lets a row's weights add up to less than 1", () => {
    // Flexbox hands out only part of the room when the grow factors add up to
    // less than 1: a lone column of weight 0.75 filled three quarters of the window.
    expect(Number(grow(0.75))).toBeGreaterThanOrEqual(1);
    expect(Number(grow(0.05))).toBeGreaterThanOrEqual(1); // a side squeezed to its minimum
    expect(Number(grow(0.97)) / Number(grow(0.53))).toBeCloseTo(0.97 / 0.53);
  });

  it("a card left in tabs or side by side stacks its last session, so it can fold", () => {
    // Tabs show one session unfolded: a lone session of a card still set to tabs never folded (⌘J).
    expect(cardLayout("tabs", 1)).toBe("stack");
    expect(cardLayout("row", 1)).toBe("stack");
    expect(cardLayout("tabs", 2)).toBe("tabs");
    expect(cardLayout("row", 3)).toBe("row");
    expect(cardLayout("stack", 2)).toBe("stack");
  });

  it("a side-by-side card with every session folded stacks their headers", () => {
    // Side by side, a folded session is a narrow upright strip: a card of strips alone would have no height of its own.
    expect(cardLayout("row", 3, 0)).toBe("stack");
    expect(cardLayout("row", 3, 1)).toBe("row");
    expect(cardLayout("row", 3, 3)).toBe("row");
    expect(cardLayout("stack", 3, 0)).toBe("stack");
  });

  it("a card in tabs with every session folded stacks their headers", () => {
    // Tabs always show one session unfolded: a card of several tabs could not be folded at all.
    expect(cardLayout("tabs", 3, 0)).toBe("stack");
    expect(cardLayout("tabs", 3, 1)).toBe("tabs");
  });

  it("folding in a card showing tabs folds the whole card", () => {
    const tabs = { tabbed: true, tabs: true };
    expect(toggleFold(["x"], "b", ["a", "b", "c"], tabs)).toEqual(["x", "a", "b", "c"]);
    // A session left folded from before the card turned to tabs: still a fold, never a silent unfold.
    expect(toggleFold(["b"], "b", ["a", "b", "c"], tabs)).toEqual(["a", "b", "c"]);
    // Too low for its sessions, a stacked card shows tabs as well.
    expect(toggleFold([], "a", ["a", "b"], { tabbed: true, tabs: false })).toEqual(["a", "b"]);
  });

  it("unfolding a session of a folded card set to tabs brings the tabs back", () => {
    expect(toggleFold(["x", "a", "b", "c"], "b", ["a", "b", "c"], { tabbed: false, tabs: true })).toEqual(["x"]);
  });

  it("one under another or side by side, a session folds and unfolds alone", () => {
    const stack = { tabbed: false, tabs: false };
    expect(toggleFold(["a"], "b", ["a", "b", "c"], stack)).toEqual(["a", "b"]);
    expect(toggleFold(["a", "b"], "b", ["a", "b", "c"], stack)).toEqual(["a"]);
  });
});
