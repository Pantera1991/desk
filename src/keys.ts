import { hotkeyLabel } from "./hotkey";
import { setKeyNames, t, type MessageKey } from "./i18n";
import { PLATFORM, shortcut, type Platform } from "./platform";

// App shortcuts, named after the Polish actions (⌘P projekty, ⌘Q zamknij, ...);
// Ctrl+Shift instead of ⌘ on Windows and Linux (see platform.ts). Each one
// can be changed in Options → Skróty (layout.keys).
// Anything not bound goes to the focused terminal, so plain Esc still
// reaches Claude (it interrupts a turn there).
export type Action =
  | { type: "palette" }
  | { type: "new" }
  | { type: "close" }
  | { type: "kill" }
  | { type: "reopen" }
  | { type: "account" }
  | { type: "sub" }
  | { type: "coffee" }
  | { type: "lock" }
  | { type: "chat" }
  | { type: "sessions" }
  | { type: "background" }
  | { type: "terminal" }
  | { type: "files" }
  | { type: "editor" }
  | { type: "docker" }
  | { type: "findInFiles" }
  | { type: "upload" }
  | { type: "run" }
  | { type: "focus"; index: number }
  | { type: "project"; step: -1 | 1 }
  | { type: "fullscreen" }
  | { type: "minimize" }
  | { type: "arrange" }
  | { type: "exitFullscreen" }
  | { type: "settings" }
  | { type: "quit" }
  | { type: "preview" }
  | { type: "search" }
  | { type: "font"; step: 1 | -1 | 0 };

export interface KeyLike {
  key: string;
  /** Physical key ("KeyP", "Digit1"); used off macOS, where Shift changes `key`. */
  code?: string;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
}

export type Group = "window" | "tiles" | "terminal" | "palette" | "preview";

export interface Binding {
  id: string;
  group: Group;
  action: Action;
  /** Accelerators on macOS ("Super+KeyP"); off macOS Super becomes Control+Shift. */
  mac: string[];
  /** Off macOS when not derived from `mac` ([] = none). */
  other?: string[];
  /** `other` on Linux also with Start as ⌘ (layout.superKeys). */
  keepOther?: boolean;
}

