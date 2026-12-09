// Lane layout for the git window's commit graph. Pure: turns commits (newest
// first, topological order) into per-row drawing instructions. Lanes are
// columns; a lane waits for the hash of the commit it will reach next.

export const LANE_COLORS = 8;

/** A line segment between two lanes; `color` indexes `LANE_COLORS`. */
export interface Edge {
  from: number;
  to: number;
  color: number;
}

/** `up` runs from the row top to the dot, `down` from the dot to the row bottom. */
export interface GraphRow {
  lane: number;
  color: number;
  merge: boolean;
  up: Edge[];
  down: Edge[];
}

/** `lanes[i]` is the hash lane i waits for; `colors[i]` is that lane's color. */
export interface GraphState {
  lanes: (string | null)[];
  colors: number[];
  next: number;
}

/**
 * Lay out `commits` row by row. Pass the `state` of the previous page to
 * continue it; a commit whose parent is on a later page just keeps its lane
 * waiting for that hash. `state` is not modified, a new one is returned.
 * Up edges take the color of the lane they come from, down edges that of the
 * lane they end in.
 */
export function layoutGraph(
  commits: { hash: string; parents: string[] }[],
  state?: GraphState,
): { rows: GraphRow[]; state: GraphState } {
  const lanes = state ? [...state.lanes] : [];
  const colors = state ? [...state.colors] : [];
  let next = state ? state.next : 0;
  const rows: GraphRow[] = [];

  for (const { hash, parents } of commits) {
    const waiting: number[] = [];
    lanes.forEach((h, i) => {
      if (h === hash) waiting.push(i);
    });

    let lane = waiting[0] ?? lanes.indexOf(null);
    if (lane < 0) lane = lanes.length;
    if (waiting.length === 0) {
      lanes[lane] = null;
      colors[lane] = next++ % LANE_COLORS;
    }
    const color = colors[lane];

    const up: Edge[] = [];
    lanes.forEach((h, i) => {
      if (h === null) return;
      up.push({ from: i, to: waiting.includes(i) ? lane : i, color: colors[i] });
    });
    for (const w of waiting.slice(1)) lanes[w] = null;

    lanes[lane] = parents[0] ?? null;
    const down: Edge[] = [];
    if (parents.length > 0) down.push({ from: lane, to: lane, color });

    const fresh = new Set<number>();
    for (const p of parents.slice(1)) {
      let j = lanes.indexOf(p);
      if (j < 0) {
        j = lanes.findIndex((h, i) => h === null && i !== lane);
        if (j < 0) j = lanes.length;
        lanes[j] = p;
        colors[j] = next++ % LANE_COLORS;
        fresh.add(j);
      }
      down.push({ from: lane, to: j, color: colors[j] });
    }

    lanes.forEach((h, i) => {
      if (h !== null && i !== lane && !fresh.has(i)) down.push({ from: i, to: i, color: colors[i] });
    });

    while (lanes.length > 0 && lanes[lanes.length - 1] === null) lanes.pop();
    colors.length = lanes.length;
    rows.push({ lane, color, merge: parents.length > 1, up, down });
  }

  return { rows, state: { lanes, colors, next } };
}
