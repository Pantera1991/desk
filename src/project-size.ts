// How much a project folder takes on disk, for its ⌘P row. A big build folder
// takes a minute to count, so sizes are counted one at a time in the
// background, kept for an hour and remembered between starts of the app.

/** A size younger than this is not counted again; a failed count waits as long. */
export const PROJECT_SIZE_FRESH_MS = 3_600_000;

const STORE = "desk.projectSizes";

export interface SizeItem {
  path: string;
  /** Folders inside it that are counted on their own (its worktrees). */
  skip: string[];
}

export interface ProjectSizeIo {
  size(path: string, skip: string[]): Promise<number | null>;
}

type Store = Pick<Storage, "getItem" | "setItem">;

interface Known {
  /** null: the count failed or ran out of time. */
  bytes: number | null;
  at: number;
}

export class ProjectSizes {
  private known = new Map<string, Known>();
  private queue: SizeItem[] = [];
  /** The folder being counted now; a refresh does not queue it again. */
  private current: string | null = null;
  private changed: () => void = () => {};

  constructor(
    private io: ProjectSizeIo,
    private store: Store | null = null,
    private now: () => number = () => Date.now(),
  ) {
    try {
      const saved: unknown = JSON.parse(store?.getItem(STORE) ?? "{}");
      for (const [path, k] of Object.entries(saved as Record<string, Known>)) {
        if (typeof k?.at === "number" && (k.bytes === null || typeof k.bytes === "number")) this.known.set(path, k);
      }
    } catch {
      // A broken store: count everything again.
    }
  }

  get(path: string): number | undefined {
    return this.known.get(path)?.bytes ?? undefined;
  }

  /**
   * Counts the sizes of `items` that are not fresh, in their order, one at a
   * time; a count already running goes on and the rest of the old queue is
   * replaced. Paths not in `items` are forgotten. `changed` runs after each count.
   */
  refresh(items: SizeItem[], changed: () => void): void {
    this.changed = changed;
    const keep = new Set(items.map((i) => i.path));
    for (const path of [...this.known.keys()]) if (!keep.has(path)) this.known.delete(path);
    this.save();
    this.queue = items.filter((i) => {
      const k = this.known.get(i.path);
      return i.path !== this.current && (!k || this.now() - k.at >= PROJECT_SIZE_FRESH_MS);
    });
    if (this.current === null) void this.run();
  }

  private async run(): Promise<void> {
    try {
      for (let item = this.queue.shift(); item; item = this.queue.shift()) {
        this.current = item.path;
        const bytes = await this.io.size(item.path, item.skip).catch(() => null);
        this.known.set(item.path, { bytes, at: this.now() });
        this.save();
        this.changed();
      }
    } finally {
      this.current = null;
    }
  }

  private save(): void {
    try {
      this.store?.setItem(STORE, JSON.stringify(Object.fromEntries(this.known)));
    } catch {
      // Storage full or gone: the sizes are counted again next start.
    }
  }
}