/** Every shortcut that can be changed, in the order Options lists them. */
export const BINDINGS: Binding[] = [
  { id: "palette", group: "window", action: { type: "palette" }, mac: ["Super+KeyP"] },
  { id: "new", group: "window", action: { type: "new" }, mac: ["Super+KeyN"] },
  { id: "sub", group: "window", action: { type: "sub" }, mac: ["Super+KeyD"] },
  { id: "terminal", group: "window", action: { type: "terminal" }, mac: ["Super+KeyT"] },
  { id: "files", group: "window", action: { type: "files" }, mac: ["Super+KeyF"] },
  // The active project in the file editor set in Options (`subl dir`); none by default, set one in Options.
  { id: "editor", group: "window", action: { type: "editor" }, mac: [] },
  // Ctrl+Shift+F elsewhere is the files panel's: Alt joins it here.
  { id: "findInFiles", group: "window", action: { type: "findInFiles" }, mac: ["Super+Shift+KeyF"], other: ["Control+Alt+Shift+KeyF"] },
  // ⌘G on macOS (Ctrl+G elsewhere) is the prompt rewrite (tile.ts): ⇧ here.
  { id: "docker", group: "window", action: { type: "docker" }, mac: ["Super+Shift+KeyG"], other: ["Control+Shift+KeyG"] },
  { id: "upload", group: "window", action: { type: "upload" }, mac: ["Super+Shift+KeyU"], other: ["Control+Alt+Shift+KeyU"] },
  { id: "run", group: "window", action: { type: "run" }, mac: ["Super+KeyU"] },
  { id: "chat", group: "window", action: { type: "chat" }, mac: ["Super+KeyR"] },
  { id: "sessions", group: "window", action: { type: "sessions" }, mac: ["Super+KeyS"] },
  { id: "background", group: "window", action: { type: "background" }, mac: ["Super+KeyY"] },
  { id: "preview", group: "window", action: { type: "preview" }, mac: ["Super+KeyW"] },
  { id: "coffee", group: "window", action: { type: "coffee" }, mac: ["Super+KeyK"] },
  { id: "lock", group: "window", action: { type: "lock" }, mac: ["Super+KeyB"] },
  { id: "settings", group: "window", action: { type: "settings" }, mac: ["Super+KeyO"] },
  // None by default (⌘Q closes a tile): set one in Options, or use ⏻.
  { id: "quit", group: "window", action: { type: "quit" }, mac: [] },
  { id: "fullscreen", group: "tiles", action: { type: "fullscreen" }, mac: ["Super+KeyE", "Super+Enter"] },
  { id: "exitFullscreen", group: "tiles", action: { type: "exitFullscreen" }, mac: ["Super+Escape"], other: [] }, // Ctrl+Shift+Esc is the Task Manager
  { id: "minimize", group: "tiles", action: { type: "minimize" }, mac: ["Super+KeyJ"] },
  { id: "arrange", group: "tiles", action: { type: "arrange" }, mac: ["Super+KeyL"] },
  // The project before or after the active one (its tabs on a full screen); a text field keeps them (line start / end).
  { id: "prevProject", group: "tiles", action: { type: "project", step: -1 }, mac: ["Super+ArrowLeft"] },
  { id: "nextProject", group: "tiles", action: { type: "project", step: 1 }, mac: ["Super+ArrowRight"] },
  { id: "close", group: "tiles", action: { type: "close" }, mac: ["Super+KeyQ"] },
  { id: "kill", group: "tiles", action: { type: "kill" }, mac: ["Super+Shift+KeyQ"], other: ["Control+Shift+Backspace"] },
  // Like a browser's "reopen closed tab" (⌘Z stays undo in text fields).
  { id: "reopen", group: "tiles", action: { type: "reopen" }, mac: ["Super+Shift+KeyT"], other: ["Control+Alt+Shift+KeyT"] },
  { id: "account", group: "tiles", action: { type: "account" }, mac: ["Super+Shift+KeyA"], other: ["Control+Alt+Shift+KeyA"] },
  { id: "fontUp", group: "terminal", action: { type: "font", step: 1 }, mac: ["Super+Equal"] },
  { id: "fontDown", group: "terminal", action: { type: "font", step: -1 }, mac: ["Super+Minus"] },
  { id: "fontReset", group: "terminal", action: { type: "font", step: 0 }, mac: ["Super+Digit0"] },
  // Search in the terminal's history (term-search.ts); ⌘F is the files panel.
  // macOS's own ⌃⌘F (full screen) is gone from desk's Window menu for it.
  { id: "search", group: "terminal", action: { type: "search" }, mac: ["Super+Control+KeyF"], other: ["Control+Alt+KeyF"], keepOther: true },
];

/** Shortcuts that stay as they are, written for macOS, by group. */
export const FIXED: { group: Group; keys: string; label: MessageKey }[] = [
  { group: "tiles", keys: "⌘1-9", label: "fixed.focus" },
  { group: "terminal", keys: "⌘C / ⌘V", label: "fixed.copyPaste" },
  { group: "palette", keys: "↵", label: "fixed.open" },
  { group: "palette", keys: "⌘↵", label: "fixed.autostart" },
  { group: "palette", keys: "⌘⌫", label: "fixed.kill" },
  { group: "palette", keys: "Tab", label: "fixed.agent" },
  { group: "palette", keys: "⌃⇥", label: "fixed.view" },
  { group: "palette", keys: "← / →", label: "fixed.fold" },
  { group: "palette", keys: "⌘← / ⌘→", label: "fixed.foldAll" },
  { group: "palette", keys: "⌘⇧⌫", label: "fixed.removeMerged" },
  { group: "preview", keys: "⌘S", label: "fixed.save" },
];

export const GROUPS: Group[] = ["window", "tiles", "terminal", "palette", "preview"];

/** What a binding does, in Options. */
export function bindingLabel(id: string): string {
  return t(`key.${id}` as MessageKey);
}

export function groupLabel(group: Group): string {
  return t(`group.${group}`);
}

