import { describe, expect, it } from "vitest";
import type { SessionState } from "./api";
import { NameTopics, nameAsk } from "./name-suggest";

const state = (over: Partial<SessionState> = {}): SessionState => ({
  slug: "p-1",
  state: "working",
  event: "UserPromptSubmit",
  ts: 1,
  message: null,
  detail: null,
  background: 0,
  running: null,
  tasks: [],
  sessionId: "c1",
  prompt: "dodaj zegar do paska",
  transcript: "/t/c1.jsonl",
  ...over,
});
const claude = { agent: "claude" };

describe("nameAsk", () => {
  it("asks after a typed prompt in a Claude tile", () => {
    expect(nameAsk(state(), claude, true)).toEqual({ transcript: "/t/c1.jsonl", prompt: "dodaj zegar do paska", conversation: "c1" });
  });

  it("does not ask when off, for other agents, other events or without a prompt", () => {
    expect(nameAsk(state(), claude, false)).toBeNull();
    expect(nameAsk(state(), { agent: "codex" }, true)).toBeNull();
    expect(nameAsk(state({ event: "PostToolUse", prompt: null }), claude, true)).toBeNull();
    expect(nameAsk(state({ prompt: "  " }), claude, true)).toBeNull();
    expect(nameAsk(state({ transcript: null }), claude, true)).toBeNull();
    expect(nameAsk(state({ sessionId: null }), claude, true)).toBeNull();
  });

  it("asks only for the title already there when a tile opens on a running session", () => {
    expect(nameAsk(state({ event: "Stop", state: "idle", prompt: null }), claude, true, true)).toEqual({ transcript: "/t/c1.jsonl", prompt: null, conversation: "c1" });
    // Even when the last event was a prompt: it was typed before, not now.
    expect(nameAsk(state(), claude, true, true)?.prompt).toBeNull();
    expect(nameAsk(state({ event: "SessionEnd", state: "exited" }), claude, true, true)).toBeNull();
  });
});

describe("NameTopics", () => {
  const ask = nameAsk(state(), claude, true)!;
  const now = { conversation: "c1", title: null };

  it("shows a suggestion once and keeps it as the topic", () => {
    const topics = new NameTopics();
    expect(topics.take("p-1", ask, { name: " Zegar w pasku ", source: "claude" }, now)).toBe("Zegar w pasku");
    expect(topics.topic("p-1", "c1")).toBe("Zegar w pasku");
    // The same name again (waved off meanwhile or not) is no news.
    expect(topics.take("p-1", ask, { name: "Zegar w pasku", source: "llm" }, now)).toBeNull();
    expect(topics.take("p-1", ask, { name: "Eksport CSV", source: "llm" }, now)).toBe("Eksport CSV");
  });

  it("drops an empty answer, the tile's own name and an answer for another conversation", () => {
    const topics = new NameTopics();
    expect(topics.take("p-1", ask, null, now)).toBeNull();
    expect(topics.take("p-1", ask, { name: " ", source: "llm" }, now)).toBeNull();
    expect(topics.take("p-1", ask, { name: "Zegar", source: "llm" }, { conversation: "c1", title: "Zegar" })).toBeNull();
    expect(topics.take("p-1", ask, { name: "Zegar", source: "llm" }, { conversation: "c2", title: null })).toBeNull();
    expect(topics.topic("p-1", "c1")).toBeNull();
  });

  it("only the newest question of a session counts", () => {
    const topics = new NameTopics();
    const first = topics.begin("p-1");
    const second = topics.begin("p-1");
    expect([topics.current("p-1", first), topics.current("p-1", second), topics.current("p-2", 1)]).toEqual([false, true, false]);
  });

  it("forgets the topic when another conversation takes the session", () => {
    const topics = new NameTopics();
    topics.take("p-1", ask, { name: "Zegar", source: "claude" }, now);
    expect(topics.stale("p-1", "c1")).toBe(false);
    expect(topics.stale("p-1", null)).toBe(false);
    expect(topics.stale("p-1", "c2")).toBe(true);
    expect(topics.topic("p-1", "c1")).toBeNull();
    expect(topics.stale("p-1", "c3")).toBe(false);
  });
});
