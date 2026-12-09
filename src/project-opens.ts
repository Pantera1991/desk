// How often each project was opened from ⌘P, for its "Frequent" view: a count
// per day, kept for 30 days and remembered between starts of the app.

/** Opens older than this many days no longer count. */
export const OPENS_DAYS = 30;

const DAY_MS = 86_400_000;
const STORE = "desk.projectOpens";

type Store = Pick<Storage, "getItem" | "setItem">;

export class ProjectOpens {
  /** path -> day number -> opens that day. */
  private days = new Map<string, Map<number, number>>();

  constructor(
    private store: Store | null = null,
    private now: () => number = () => Date.now(),
  ) {
    try {
      const saved: unknown = JSON.parse(store?.getItem(STORE) ?? "{}");
      for (const [path, byDay] of Object.entries(saved as Record<string, Record<string, unknown>>)) {
        const kept = new Map<number, number>();
        for (const [day, n] of Object.entries(byDay ?? {})) {
          if (typeof n === "number" && n > 0 && Number.isInteger(Number(day))) kept.set(Number(day), n);
        }
        if (kept.size) this.days.set(path, kept);
      }
    } catch {
      // A broken store: the counting starts again.
    }
  }

  private today(): number {
    return Math.floor(this.now() / DAY_MS);
  }

  /** One more open of `path` today. */
  record(path: string): void {
    const today = this.today();
    const byDay = this.days.get(path) ?? new Map<number, number>();
    byDay.set(today, (byDay.get(today) ?? 0) + 1);
    this.days.set(path, byDay);
    this.prune(today);
    this.save();
  }

  /** Opens of `path` in the last 30 days. */
  count(path: string): number {
    const first = this.today() - OPENS_DAYS + 1;
    let n = 0;
    for (const [day, opens] of this.days.get(path) ?? []) if (day >= first) n += opens;
    return n;
  }

  private prune(today: number): void {
    const first = today - OPENS_DAYS + 1;
    for (const [path, byDay] of this.days) {
      for (const day of [...byDay.keys()]) if (day < first) byDay.delete(day);
      if (!byDay.size) this.days.delete(path);
    }
  }

  private save(): void {
    try {
      const out = Object.fromEntries([...this.days].map(([path, byDay]) => [path, Object.fromEntries(byDay)]));
      this.store?.setItem(STORE, JSON.stringify(out));
    } catch {
      // Storage full or gone: the counts last until the app closes.
    }
  }
}