/** Keys desk or the system already uses, which a binding must not take. */
const RESERVED: Record<Platform, Record<string, MessageKey>> = {
  mac: {
    "Super+KeyC": "reserved.copy",
    "Super+KeyV": "reserved.paste",
    "Super+KeyX": "reserved.cut",
    "Super+KeyZ": "reserved.undo",
    "Super+Shift+KeyZ": "reserved.redo",
    "Super+KeyH": "reserved.hide",
    "Super+KeyM": "reserved.minimize",
    "Super+Tab": "reserved.switchApps",
    "Super+KeyG": "reserved.promptRewrite",
  },
  windows: { "Control+Shift+KeyC": "reserved.copy", "Control+Shift+KeyV": "reserved.paste", "Control+Shift+Escape": "reserved.taskManager" },
  linux: { "Control+Shift+KeyC": "reserved.copy", "Control+Shift+KeyV": "reserved.paste" },
};

let custom: Record<string, string> = {};

/** Shortcuts changed in Options (layout.keys), by binding id. */
export function setCustomKeys(keys: Record<string, string>): void {
  custom = { ...keys };
}

/** Linux with Start (Super) in place of Ctrl+Shift, as ⌘ on macOS (layout.superKeys). */
let superKeys = false;

export function setSuperKeys(on: boolean): void {
  superKeys = on;
}

/** Start+key as the window saw it (linux_keys.rs): WebKitGTK does not tell the page about Start. */
export interface SuperKey {
  code: string;
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
}

const KEY_OF: Record<string, string> = { Equal: "=", Minus: "-", Backquote: "`", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";" };

/** The key event desk's shortcuts read (`metaKey` is Start), sent to the window in its place. */
export function superKeyEvent(k: SuperKey): KeyboardEventInit {
  const letter = /^Key([A-Z])$/.exec(k.code)?.[1];
  const digit = /^Digit([0-9])$/.exec(k.code)?.[1];
  const key = letter ? (k.shift ? letter : letter.toLowerCase()) : (digit ?? KEY_OF[k.code] ?? k.code);
  return { key, code: k.code, metaKey: true, shiftKey: k.shift, ctrlKey: k.ctrl, altKey: k.alt, bubbles: true, cancelable: true };
}

/** Start+ combinations GNOME takes before any window sees them: monitors,
 *  lock, quick settings, notifications, desktop, rotation lock, a window to
 *  half the screen. These stay on Ctrl+Shift. */
const GNOME_TAKES = new Set(["Super+KeyP", "Super+KeyL", "Super+KeyS", "Super+KeyN", "Super+KeyD", "Super+KeyO", "Super+ArrowLeft", "Super+ArrowRight"]);

function defaults(b: Binding, platform: Platform): string[] {
  if (platform === "mac") return b.mac;
  if (platform === "linux" && superKeys && !b.keepOther && b.mac.length && !b.mac.some((a) => GNOME_TAKES.has(a))) return b.mac;
  return b.other ?? b.mac.map((a) => a.replace("Super", "Control+Shift"));
}

/** A binding's own keys, whatever Options set. */
export function defaultsOf(b: Binding, platform: Platform = PLATFORM): string[] {
  return defaults(b, platform);
}

/** What triggers a binding now: the one set in Options ("" = removed, none), else its defaults. */
export function acceleratorsOf(b: Binding, platform: Platform = PLATFORM): string[] {
  if (b.id in custom) return custom[b.id] ? [custom[b.id]] : [];
  return defaults(b, platform);
}

/** "⌘P", or "Ctrl⇧P" off macOS; both defaults joined ("⌘E / ⌘↵"). */
export function keyText(id: string, platform: Platform = PLATFORM): string {
  const b = BINDINGS.find((x) => x.id === id);
  return b ? acceleratorsOf(b, platform).map((a) => hotkeyLabel(a, platform)).join(" / ") : "";
}

/** The binding (or reserved key) a new shortcut would clash with, if any. */
export function clashWith(id: string, accelerator: string, platform: Platform = PLATFORM): string | null {
  const reserved = RESERVED[platform][accelerator];
  if (reserved) return t(reserved);
  const focus = platform === "mac" ? /^Super\+Digit[1-9]$/ : /^Control\+Shift\+Digit[1-9]$/;
  if (focus.test(accelerator)) return t("fixed.focus");
  const other = BINDINGS.find((b) => b.id !== id && acceleratorsOf(b, platform).includes(accelerator));
  return other ? bindingLabel(other.id) : null;
}

