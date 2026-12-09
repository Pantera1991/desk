// The Options a window of its own (files, git) follows: read from the layout
// at start, then applied again whenever the main window sends them.

import type { Layout } from "./api";
import type { FilesSettings } from "./files-link";
import { detectLanguage, isLanguage, setLanguage, t, type MessageKey } from "./i18n";
import { setCustomKeys } from "./keys";
import { applyTheme, themeById } from "./themes";
import { applyUiScale, uiScale } from "./ui-scale";

export function settingsFromLayout(l: Layout): FilesSettings {
  return {
    browser: l.browser ?? "auto",
    linkClick: l.linkClick ?? "desk",
    fileEditor: l.fileEditor ?? "",
    externalEditors: l.externalEditors ?? [],
    language: l.language ?? "",
    theme: l.theme ?? "desk",
    uiScale: uiScale(l.uiScale),
    keys: l.keys ?? {},
    treeLeft: l.treeLeft ?? false,
  };
}

/** Language, keys, scale and theme; then the window's title in that language. */
export function applyWindowSettings(s: FilesSettings, title: MessageKey): void {
  setLanguage(isLanguage(s.language) ? s.language : detectLanguage());
  setCustomKeys(s.keys);
  applyUiScale(s.uiScale);
  applyTheme(themeById(s.theme));
  document.title = t(title);
  document.documentElement.lang = isLanguage(s.language) ? s.language : detectLanguage();
}
