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
  /** Opening the window is under way: a second click does nothing. */
  private opening = false;
  /** `ready` just sent the project and Options: the `state` right after it need not send them again. */
  private fresh = false;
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
    if (this.opening) return;
    this.opening = true;
    try {
      await this.listening;
      if (this.open) await api.gitWindowHide();
      else {
        await api.gitWindowOpen();
        // A window that has loaded is told now, not when (or if) it reports
        // being shown; a new one gets it all on `ready`. `state` that follows
        // finds the link open already and sends nothing.
        if (this.ready && !this.open) this.opened();
      }
    } catch (err) {
      toast(String(err), { kind: "error" });
    } finally {
      this.opening = false;
    }
  }

  projectChanged(): void {
    if (this.open) this.send({ op: "project", project: this.ctx.project() });
  }

  settingsChanged(): void {
    if (this.open) this.send({ op: "settings", settings: this.ctx.settings() });
  }

  /** Only to a window that is ready: `ready` and `state` send it everything fresh. */
  private send(cmd: GitCommand): void {
    if (this.ready) this.emit(cmd);
  }

  /** Shown by our own toggle: open, told (unless `ready` just did), the top bar follows. */
  private opened(): void {
    this.open = true;
    if (!this.fresh) this.tell();
    this.fresh = false;
    this.ctx.stateChanged();
  }

  private tell(): void {
    this.emit({ op: "settings", settings: this.ctx.settings() });
    this.emit({ op: "project", project: this.ctx.project() });
  }

  private emit(cmd: GitCommand): void {
    // The window may be gone (closed, not made yet): nobody to tell.
    void emitTo("git", TO_GIT, cmd).catch(() => undefined);
  }

  private heard(r: GitReport): void {
    switch (r.op) {
      case "ready": {
        this.ready = true;
        // The page knows no project and no Options until told.
        this.tell();
        this.fresh = true;
        return;
      }
      case "state": {
        const was = this.open;
        const fresh = this.fresh;
        this.fresh = false;
        this.open = r.open;
        // Shown again (a toggle, or this page reloaded): it may hold a stale project.
        if (r.open && !was && !fresh) this.tell();
        if (r.open !== was) this.ctx.stateChanged();
        return;
      }
      case "changed":
        return this.ctx.changed();
      case "busy?":
        return this.emit({ op: "busy", id: r.id, busy: this.ctx.busy(r.project) });
      case "pushInTerminal": {
        const project = r.project;
        void api.gitPushCommand(project, "none").then(
          (command) => this.ctx.runInTerminal(project, command),
          (err) => toast(String(err), { kind: "error" }),
        );
        return;
      }
    }
  }
}
