// How much a project folder takes on disk, for its ⌘P row. A big build folder
// takes a minute to count, so sizes are counted one at a time in the
// background, kept for an hour and remembered between starts of the app.
// Each size says which worktrees inside the folder it left out, so the row
// adds only those and a new worktree inside sends the folder to be counted again.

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
  /** null: no count has worked yet. */
  bytes: number | null;
  at: number;
  /** The folders the count of `bytes` left out; missing in sizes from before it was kept. */
  skip?: string[];
  /** The last count failed: `bytes` is the one before it, tried again after an hour. */
  failed?: boolean;
}

const sameSkip = (a: string[] | undefined, b: string[]) => !!a && a.length === b.length && b.every((p) => a.includes(p));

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
        const skip = Array.isArray(k?.skip) && k.skip.every((p) => typeof p === "string") ? k.skip : undefined;
        if (typeof k?.at === "number" && (k.bytes === null || typeof k.bytes === "number")) this.known.set(path, { bytes: k.bytes, at: k.at, skip, failed: k.failed === true });
      }
    } catch {
      // A broken store: count everything again.
    }
  }

  get(path: string): number | undefined {
    return this.known.get(path)?.bytes ?? undefined;
  }

  /** The worktrees inside the folder that its size leaves out. */
  skipped(path: string): string[] {
    return this.known.get(path)?.skip ?? [];
  }

  /**
   * Counts the sizes of `items` that are not fresh, in their order, one at a
   * time; a count already running goes on and the rest of the old queue is
   * replaced. Paths not in `items` are forgotten, unless there are no items
   * at all (the projects could not be listed). A size whose left-out folders
   * differ from `skip` is counted again at once, unless its count just failed.
   * `changed` runs after each count.
   */
  refresh(items: SizeItem[], changed: () => void): void {
    this.changed = changed;
    if (items.length) {
      const keep = new Set(items.map((i) => i.path));
      for (const path of [...this.known.keys()]) if (!keep.has(path)) this.known.delete(path);
      this.save();
    }
    this.queue = items.filter((i) => {
      const k = this.known.get(i.path);
      if (i.path === this.current) return false;
      return !k || this.now() - k.at >= PROJECT_SIZE_FRESH_MS || (!k.failed && !sameSkip(k.skip, i.skip));
    });
    if (this.current === null) void this.run();
  }

  private async run(): Promise<void> {
    try {
      for (let item = this.queue.shift(); item; item = this.queue.shift()) {
        this.current = item.path;
        const bytes = await this.io.size(item.path, item.skip).catch(() => null);
        const old = this.known.get(item.path);
        this.known.set(
          item.path,
          bytes === null ? { bytes: old?.bytes ?? null, at: this.now(), skip: old?.skip, failed: true } : { bytes, at: this.now(), skip: item.skip },
        );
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
