import { shortcuts } from "./platform";
import { setLanguage, t } from "./i18n";
import { describe, expect, it } from "vitest";
import { acceleratorsOf, actionFor, BINDINGS, clashWith, hints, keysIn, keyText, setCustomKeys, setSuperKeys, superKeyEvent } from "./keys";

const k = (key: string, mods: Partial<{ metaKey: boolean; shiftKey: boolean; altKey: boolean; ctrlKey: boolean }> = {}) => ({
  key,
  metaKey: true,
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  ...mods,
});

const mac = (e: Parameters<typeof actionFor>[0]) => actionFor(e, "mac");

describe("actionFor", () => {
  it("maps the Polish-named shortcuts", () => {
    expect(mac(k("p"))).toEqual({ type: "palette" });
    expect(mac(k("n"))).toEqual({ type: "new" });
    expect(mac(k("d"))).toEqual({ type: "sub" });
    expect(mac(k("q"))).toEqual({ type: "close" });
    expect(mac(k("z"))).toBeNull(); // ⌘Z is undo again
    expect(mac(k("Q", { shiftKey: true }))).toEqual({ type: "kill" });
    expect(mac(k("T", { shiftKey: true }))).toEqual({ type: "reopen" });
    expect(actionFor({ ...k("T"), metaKey: false, ctrlKey: true, shiftKey: true, altKey: true, code: "KeyT" }, "linux")).toEqual({ type: "reopen" });
    expect(mac(k("Z", { shiftKey: true }))).toBeNull(); // redo
    expect(mac(k("3"))).toEqual({ type: "focus", index: 2 });
    expect(mac(k("e"))).toEqual({ type: "fullscreen" });
    expect(mac(k("Enter"))).toEqual({ type: "fullscreen" });
    expect(mac(k("j"))).toEqual({ type: "minimize" });
    expect(mac(k("Escape"))).toEqual({ type: "exitFullscreen" });
    expect(mac(k("k"))).toEqual({ type: "coffee" });
    expect(mac(k("b"))).toEqual({ type: "lock" });
    expect(mac(k("r"))).toEqual({ type: "chat" });
    expect(mac(k("s"))).toEqual({ type: "sessions" });
    expect(mac(k("t"))).toEqual({ type: "terminal" });
    expect(mac(k("f"))).toEqual({ type: "files" });
    expect(mac(k("g"))).toBeNull(); // ⌘G is the prompt rewrite (tile.ts)
    expect(mac(k("G", { shiftKey: true }))).toEqual({ type: "docker" });
    expect(mac(k("u"))).toEqual({ type: "run" });
    expect(mac(k("U", { shiftKey: true }))).toEqual({ type: "upload" });
    expect(mac(k("o"))).toEqual({ type: "settings" });
    expect(mac(k("w"))).toEqual({ type: "preview" });
    expect(mac(k("="))).toEqual({ type: "font", step: 1 });
    expect(mac(k("-"))).toEqual({ type: "font", step: -1 });
    expect(mac(k("0"))).toEqual({ type: "font", step: 0 });
  });

  it("⌘← / ⌘→ go to the project before or after (Ctrl⇧← / Ctrl⇧→ elsewhere)", () => {
    expect(mac(k("ArrowLeft"))).toEqual({ type: "project", step: -1 });
    expect(mac(k("ArrowRight"))).toEqual({ type: "project", step: 1 });
    expect(mac(k("ArrowLeft", { shiftKey: true }))).toBeNull(); // ⇧⌘← selects to the line start in text
    const other = { key: "ArrowRight", code: "ArrowRight", metaKey: false, ctrlKey: true, shiftKey: true, altKey: false };
    expect(actionFor(other, "linux")).toEqual({ type: "project", step: 1 });
    expect(actionFor(other, "windows")).toEqual({ type: "project", step: 1 });
    expect(keyText("prevProject", "mac")).toBe("⌘←");
    expect(keyText("nextProject", "windows")).toBe("Ctrl⇧→");
  });

  it("findInFiles is Super+Shift+F on mac and Ctrl+Alt+Shift+F elsewhere", () => {
    expect(actionFor({ key: "F", code: "KeyF", metaKey: true, ctrlKey: false, shiftKey: true, altKey: false }, "mac")).toEqual({ type: "findInFiles" });
    const other = { key: "F", code: "KeyF", metaKey: false, ctrlKey: true, shiftKey: true, altKey: true };
    expect(actionFor(other, "linux")).toEqual({ type: "findInFiles" });
    expect(actionFor(other, "windows")).toEqual({ type: "findInFiles" });
    expect(actionFor({ ...other, altKey: false }, "linux")).toEqual({ type: "files" }); // Ctrl+Shift+F stays the files panel's
  });

  it("the terminal search is ⌃⌘F on mac and Ctrl+Alt+F elsewhere", () => {
    const search = { type: "search" };
    expect(actionFor({ key: "f", code: "KeyF", metaKey: true, ctrlKey: true, shiftKey: false, altKey: false }, "mac")).toEqual(search);
    expect(mac(k("f"))).toEqual({ type: "files" }); // ⌘F stays the files panel's
    const other = { key: "f", code: "KeyF", metaKey: false, ctrlKey: true, shiftKey: false, altKey: true };
    expect(actionFor(other, "windows")).toEqual(search);
    expect(actionFor(other, "linux")).toEqual(search);
    expect(keyText("search", "mac")).toBe("⌃⌘F");
    expect(keyText("search", "windows")).toBe("Ctrl+Alt+F");
  });

  it("leaves terminal keys alone", () => {
    expect(mac(k("Escape", { metaKey: false }))).toBeNull();
    expect(mac(k("c"))).toBeNull(); // copy
    expect(mac(k("v"))).toBeNull(); // paste
    expect(mac(k("p", { ctrlKey: true }))).toBeNull();
    expect(mac(k("0", { altKey: true }))).toBeNull();
    expect(mac(k("W", { shiftKey: true }))).toBeNull();
  });

  it("uses Ctrl+Shift on Windows and Linux", () => {
    const w = (code: string, key = "", mods: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) =>
      actionFor({ key, code, metaKey: false, ctrlKey: true, shiftKey: true, altKey: false, ...mods }, "windows");
    expect(w("KeyP", "P")).toEqual({ type: "palette" });
    expect(w("Digit3", "#")).toEqual({ type: "focus", index: 2 }); // Shift turns 3 into #
    expect(w("Backspace", "Backspace")).toEqual({ type: "kill" });
    expect(w("KeyQ", "Q")).toEqual({ type: "close" });
    expect(w("KeyZ", "Z")).toBeNull();
    expect(w("KeyC", "C")).toBeNull(); // copy, handled by the terminal tile
    expect(w("Equal", "+")).toEqual({ type: "font", step: 1 });
    expect(w("Minus", "_")).toEqual({ type: "font", step: -1 });
    expect(w("Escape", "Escape")).toBeNull(); // Task Manager
    expect(w("KeyP", "p", { shiftKey: false })).toBeNull(); // Ctrl+P is the shell's
    expect(w("KeyG", "G")).toEqual({ type: "docker" });
    expect(w("KeyG", "g", { shiftKey: false })).toBeNull(); // Ctrl+G is the prompt rewrite
    expect(w("KeyU", "U")).toEqual({ type: "run" }); // run keeps Ctrl+Shift+U off macOS
    expect(w("KeyU", "U", { altKey: true })).toEqual({ type: "upload" });
    expect(actionFor({ key: "G", code: "KeyG", metaKey: false, ctrlKey: true, shiftKey: true, altKey: false }, "linux")).toEqual({ type: "docker" });
    expect(w("KeyZ", "Ż", { altKey: true })).toBeNull(); // AltGr+Shift+Z types Ż
    expect(actionFor(k("p"), "windows")).toBeNull(); // the Windows key is not ⌘
  });

  it("shows shortcuts for the platform", () => {
    expect(hints("mac")[0]).toEqual(["⌘P", "projekty"]);
    expect(hints("windows")[0]).toEqual(["Ctrl⇧P", "projekty"]);
    expect(hints("linux").find(([, l]) => l === "zabij")).toEqual(["Ctrl⇧⌫", "zabij"]);
  });
});

