// External editors (Options → Terminal and links, as in Notepad++): programs
// that open files outside desk, each with the extensions it opens. Rust starts
// them and checks them (external_editor.rs); these are the page's helpers.

import type { ExternalEditor } from "./api";

/** "md, .Markdown  txt" as ["md", "markdown", "txt"]: lowercase, no dots, no repeats. */
export function parseExtensions(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[\s,;]+/)) {
    const ext = part.replace(/^\*?\.+/, "").toLowerCase();
    if (ext && !out.includes(ext)) out.push(ext);
  }
  return out;
}

/** The extensions as Options shows them: "md, markdown". */
export function extensionsText(extensions: readonly string[]): string {
  return extensions.join(", ");
}

/** The editor set for `file`'s extension (any case), as Rust picks it. */
export function editorFor(file: string, editors: readonly ExternalEditor[] | undefined): ExternalEditor | null {
  const name = file.split(/[\\/]/).pop() ?? "";
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return null; // no extension, or a dot file such as .env
  const ext = name.slice(dot + 1).toLowerCase();
  return editors?.find((e) => e.extensions.some((x) => x.toLowerCase() === ext)) ?? null;
}

/** A name for a program picked from disk: "Typora" for /Applications/Typora.app, "notepad++" for …\notepad++.exe. */
export function programName(path: string): string {
  const base = path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
  return base.replace(/\.(app|exe|cmd|bat|appimage)$/i, "");
}

/** A row of Options as it will be saved: fields trimmed, extensions parsed. */
export interface EditorRow {
  name: string;
  command: string;
  /** As typed: "md, markdown". */
  extensions: string;
}

export function toRow(e: ExternalEditor): EditorRow {
  return { name: e.name, command: e.command, extensions: extensionsText(e.extensions) };
}

export function fromRow(r: EditorRow): ExternalEditor {
  return { name: r.name.trim(), command: r.command.trim(), extensions: parseExtensions(r.extensions) };
}
