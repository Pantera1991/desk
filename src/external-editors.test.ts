import { describe, expect, it } from "vitest";
import { editorFor, extensionsText, fromRow, parseExtensions, programName, toRow } from "./external-editors";

const typora = { name: "Typora", command: "/Applications/Typora.app", extensions: ["md", "markdown"] };
const code = { name: "VS Code", command: "code", extensions: ["ts"] };

describe("external editors", () => {
  it("reads extensions as typed: commas or spaces, dots, stars and capitals", () => {
    expect(parseExtensions("md, .Markdown  txt")).toEqual(["md", "markdown", "txt"]);
    expect(parseExtensions("*.php;.inc")).toEqual(["php", "inc"]);
    expect(parseExtensions("md md MD")).toEqual(["md"]);
    expect(parseExtensions("  ")).toEqual([]);
    expect(extensionsText(["md", "markdown"])).toBe("md, markdown");
  });

  it("picks the editor by the file's last extension, in any case", () => {
    expect(editorFor("docs/README.md", [typora, code])).toBe(typora);
    expect(editorFor("C:\\p\\NOTES.MARKDOWN", [typora, code])).toBe(typora);
    expect(editorFor("src/types.d.ts", [typora, code])).toBe(code);
    expect(editorFor("Makefile", [typora])).toBeNull();
    expect(editorFor(".md", [typora])).toBeNull(); // a dot file, not an extension
    expect(editorFor("a.mdx", [typora])).toBeNull();
    expect(editorFor("a.md", undefined)).toBeNull();
    expect(editorFor("a.md", [])).toBeNull();
  });

  it("names a program picked from disk after it", () => {
    expect(programName("/Applications/Typora.app")).toBe("Typora");
    expect(programName("/Applications/Sublime Text.app/")).toBe("Sublime Text");
    expect(programName("C:\\Program Files\\Notepad++\\notepad++.exe")).toBe("notepad++");
    expect(programName("/usr/bin/gedit")).toBe("gedit");
  });

  it("turns Options' rows into what is saved and back", () => {
    expect(toRow(typora)).toEqual({ name: "Typora", command: "/Applications/Typora.app", extensions: "md, markdown" });
    expect(fromRow({ name: " Typora ", command: " /Applications/Typora.app ", extensions: ".MD, markdown" })).toEqual(typora);
  });
});
