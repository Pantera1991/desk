// Pure operations on lanes: columns of session keys, top to bottom.
// Sessions of one project stay together (one card per project), so most
// operations take `of`, which maps a key to its project.
export type Lanes = string[][];
export type ProjectOf = (key: string) => string;

/**
 * How a card lays its sessions out. Tabs and side by side need two sessions:
 * a card down to one stacks it, so the session can fold. Both also need one of
 * them unfolded (`unfolded`): tabs always show one session unfolded, and side
 * by side a folded session is a narrow upright strip, so strips alone would
 * give the card no height. With every session folded the headers stack. The
 * chosen mode stays in the layout and returns with a second session, or with
 * one unfolded.
 */
export function cardLayout<M extends string>(mode: M, sessions: number, unfolded = sessions): M | "stack" {
  if (sessions < 2) return "stack";
  return (mode === "row" || mode === "tabs") && unfolded === 0 ? "stack" : mode;
}

/**
 * The folded sessions after folding or unfolding `key`, one of its card's
 * sessions (`mates`). A card showing one session at a time (`tabbed`: set to
 * tabs, or too low for its sessions) folds as a whole, since the session shown
 * there is never folded. A card set to tabs (`tabs`) unfolds as a whole too,
 * back to its tabs.
 */
export function toggleFold(folded: string[], key: string, mates: string[], card: { tabbed: boolean; tabs: boolean }): string[] {
  const rest = (keys: string[]) => folded.filter((k) => !keys.includes(k));
  if (card.tabbed) return [...rest(mates), ...mates];
  if (!folded.includes(key)) return [...folded, key];
  return rest(card.tabs ? mates : [key]);
}

export function clone(lanes: Lanes): Lanes {
  return lanes.map((l) => [...l]);
}

export function flatten(lanes: Lanes): string[] {
  return lanes.flat();
}

export function contains(lanes: Lanes, path: string): boolean {
  return lanes.some((l) => l.includes(path));
}

export function shortestLane(lanes: Lanes): number {
  let best = 0;
  lanes.forEach((l, i) => {
    if (l.length < lanes[best].length) best = i;
  });
  return best;
}

/** Add a key after the other sessions of its project, or to the shortest lane. */
export function add(lanes: Lanes, path: string, of?: ProjectOf): Lanes {
  if (contains(lanes, path)) return lanes;
  const next = clone(lanes.length ? lanes : [[]]);
  if (of) {
    const project = of(path);
    for (const lane of next) {
      const last = lane.map(of).lastIndexOf(project);
      if (last >= 0) {
        lane.splice(last + 1, 0, path);
        return next;
      }
    }
  }
  next[shortestLane(next)].push(path);
  return next;
}

/** Runs of consecutive keys of one project in a lane. */
export function groups(lane: string[], of: ProjectOf): string[][] {
  const out: string[][] = [];
  for (const key of lane) {
    const last = out[out.length - 1];
    if (last && of(last[0]) === of(key)) last.push(key);
    else out.push([key]);
  }
  return out;
}

/** Pull every project's sessions together, where the project first appears. */
export function group(lanes: Lanes, of: ProjectOf): Lanes {
  let next: Lanes = lanes.map(() => []);
  lanes.forEach((lane, i) => {
    for (const key of lane) {
      const project = of(key);
      const home = next.findIndex((l) => l.some((k) => of(k) === project));
      if (home < 0) next[i].push(key);
      else next = add(next, key, of);
    }
  });
  return next;
}

/** Move a project's whole card to `lane`, before its `index`-th card (counted without it). */
export function moveGroup(lanes: Lanes, project: string, of: ProjectOf, lane: number, index: number): Lanes {
  if (lane < 0 || lane >= lanes.length) return lanes;
  const keys = lanes.flat().filter((k) => of(k) === project);
  if (!keys.length) return lanes;
  const next = lanes.map((l) => l.filter((k) => of(k) !== project));
  const cards = groups(next[lane], of);
  const at = Math.max(0, Math.min(index, cards.length));
  next[lane] = [...cards.slice(0, at).flat(), ...keys, ...cards.slice(at).flat()];
  return next;
}

/** Move a project's whole card into a new lane inserted at `at` (the lane it leaves may be empty). */
export function moveGroupToNewLane(lanes: Lanes, project: string, of: ProjectOf, at: number): Lanes {
  const keys = lanes.flat().filter((k) => of(k) === project);
  if (!keys.length) return lanes;
  const next = lanes.map((l) => l.filter((k) => of(k) !== project));
  next.splice(Math.max(0, Math.min(at, next.length)), 0, keys);
  return next;
}