describe("keysIn", () => {
  it("names the modifier of a click as the platform does", () => {
    const text = "⌘-klik: panel desk, ⌥-klik: przeglądarka";
    expect(keysIn(text, "mac")).toBe(text);
    expect(keysIn(text, "windows")).toBe("Ctrl-klik: panel desk, Alt-klik: przeglądarka");
    expect(keysIn("⌥-click: browser", "linux")).toBe("Alt-click: browser");
  });

  it("still reads ⌘- before a space as the shortcut ⌘-", () => {
    expect(keysIn("⌘= większa, ⌘- mniejsza", "mac")).toBe("⌘= większa, ⌘- mniejsza");
    expect(keysIn("⌘= większa, ⌘- mniejsza", "windows")).toBe(shortcuts("⌘= większa, ⌘- mniejsza", "windows"));
  });

  it("is what every message goes through, before its params are filled in", () => {
    setLanguage("pl");
    expect(t("tile.attachFailedHint")).toBe(keysIn("⌘Q zamyka kafelek."));
    expect(t("tile.attachFailedHint")).not.toContain("⌘"); // tests run as Linux
    expect(t("top.browserTitle", { keys: "⌘W" })).toContain("(⌘W)");
  });
});

describe("custom shortcuts", () => {
  it("replace the defaults everywhere they are shown", () => {
    setCustomKeys({ palette: "Super+Shift+KeyP" });
    try {
      expect(mac(k("p"))).toBeNull();
      expect(mac(k("P", { shiftKey: true }))).toEqual({ type: "palette" });
      expect(hints("mac")[0]).toEqual(["⇧⌘P", "projekty"]);
      expect(keyText("palette", "mac")).toBe("⇧⌘P");
      expect(keysIn("Otwórz (⌘P), zwiń (⌘J)", "mac")).toBe("Otwórz (⇧⌘P), zwiń (⌘J)");
    } finally {
      setCustomKeys({});
    }
  });

  it("can be removed: no key at all, not the default", () => {
    setCustomKeys({ palette: "" });
    try {
      expect(mac(k("p"))).toBeNull();
      expect(keyText("palette", "mac")).toBe("");
      expect(keyText("palette", "linux")).toBe("");
      expect(hints("mac").map(([, label]) => label)).not.toContain("projekty");
      expect(keysIn("Otwórz (⌘P), zwiń (⌘J)", "mac")).toBe("Otwórz (—), zwiń (⌘J)");
      // A removed key no longer takes the combination: another shortcut may have it.
      expect(clashWith("new", "Super+KeyP", "mac")).toBeNull();
    } finally {
      setCustomKeys({});
    }
  });

  it("quit desk has no key until one is set (⌘Q closes a tile)", () => {
    expect(keyText("quit", "mac")).toBe("");
    expect(keyText("quit", "windows")).toBe("");
    setCustomKeys({ quit: "Super+Alt+KeyQ" });
    try {
      expect(mac(k("q", { altKey: true }))).toEqual({ type: "quit" });
      expect(mac(k("q"))).toEqual({ type: "close" });
    } finally {
      setCustomKeys({});
    }
  });

  it("refuse a key that is taken", () => {
    expect(clashWith("palette", "Super+KeyN", "mac")).toBe("nowy projekt (folder + opcjonalnie git init)");
    expect(clashWith("palette", "Super+KeyC", "mac")).toBe("kopiuj");
    expect(clashWith("docker", "Super+KeyG", "mac")).toBe(t("reserved.promptRewrite"));
    expect(t("reserved.promptRewrite")).not.toBe("reserved.promptRewrite");
    expect(clashWith("palette", "Super+Digit4", "mac")).toBe(t("fixed.focus"));
    expect(clashWith("palette", "Super+KeyP", "mac")).toBeNull(); // its own
    expect(clashWith("palette", "Super+KeyI", "mac")).toBeNull();
  });

  it("have unique ids", () => {
    expect(new Set(BINDINGS.map((b) => b.id)).size).toBe(BINDINGS.length);
  });

  it("gives no two bindings the same default accelerator", () => {
    for (const platform of ["mac", "linux", "windows"] as const) {
      const seen = new Map<string, string>();
      for (const b of BINDINGS) {
        for (const a of acceleratorsOf(b, platform)) {
          expect(seen.get(a), `${platform}: ${a} is on ${b.id} and ${seen.get(a)}`).toBeUndefined();
          seen.set(a, b.id);
        }
      }
    }
  });
});

