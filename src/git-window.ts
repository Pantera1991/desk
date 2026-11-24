// The main window's end of the git window's link (git-link.ts). It keeps no
// DOM: the top bar button toggles the window, and what the window reports
// (`git:said`) is answered or acted on here.

import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { api } from "./api";
import type { FilesSettings } from "./files-link";
import { TO_GIT, TO_MAIN_GIT, type GitCommand, type GitReport } from "./git-link";
import { toast } from "./ui";

/** What the link needs from the main window. */
export interface GitWindowContext {
  /** Folder of the active session's project, if any. */
  project(): string | null;
  /** Options the git window follows (language, theme...). */
  settings(): FilesSettings;
  /** Is a session working in this project? */
  busy(project: string): boolean;
  /** An action changed a repository: refresh what the tiles show (the poll). */
  changed(): void;
  /** A `run` tile in this project's card with this command. */
  runInTerminal(project: string, command: string): void;
  /** The window opened or closed: the top bar follows. */
  stateChanged(): void;
}

export class GitWindowLink {
  private open = false;
  /** The git window has loaded and listens. */
  private ready = false;
  /** Opening the window is under way (or it was opened and is not reported closed). */
  private opening = false;
  /** Commands sent before it was ready, in order. */
  private queue: GitCommand[] = [];
  private listening: Promise<UnlistenFn>;

  constructor(private ctx: GitWindowContext) {
    // Before any command can open the window, so its `ready` is never missed.
    this.listening = listen<GitReport>(TO_MAIN_GIT, (e) => this.heard(e.payload));
    // A git window may be there already (this page reloaded): it answers `ready` again.
    void this.listening.then(() => this.emit({ op: "hello" }));
  }

  get isOpen(): boolean {
    return this.open;
  }

  async toggle(): Promise<void> {
    if (this.open) {
      await api.gitWindowHide().catch(() => undefined);
      return;
    }
    this.opening = true;
    await this.listening;
    try {
      await api.gitWindowOpen();
    } catch (err) {
      this.opening = false;
      toast(String(err), { kind: "error" });
      return;
    }
    this.send({ op: "project", project: this.ctx.project() });
    this.send({ op: "settings", settings: this.ctx.settings() });
  }

  projectChanged(): void {
    if (this.open || this.opening) this.send({ op: "project", project: this.ctx.project() });
  }

  settingsChanged(): void {
    if (this.open || this.opening) this.send({ op: "settings", settings: this.ctx.settings() });
  }

  private send(cmd: GitCommand): void {
    if (this.ready) this.emit(cmd);
    else this.queue.push(cmd);
  }

  private emit(cmd: GitCommand): void {
    void emitTo("git", TO_GIT, cmd).catch(() => undefined);
  }

  private heard(r: GitReport): void {
    switch (r.op) {
      case "ready": {
        this.ready = true;
        // The page knows no project and no Options until told: those first.
        this.emit({ op: "settings", settings: this.ctx.settings() });
        this.emit({ op: "project", project: this.ctx.project() });
        const queued = this.queue;
        this.queue = [];
        for (const cmd of queued) this.emit(cmd);
        return;
      }
      case "state":
        this.open = r.open;
        this.opening = r.open;
        this.ctx.stateChanged();
        return;
      case "changed":
        return this.ctx.changed();
      case "busy?":
        return this.emit({ op: "busy", id: r.id, busy: this.ctx.busy(r.project) });
      case "pushInTerminal": {
        const project = r.project;
        void api.gitPushCommand(project).then(
          (command) => this.ctx.runInTerminal(project, command),
          (err) => toast(String(err), { kind: "error" }),
        );
        return;
      }
    }
  }
}
