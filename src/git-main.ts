// The git window's page: branches and commits of the active tile's project.
// The main window drives it through `git:do` and gets `git:said` back
// (git-link.ts), like the files window.

import { emitTo, listen } from "@tauri-apps/api/event";
import { api } from "./api";
import { busyAsker, TO_GIT, TO_MAIN_GIT, type GitCommand, type GitReport } from "./git-link";
import { GitModel } from "./git-model";
import { GitPanel } from "./git-panel";
import { gitFailure } from "./git-refs";
import { actionFor } from "./keys";
import { confirmBox } from "./ui";
import { applyWindowSettings, settingsFromLayout } from "./window-settings";
import "./styles.css";

const say = (report: GitReport): void => {
  void emitTo("main", TO_MAIN_GIT, report).catch(() => undefined);
};

async function start(root: HTMLElement): Promise<void> {
  const boot = await api.bootstrap();
  applyWindowSettings(settingsFromLayout(boot.layout), "gitWin.title");

  const busy = busyAsker(say);
  let panel: GitPanel | null = null;
  const model = new GitModel({
    api,
    changed: () => panel?.render(),
    report: say,
    busy: (project) => busy.ask(project),
    confirm: (message) => confirmBox(message),
  });
  panel = new GitPanel(model, say);
  root.append(panel.el);
  panel.render();

  const hide = () => void api.gitWindowHide().catch(() => undefined);
  window.addEventListener(
    "keydown",
    (e) => {
      if (actionFor(e)?.type !== "preview") return;
      e.preventDefault();
      e.stopPropagation();
      hide();
    },
    true,
  );
  // Esc hides the window, unless a menu or a dialog took it first.
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || document.querySelector(".overlay, .tree-menu")) return;
    e.preventDefault();
    hide();
  });
  // The window's own close button and the lock hide it from Rust: follow.
  document.addEventListener("visibilitychange", () => {
    say({ op: "state", open: document.visibilityState === "visible" });
  });

  // `ready`, then whether the window is shown: a main page that reloaded knows neither.
  const ready = (): void => {
    say({ op: "ready" });
    say({ op: "state", open: document.visibilityState === "visible" });
  };
  const shown = panel;
  await listen<GitCommand>(TO_GIT, (e) => {
    const cmd = e.payload;
    switch (cmd.op) {
      case "project":
        model.setProject(cmd.project).catch((err: unknown) => model.fail(gitFailure(err).message));
        return;
      case "settings":
        applyWindowSettings(cmd.settings, "gitWin.title");
        return shown.render();
      case "busy":
        return busy.answer(cmd.id, cmd.busy);
      case "hello":
        return ready();
    }
  });
  ready();
}

const root = document.querySelector<HTMLElement>("#app")!;
start(root).catch((err) => {
  root.textContent = `desk: ${err}`;
});