const SYMBOLS: Record<string, string> = {
  "=": "Equal",
  "+": "Equal",
  "-": "Minus",
  _: "Minus",
  "`": "Backquote",
  "[": "BracketLeft",
  "]": "BracketRight",
  "\\": "Backslash",
  ";": "Semicolon",
  "'": "Quote",
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
};

/** The pressed key as an accelerator ("Super+KeyP"). On macOS the key comes
 *  from `key`, so it follows the keyboard layout; elsewhere from `code`,
 *  because there Shift (always held) changes `key`. */
export function eventAccelerator(e: KeyLike, platform: Platform = PLATFORM): string {
  let key = e.code ?? "";
  if (platform === "mac") {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (/^[a-z]$/.test(k)) key = `Key${k.toUpperCase()}`;
    else if (/^[0-9]$/.test(k)) key = `Digit${k}`;
    else if (SYMBOLS[k]) key = SYMBOLS[k];
    else if (k.length > 1) key = k;
  }
  const mods = [e.metaKey && "Super", e.ctrlKey && "Control", e.altKey && "Alt", e.shiftKey && "Shift"].filter(Boolean);
  return [...mods, key].join("+");
}

export function actionFor(e: KeyLike, platform: Platform = PLATFORM): Action | null {
  const acc = eventAccelerator(e, platform);
  const focus = (platform === "mac" ? /^Super\+Digit([1-9])$/ : /^Control\+Shift\+Digit([1-9])$/).exec(acc);
  if (focus) return { type: "focus", index: Number(focus[1]) - 1 };
  return BINDINGS.find((b) => acceleratorsOf(b, platform).includes(acc))?.action ?? null;
}

/** Footer hints, by binding id (their labels are "hint.<id>"). */
const HINTS = ["palette", "new", "sub", "terminal", "files", "run", "chat", "sessions", "preview", "close", "kill", "focus", "fullscreen", "minimize", "coffee", "lock", "settings"];

/** Footer hints for the user's platform and shortcuts (the first key of each). */
export function hints(platform: Platform = PLATFORM): [string, string][] {
  return HINTS.flatMap((id): [string, string][] => {
    const label = t(`hint.${id}` as MessageKey);
    if (id === "focus") return [[shortcut("⌘1-9", platform), label]];
    const b = BINDINGS.find((x) => x.id === id)!;
    const first = acceleratorsOf(b, platform)[0];
    return first ? [[hotkeyLabel(first, platform), label]] : []; // removed in Options
  });
}

/**
 * Keys written for macOS inside a text (a tooltip, a hint), as the user has
 * them: shortcuts as they are bound now, and the modifier of a click
 * ("⌘-klik", "⌥-click") as ⌘ / ⌥ on macOS, Ctrl / Alt elsewhere. Every message
 * goes through this in t(); call it yourself only for a text that is not one.
 */
export function keysIn(text: string, platform: Platform = PLATFORM): string {
  // A click's modifier is the key alone (Ctrl-click), not desk's Ctrl+Shift.
  // "⌘- " (a space after) is the shortcut ⌘-, left to the rule below.
  const clicks = platform === "mac" ? text : text.replace(/([⌘⌥])-(?=\p{L})/gu, (_, key: string) => (key === "⌘" ? "Ctrl-" : "Alt-"));
  return clicks.replace(/⌘⇧Q|⌘⌫|⌘↵|⌘[^\s)]*/g, (token) => {
    const mac = token.replace("⌘⇧", "⇧⌘"); // macOS writes ⇧ first
    const b = BINDINGS.find((x) => x.mac.some((a) => hotkeyLabel(a, "mac") === mac));
    if (!b) return shortcut(token, platform);
    const first = acceleratorsOf(b, platform)[0];
    return first ? hotkeyLabel(first, platform) : "—"; // removed in Options
  });
}

// Every message names its keys this way (i18n.ts cannot import this file: it is imported here).
setKeyNames((text) => keysIn(text));
