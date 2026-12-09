// Moving the caret of a one-line text field by hand, for a field whose ← and →
// the page has to handle itself (the palette's: there the webview types the
// arrow's own character instead of moving).

export interface Selection {
  start: number;
  end: number;
  /** The end that moves with Shift: "backward" when it is `start`. */
  direction: "forward" | "backward" | "none";
}

export interface CaretMove {
  /** -1: ←, 1: →. */
  step: -1 | 1;
  /** Shift: the selection grows or shrinks instead of the caret moving. */
  extend: boolean;
  /** ⌥ (Ctrl off macOS): to the next word's edge. */
  word: boolean;
}

const WORD = /[\p{L}\p{N}_]/u;

/** Where a caret at `at` lands one step on: the next character, or the next word's edge. */
function next(value: string, at: number, step: -1 | 1, word: boolean): number {
  const chars = Array.from(value);
  // `at` counts UTF-16 units; walk in whole characters so an emoji is one step.
  let i = Array.from(value.slice(0, at)).length;
  const here = () => chars[step < 0 ? i - 1 : i];
  const inside = () => (step < 0 ? i > 0 : i < chars.length);
  if (!word) {
    if (inside()) i += step;
  } else {
    while (inside() && !WORD.test(here()!)) i += step;
    while (inside() && WORD.test(here()!)) i += step;
  }
  return chars.slice(0, i).join("").length;
}

/** The selection after ← or →, as a text field moves it. */
export function moveCaret(value: string, sel: Selection, move: CaretMove): Selection {
  if (!move.extend) {
    // A selection collapses to the side the arrow points at; a word jump still goes on from there.
    if (sel.start !== sel.end && !move.word) {
      const at = move.step < 0 ? sel.start : sel.end;
      return { start: at, end: at, direction: "none" };
    }
    const from = move.step < 0 ? sel.start : sel.end;
    const at = next(value, from, move.step, move.word);
    return { start: at, end: at, direction: "none" };
  }
  const backward = sel.direction === "backward" && sel.start !== sel.end;
  const anchor = backward ? sel.end : sel.start;
  const focus = next(value, backward ? sel.start : sel.end, move.step, move.word);
  return { start: Math.min(anchor, focus), end: Math.max(anchor, focus), direction: focus < anchor ? "backward" : "forward" };
}