/** Move a session among its own project's sessions, to `index` (counted without it). */
export function moveInGroup(lanes: Lanes, key: string, of: ProjectOf, index: number): Lanes {
  const lane = lanes.findIndex((l) => l.includes(key));
  if (lane < 0) return lanes;
  const project = of(key);
  const next = clone(lanes);
  const others = next[lane].filter((k) => k !== key);
  const start = others.findIndex((k) => of(k) === project);
  if (start < 0) return lanes;
  let size = 0;
  while (start + size < others.length && of(others[start + size]) === project) size++;
  others.splice(start + Math.max(0, Math.min(index, size)), 0, key);
  next[lane] = others;
  return next;
}

/**
 * Move a project's card before `before`'s card in reading order (lane by lane,
 * top to bottom; null: after the last). The cards flow through the lanes as
 * they are: each lane keeps its number of cards, so the grid keeps its columns
 * and a card at the end of a lane may pass on to the next one.
 */
export function reorderCard(lanes: Lanes, project: string, of: ProjectOf, before: string | null): Lanes {
  const perLane = lanes.map((l) => groups(l, of));
  const cards = perLane.flat();
  const from = cards.findIndex((c) => of(c[0]) === project);
  if (from < 0 || before === project) return lanes;
  const [card] = cards.splice(from, 1);
  const at = before === null ? cards.length : cards.findIndex((c) => of(c[0]) === before);
  if (at < 0) return lanes;
  cards.splice(at, 0, card);
  let i = 0;
  return perLane.map((l) => cards.slice(i, (i += l.length)).flat());
}

/** What dropping a dragged tab does: see `tabDrop`. */
export interface TabDrop {
  /** The gap the drop mark shows: 0 before the first tab, the number of tabs after the last. */
  slot: number;
  /** "session": it moves among its project's sessions; "card": its whole card moves. */
  kind: "session" | "card";
  /** The session (kind "session") or project (kind "card") it goes before; null: after the last. */
  before: string | null;
}

/**
 * Dropping `key` in a row of tabs (`keys`, a project's sessions next to each
 * other) at `at`, the pointer counted in tabs (2.5: half way across the third).
 * Among its own project's sessions it takes the nearest gap; over another
 * project the whole card moves, to the nearer end of that project's tabs.
 * null: nothing changes.
 */
export function tabDrop(keys: string[], key: string, of: ProjectOf, at: number): TabDrop | null {
  const from = keys.indexOf(key);
  if (from < 0) return null;
  const project = of(key);
  let start = from;
  while (start > 0 && of(keys[start - 1]) === project) start--;
  let end = from + 1;
  while (end < keys.length && of(keys[end]) === project) end++;
  const pos = Math.max(0, Math.min(at, keys.length));
  let slot = Math.round(pos);
  if (pos < start || pos > end) {
    const i = Math.min(Math.floor(pos), keys.length - 1);
    const other = of(keys[i]);
    let s = i;
    while (s > 0 && of(keys[s - 1]) === other) s--;
    let e = i + 1;
    while (e < keys.length && of(keys[e]) === other) e++;
    slot = pos - s < (e - s) / 2 ? s : e;
  }
  if (slot >= start && slot <= end) {
    if (slot === from || slot === from + 1) return null;
    return { slot, kind: "session", before: slot < end ? keys[slot] : null };
  }
  return { slot, kind: "card", before: slot < keys.length ? of(keys[slot]) : null };
}

/**
 * Where a newly opened session goes when desk places it: in its project's
 * card if there is one, else in an empty lane, else in a new lane while
 * fewer than `maxLanes`, else in the lane with the fewest sessions.
 * Nothing already open moves.
 */
export function place(lanes: Lanes, key: string, of: ProjectOf, maxLanes: number): Lanes {
  if (contains(lanes, key)) return lanes;
  const project = of(key);
  if (lanes.some((l) => l.some((k) => of(k) === project))) return add(lanes, key, of);
  const next = clone(lanes.length ? lanes : [[]]);
  const empty = next.findIndex((l) => !l.length);
  if (empty >= 0) next[empty].push(key);
  else if (next.length < maxLanes) next.push([key]);
  else next[shortestLane(next)].push(key);
  return next;
}

/** Lanes without the empty ones (at least one stays), each keeping its width (1 if it had none). */
export function prune(lanes: Lanes, widths: number[]): { lanes: Lanes; widths: number[] } {
  const keep = lanes.map((_, i) => i).filter((i) => lanes[i].length);
  if (!keep.length) return { lanes: [[]], widths: [1] };
  return { lanes: keep.map((i) => lanes[i]), widths: keep.map((i) => (widths[i] > 0 ? widths[i] : 1)) };
}

/**
 * Two neighbours share `total` weight and are `a`×`b` pixels: their new
 * weights after the line between them moves by `delta` pixels, neither
 * going below `min` pixels.
 */
export function split(total: number, a: number, b: number, delta: number, min: number): [number, number] {
  const sum = a + b;
  if (sum <= 0) return [total / 2, total / 2];
  const pixels = Math.max(Math.min(min, sum / 2), Math.min(sum - Math.min(min, sum / 2), a + delta));
  const first = (total * pixels) / sum;
  return [first, total - first];
}

