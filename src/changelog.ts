// What Options → Version say about the latest changes: the newest entries of
// CHANGELOG.md, which is built into the app. Plain data and HTML, tested
// without a window.
import { escapeHtml } from "./notices";

/** Where every release and its notes are. */
export const RELEASES_URL = "https://github.com/knehrybecki/desk/releases";

/** One entry of the changelog: a list item under a version's header. */
export interface Change {
  version: string;
  /** As the header has it (2026-12-09); "" when it has none. */
  date: string;
  /** The entry as Markdown on one line. */
  text: string;
}

/**
 * The newest `count` entries of a changelog, newest first, as the file has
 * them: `## 0.3.0 (2026-12-09)` opens a version, `- ` an entry, and the
 * indented lines under an entry continue it.
 */
export function latestChanges(markdown: string, count: number): Change[] {
  const changes: Change[] = [];
  let version = "";
  let date = "";
  /** The entry being read; null between entries. */
  let open: Change | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    const header = /^##\s+(\S+)(?:\s+\((.*?)\))?\s*$/.exec(line);
    if (header) {
      version = header[1];
      date = header[2] ?? "";
      open = null;
      continue;
    }
    const item = /^[-*]\s+(.*)$/.exec(line);
    if (item && version) {
      if (changes.length === count) break;
      open = { version, date, text: item[1].trim() };
      changes.push(open);
      continue;
    }
    if (open && /^\s+\S/.test(line)) open.text += ` ${line.trim()}`;
    else open = null;
  }
  return changes;
}

/** The Markdown an entry uses, as HTML: `**bold**` and `` `code` ``. */
export function inlineHtml(text: string): string {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
}

/** An entry's headline and the rest: `**Headline.** rest`, or its first sentence. */
export function headline(text: string): { head: string; rest: string } {
  const bold = /^(\*\*.+?\*\*)\s*(.*)$/.exec(text);
  if (bold) return { head: bold[1], rest: bold[2] };
  const sentence = /^(.+?[.!?])\s+(.*)$/.exec(text);
  return sentence ? { head: sentence[1], rest: sentence[2] } : { head: text, rest: "" };
}

/**
 * The entries as rows of Options, each version named once above its own.
 * The first `whole` are shown whole; the rest are folded to their headline
 * and unfold on a click, or all at once with `unfolded`.
 */
export function changesHtml(changes: Change[], whole = changes.length, unfolded = false): string {
  return changes
    .map((c, i) => {
      const first = i === 0 || changes[i - 1].version !== c.version;
      const head = first
        ? `<div class="change-version">desk ${escapeHtml(c.version)}${c.date ? ` <span class="dim">· ${escapeHtml(c.date)}</span>` : ""}</div>`
        : "";
      if (i < whole) return `${head}<p class="change" data-row>${inlineHtml(c.text)}</p>`;
      const h = headline(c.text);
      return `${head}<details class="change" data-row${unfolded ? " open" : ""}><summary>${inlineHtml(h.head)}</summary>${
        h.rest ? `<p>${inlineHtml(h.rest)}</p>` : ""
      }</details>`;
    })
    .join("");
}