describe("the Start (Super) key on Linux", () => {
  const win = (code: string, more: Partial<{ shiftKey: boolean; ctrlKey: boolean }> = {}) =>
    actionFor({ key: code.replace(/^Key/, "").toLowerCase(), code, metaKey: true, shiftKey: false, altKey: false, ctrlKey: false, ...more }, "linux");

  it("is off by default: Ctrl+Shift as before", () => {
    expect(keyText("files", "linux")).toBe("Ctrl⇧F");
    expect(win("KeyF")).toBeNull();
  });

  it("when on, desk's shortcuts take Start like ⌘ on a Mac", () => {
    setSuperKeys(true);
    try {
      expect(keyText("files", "linux")).toBe("Win+F");
      expect(win("KeyF")).toEqual({ type: "files" });
      expect(win("KeyW")).toEqual({ type: "preview" });
      expect(win("KeyG", { shiftKey: true })).toEqual({ type: "docker" });
      expect(win("KeyQ", { shiftKey: true })).toEqual({ type: "kill" });
      expect(keysIn("⌘F", "linux")).toBe("Win+F");
      // Ctrl+Shift no longer does what Start does now.
      expect(actionFor({ key: "F", code: "KeyF", metaKey: false, shiftKey: true, altKey: false, ctrlKey: true }, "linux")).toBeNull();
      // macOS and Windows are not touched.
      expect(keyText("files", "mac")).toBe("⌘F");
      expect(keyText("files", "windows")).toBe("Ctrl⇧F");
    } finally {
      setSuperKeys(false);
    }
  });

  it("keeps Ctrl+Shift where GNOME takes Start first (P, L, S, N, D, O)", () => {
    setSuperKeys(true);
    try {
      // ← and → with Start move windows to half the screen in GNOME.
      for (const id of ["palette", "arrange", "sessions", "new", "sub", "settings", "prevProject", "nextProject"]) expect(keyText(id, "linux")).toMatch(/^Ctrl⇧/);
      expect(win("KeyP")).toBeNull();
      expect(actionFor({ key: "P", code: "KeyP", metaKey: false, shiftKey: true, altKey: false, ctrlKey: true }, "linux")).toEqual({ type: "palette" });
    } finally {
      setSuperKeys(false);
    }
  });

  it("keeps Ctrl+Alt+F for the terminal search, as asked for Linux", () => {
    setSuperKeys(true);
    try {
      expect(keyText("search", "linux")).toBe("Ctrl+Alt+F");
      expect(actionFor({ key: "f", code: "KeyF", metaKey: false, shiftKey: false, altKey: true, ctrlKey: true }, "linux")).toEqual({ type: "search" });
    } finally {
      setSuperKeys(false);
    }
  });

  it("turns the window's Start+key into a key event desk's shortcuts read", () => {
    expect(superKeyEvent({ code: "KeyF", shift: true, ctrl: false, alt: false })).toEqual({
      key: "F",
      code: "KeyF",
      metaKey: true,
      shiftKey: true,
      ctrlKey: false,
      altKey: false,
      bubbles: true,
      cancelable: true,
    });
    expect(superKeyEvent({ code: "Digit0", shift: false, ctrl: false, alt: false }).key).toBe("0");
    expect(superKeyEvent({ code: "Enter", shift: false, ctrl: false, alt: false }).key).toBe("Enter");
    setSuperKeys(true);
    try {
      const e = superKeyEvent({ code: "KeyW", shift: false, ctrl: false, alt: false });
      expect(actionFor({ key: e.key!, code: e.code, metaKey: true, shiftKey: false, altKey: false, ctrlKey: false }, "linux")).toEqual({
        type: "preview",
      });
    } finally {
      setSuperKeys(false);
    }
  });

  it("leaves a shortcut set in Options as it is", () => {
    setSuperKeys(true);
    setCustomKeys({ files: "Control+Alt+KeyF" });
    try {
      expect(keyText("files", "linux")).toBe("Ctrl+Alt+F");
    } finally {
      setCustomKeys({});
      setSuperKeys(false);
    }
  });
});
