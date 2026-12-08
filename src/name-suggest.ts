// Name suggestions for Claude tiles. After the first prompt of a conversation,
// and after one that starts a completely different job, desk suggests a name
// (tile_name.rs picks it). The tile shows it next to its label: a click takes
// it as the tile's name, × waves it off.

import type { NameSuggestion, SessionState } from "./api";

/** What desk asks a suggestion for. */
export interface NameAsk {
  transcript: string;
  /** The prompt just typed; null when the tile only opens (the title already there). */
  prompt: string | null;
  /** The conversation it is about: an answer for another one is dropped. */
  conversation: string;
}

/** The question hook state `s` raises for its tile, or null. `opened`: the
 *  tile has just opened on a session that was already running. */
export function nameAsk(s: SessionState, tile: { agent: string }, on: boolean, opened = false): NameAsk | null {
  if (!on || tile.agent !== "claude" || !s.transcript || !s.sessionId || s.state === "exited") return null;
  if (opened) return { transcript: s.transcript, prompt: null, conversation: s.sessionId };
  if (s.event !== "UserPromptSubmit" || !s.prompt?.trim()) return null;
  return { transcript: s.transcript, prompt: s.prompt, conversation: s.sessionId };
}

/** The last name suggested per session (by slug), shown or waved off: what the
 *  conversation is about so far, so the same job is not suggested twice. */
export class NameTopics {
  private topics = new Map<string, { conversation: string; name: string }>();
  private asked = new Map<string, number>();

  /** A new question for `slug`; its answer counts while `current(slug, n)`. */
  begin(slug: string): number {
    const n = (this.asked.get(slug) ?? 0) + 1;
    this.asked.set(slug, n);
    return n;
  }

  current(slug: string, n: number): boolean {
    return this.asked.get(slug) === n;
  }

  /** The topic of `conversation` in `slug`, if a name was suggested for it. */
  topic(slug: string, conversation: string): string | null {
    const t = this.topics.get(slug);
    return t?.conversation === conversation ? t.name : null;
  }

  /** Another conversation in the session (/clear, /resume): its suggestion no longer fits. */
  stale(slug: string, conversation: string | null): boolean {
    const t = this.topics.get(slug);
    if (!t || !conversation || t.conversation === conversation) return false;
    this.topics.delete(slug);
    return true;
  }

  /** The name to show for answer `found`, or null: late (the conversation
   *  changed), the tile's own name already, or the topic it already has. */
  take(slug: string, ask: NameAsk, found: NameSuggestion | null, now: { conversation: string | null; title: string | null }): string | null {
    const name = found?.name.trim();
    if (!name || now.conversation !== ask.conversation || name === now.title) return null;
    if (this.topic(slug, ask.conversation) === name) return null;
    this.topics.set(slug, { conversation: ask.conversation, name });
    return name;
  }

  forget(slug: string): void {
    this.topics.delete(slug);
    this.asked.delete(slug);
  }
}
