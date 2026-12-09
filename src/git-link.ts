// The git window and the main window talk through two events, like the files
// window (files-link.ts). Both pages import this file.

import type { PushTags } from "./api";
import type { FilesSettings } from "./files-link";

/** main -> git. */
export type GitCommand =
  | { op: "project"; project: string | null }
  | { op: "settings"; settings: FilesSettings }
  /** The answer to `busy?` with the same `id`. */
  | { op: "busy"; id: number; busy: boolean }
  /** A main page that came after the window (reloaded): answer `ready` again. */
  | { op: "hello" };

/** git -> main. */
export type GitReport =
  | { op: "ready" }
  | { op: "state"; open: boolean }
  /** An action changed the repository. */
  | { op: "changed"; project: string }
  /** Is a session working in `project`? Answered by `busy` with the same `id`. */
  | { op: "busy?"; id: number; project: string }
  /** Push needs a terminal: the main window types the command into the project's session. */
  | { op: "pushInTerminal"; project: string; tags: PushTags };

export const TO_GIT = "git:do";
export const TO_MAIN_GIT = "git:said";

/** How long the main window gets to answer `busy?`. */
export const BUSY_WAIT_MS = 2000;

/** The `busy?` / `busy` round trip: no answer in time counts as not busy. */
export function busyAsker(send: (r: GitReport) => void): {
  ask(project: string): Promise<boolean>;
  answer(id: number, busy: boolean): void;
} {
  let last = 0;
  const waiting = new Map<number, (busy: boolean) => void>();
  return {
    ask(project) {
      const id = ++last;
      return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          waiting.delete(id);
          resolve(false);
        }, BUSY_WAIT_MS);
        waiting.set(id, (busy) => {
          clearTimeout(timer);
          waiting.delete(id);
          resolve(busy);
        });
        send({ op: "busy?", id, project });
      });
    },
    answer(id, busy) {
      waiting.get(id)?.(busy);
    },
  };
}