/**
 * The CSS flex-grow for a weight. Flexbox hands out only part of the room
 * when the grow factors of a row add up to less than 1: a column left alone
 * with weight 0.75 (its neighbour closed) filled three quarters of the window,
 * a lone tile of 0.76 left the bottom of its card empty. Only the ratios
 * matter, so the weights are scaled far above that.
 */
export function grow(weight: number): string {
  return String(weight * 1000);
}

export function remove(lanes: Lanes, path: string): Lanes {
  return lanes.map((l) => l.filter((p) => p !== path));
}

/** Move `path` to `lane` at `index` (index counted without the moved tile). */
export function move(lanes: Lanes, path: string, lane: number, index: number): Lanes {
  if (lane < 0 || lane >= lanes.length) return lanes;
  const next = remove(lanes, path);
  const target = next[lane];
  target.splice(Math.max(0, Math.min(index, target.length)), 0, path);
  return next;
}

/** Change the number of lanes; tiles from dropped lanes go to the shortest remaining ones. */
export function setLaneCount(lanes: Lanes, count: number): Lanes {
  const n = Math.max(1, Math.min(8, Math.round(count)));
  let next = clone(lanes).slice(0, n);
  while (next.length < n) next.push([]);
  for (const path of lanes.slice(n).flat()) next = add(next, path);
  return next;
}

/**
 * Tiles to show at startup: every tile from the saved layout (its session is
 * reattached, or started again if tmux lost it) plus autostart projects.
 */
export function restore(saved: Lanes, autostart: string[], laneCount: number): Lanes {
  let lanes = setLaneCount(saved.length ? saved : [[]], Math.max(laneCount, 1));
  for (const path of autostart) lanes = add(lanes, path);
  return lanes;
}

// ---- automatic layout ------------------------------------------------------

export interface AutoOptions {
  /** Tile width / height that reads best: terminals want lines, so about square. */
  aspect: number;
  /** Narrowest column worth having (CSS px, ~60 terminal columns). */
  minWidth: number;
  maxColumns: number;
}

export const AUTO: AutoOptions = { aspect: 1, minWidth: 480, maxColumns: 6 };

/**
 * Split cards (their session counts, in order) into `columns` contiguous
 * groups so the busiest column holds as few sessions as possible.
 * Returns how many cards go into each column.
 */
export function distribute(sizes: number[], columns: number): number[] {
  const n = sizes.length;
  const c = Math.max(1, Math.min(columns, n));
  const prefix = [0];
  for (const s of sizes) prefix.push(prefix[prefix.length - 1] + s);
  // best[k][i]: smallest possible tallest column for the first i cards in k columns.
  const best = Array.from({ length: c + 1 }, () => Array<number>(n + 1).fill(Infinity));
  const cut = Array.from({ length: c + 1 }, () => Array<number>(n + 1).fill(0));
  best[0][0] = 0;
  for (let k = 1; k <= c; k++) {
    for (let i = k; i <= n; i++) {
      for (let j = k - 1; j < i; j++) {
        const v = Math.max(best[k - 1][j], prefix[i] - prefix[j]);
        if (v < best[k][i]) {
          best[k][i] = v;
          cut[k][i] = j;
        }
      }
    }
  }
  const counts: number[] = [];
  for (let k = c, i = n; k > 0; k--) {
    const j = cut[k][i];
    counts.unshift(i - j);
    i = j;
  }
  return counts;
}

/** How many columns suit these cards in a `width`×`height` grid. */
export function autoColumns(sizes: number[], width: number, height: number, o: AutoOptions = AUTO): number {
  let bestColumns = 1;
  let bestScore = Infinity;
  for (let c = 1; c <= Math.min(sizes.length, o.maxColumns); c++) {
    const w = width / c;
    if (c > 1 && w < o.minWidth) break;
    const counts = distribute(sizes, c);
    let at = 0;
    let tallest = 0;
    for (const k of counts) {
      tallest = Math.max(tallest, sizes.slice(at, at + k).reduce((a, b) => a + b, 0));
      at += k;
    }
    const score = Math.abs(Math.log(w / (height / Math.max(1, tallest)) / o.aspect));
    if (score < bestScore - 1e-9) {
      bestScore = score;
      bestColumns = c;
    }
  }
  return bestColumns;
}

/** Lanes laid out automatically: same card order, columns from the window size. */
export function autoLanes(lanes: Lanes, of: ProjectOf, width: number, height: number, o: AutoOptions = AUTO): Lanes {
  const cards = groups(flatten(lanes), of);
  if (!cards.length) return [[]];
  const sizes = cards.map((c) => c.length);
  const counts = distribute(sizes, autoColumns(sizes, width, height, o));
  const out: Lanes = [];
  let at = 0;
  for (const k of counts) {
    out.push(cards.slice(at, at + k).flat());
    at += k;
  }
  return out;
}
