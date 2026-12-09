import { describe, expect, it } from "vitest";
import changelog from "../CHANGELOG.md?raw";
import { changesHtml, headline, inlineHtml, latestChanges } from "./changelog";

const LOG = `# Zmiany

## 0.3.0 (2026-12-09)

- **Widoki w ⌘P.** Po lewej stronie palety stoi szyna
  widoków z licznikami.
- **Sprzątanie worktree naraz.** \`⌘⇧⌫\` usuwa wszystkie scalone.

## 0.2.20 (2026-12-08)

- **Okno gita.** Ikona gałęzi otwiera osobne okno.

Luźny akapit, który nie jest wpisem.

- Wpis bez pogrubienia.

## 0.2.19

- Stan „w tle”.
`;

describe("latest changes", () => {
  it("are the newest entries, newest first, each with its version and date", () => {
    expect(latestChanges(LOG, 3)).toEqual([
      { version: "0.3.0", date: "2026-12-09", text: "**Widoki w ⌘P.** Po lewej stronie palety stoi szyna widoków z licznikami." },
      { version: "0.3.0", date: "2026-12-09", text: "**Sprzątanie worktree naraz.** `⌘⇧⌫` usuwa wszystkie scalone." },
      { version: "0.2.20", date: "2026-12-08", text: "**Okno gita.** Ikona gałęzi otwiera osobne okno." },
    ]);
  });

  it("leave out what is not an entry, and take a header without a date", () => {
    const all = latestChanges(LOG, 50);
    expect(all.map((c) => c.text)).toEqual([
      "**Widoki w ⌘P.** Po lewej stronie palety stoi szyna widoków z licznikami.",
      "**Sprzątanie worktree naraz.** `⌘⇧⌫` usuwa wszystkie scalone.",
      "**Okno gita.** Ikona gałęzi otwiera osobne okno.",
      "Wpis bez pogrubienia.",
      "Stan „w tle”.",
    ]);
    expect(all[4]).toEqual({ version: "0.2.19", date: "", text: "Stan „w tle”." });
  });

  it("are none for an empty file or a count of 0", () => {
    expect(latestChanges("", 5)).toEqual([]);
    expect(latestChanges(LOG, 0)).toEqual([]);
  });

  it("read ten whole entries from the real CHANGELOG.md", () => {
    const ten = latestChanges(changelog, 10);
    expect(ten).toHaveLength(10);
    for (const c of ten) {
      expect(c.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(c.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(c.text).not.toBe("");
      expect(c.text).not.toContain("\n");
    }
  });
});

describe("changes in Options", () => {
  it("show bold and code, and nothing else as HTML", () => {
    expect(inlineHtml("**Okno.** Klawisz `⌘P` i <b>")).toBe("<strong>Okno.</strong> Klawisz <code>⌘P</code> i &#60;b&#62;");
  });

  it("name each version once, above its entries, every entry a row of the search", () => {
    const html = changesHtml(latestChanges(LOG, 3));
    expect(html.match(/class="change-version"/g)).toHaveLength(2);
    expect(html.match(/<p class="change" data-row>/g)).toHaveLength(3);
    expect(html.indexOf("desk 0.3.0")).toBeLessThan(html.indexOf("Widoki"));
    expect(html.indexOf("Sprzątanie")).toBeLessThan(html.indexOf("desk 0.2.20"));
    expect(html).toContain('desk 0.3.0 <span class="dim">· 2026-12-09</span>');
  });

  it("show a version without a date alone", () => {
    expect(changesHtml([{ version: "0.2.19", date: "", text: "Stan." }])).toBe(
      '<div class="change-version">desk 0.2.19</div><p class="change" data-row>Stan.</p>',
    );
  });

  it("fold the entries after the first ones to their headline", () => {
    const html = changesHtml(latestChanges(LOG, 4), 2);
    expect(html.match(/<p class="change" data-row>/g)).toHaveLength(2);
    expect(html).toContain(
      '<details class="change" data-row><summary><strong>Okno gita.</strong></summary><p>Ikona gałęzi otwiera osobne okno.</p></details>',
    );
    expect(html).toContain('<details class="change" data-row><summary>Wpis bez pogrubienia.</summary></details>');
  });

  it("unfold them all at once", () => {
    const html = changesHtml(latestChanges(LOG, 4), 2, true);
    expect(html.match(/<details class="change" data-row open>/g)).toHaveLength(2);
  });

  it("take the bold start of an entry as its headline, else its first sentence", () => {
    expect(headline("**Okno gita.** Ikona gałęzi.")).toEqual({ head: "**Okno gita.**", rest: "Ikona gałęzi." });
    expect(headline("Esc zamyka Opcje. Także w terminalu.")).toEqual({ head: "Esc zamyka Opcje.", rest: "Także w terminalu." });
    expect(headline("Jedno zdanie")).toEqual({ head: "Jedno zdanie", rest: "" });
  });
});
