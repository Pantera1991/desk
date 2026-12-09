import { describe, expect, it } from "vitest";
import { moveCaret, type Selection } from "./caret";

const at = (n: number): Selection => ({ start: n, end: n, direction: "none" });
const plain = { extend: false, word: false };

describe("moveCaret", () => {
  it("moves one character and stops at the ends", () => {
    expect(moveCaret("desk", at(4), { step: -1, ...plain })).toEqual(at(3));
    expect(moveCaret("desk", at(0), { step: -1, ...plain })).toEqual(at(0));
    expect(moveCaret("desk", at(3), { step: 1, ...plain })).toEqual(at(4));
    expect(moveCaret("desk", at(4), { step: 1, ...plain })).toEqual(at(4));
  });

  it("takes an emoji in one step", () => {
    expect(moveCaret("a🙂b", at(3), { step: -1, ...plain })).toEqual(at(1));
    expect(moveCaret("a🙂b", at(1), { step: 1, ...plain })).toEqual(at(3));
  });

  it("a selection collapses to the side the arrow points at", () => {
    const sel: Selection = { start: 1, end: 3, direction: "forward" };
    expect(moveCaret("desk", sel, { step: -1, ...plain })).toEqual(at(1));
    expect(moveCaret("desk", sel, { step: 1, ...plain })).toEqual(at(3));
  });

  it("with Shift the moving end goes on and can cross the fixed one", () => {
    let sel = moveCaret("desk", at(2), { step: -1, extend: true, word: false });
    expect(sel).toEqual({ start: 1, end: 2, direction: "backward" });
    sel = moveCaret("desk", sel, { step: 1, extend: true, word: false });
    expect(sel.start).toBe(sel.end);
    sel = moveCaret("desk", sel, { step: 1, extend: true, word: false });
    expect(sel).toEqual({ start: 2, end: 3, direction: "forward" });
  });

  it("by words: to the word's edge, over what stands between words", () => {
    const text = "mm-sso avatar";
    expect(moveCaret(text, at(13), { step: -1, extend: false, word: true })).toEqual(at(7));
    expect(moveCaret(text, at(7), { step: -1, extend: false, word: true })).toEqual(at(3));
    expect(moveCaret(text, at(0), { step: 1, extend: false, word: true })).toEqual(at(2));
    expect(moveCaret(text, at(2), { step: 1, extend: false, word: true })).toEqual(at(6));
    expect(moveCaret(text, at(13), { step: 1, extend: false, word: true })).toEqual(at(13));
  });
});
