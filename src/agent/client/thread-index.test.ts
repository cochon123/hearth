import { describe, expect, it } from "vitest";
import type { AgentEvent, AgentSettings } from "@/agent/contracts";
import {
  applyIndexEvent,
  emptyThreadEntry,
  findThreadEntry,
  nextHostThreadCommand,
  threadDiscussionStarted,
  type ThreadIndexEntry,
} from "./thread-index";
import { ThreadSession } from "./thread-session";
import { AgentClient } from "./agent-client";
import { createMemoryLog } from "./thread-log";

const settings: AgentSettings = {
  model: "gpt-5.6-luna",
  effort: "medium",
};

describe("thread resume", () => {
  it("picks the Codex id recorded for that Hearth thread, not a neighbour", () => {
    let entries: ThreadIndexEntry[] = [];
    const startedA: AgentEvent = {
      type: "thread.started",
      threadId: "th_alpha",
      providerThread: { provider: "codex", id: "codex_alpha" },
      model: "gpt-5.6-luna",
      effort: "medium",
    };
    const startedB: AgentEvent = {
      type: "thread.started",
      threadId: "th_beta",
      providerThread: { provider: "codex", id: "codex_beta" },
      model: "gpt-5.6-luna",
      effort: "medium",
    };
    entries = applyIndexEvent(entries, startedA);
    entries = applyIndexEvent(entries, startedB);
    expect(findThreadEntry(entries, "th_alpha")?.providerThread?.id).toBe("codex_alpha");
    expect(findThreadEntry(entries, "th_beta")?.providerThread?.id).toBe("codex_beta");
    const resume = nextHostThreadCommand({
      threadId: "th_beta",
      entry: entries.find((entry) => entry.threadId === "th_beta"),
      alreadyBound: false,
      settings,
      developerInstructions: "Be brief.",
    });
    expect(resume).toMatchObject({
      type: "thread.resume",
      threadId: "th_beta",
      providerThread: { provider: "codex", id: "codex_beta" },
    });
    const start = nextHostThreadCommand({
      threadId: "th_new",
      entry: undefined,
      alreadyBound: false,
      settings,
      developerInstructions: "Be brief.",
    });
    expect(start).toMatchObject({ type: "thread.start", threadId: "th_new" });
  });

  it("restores the provider model saved with a conversation", () => {
    const [entry] = applyIndexEvent([], {
      type: "thread.started",
      threadId: "th_claude",
      providerThread: { provider: "codex", id: "hearth:claude:session-1" },
      model: "claude::claude-sonnet-5",
      effort: "high",
    });
    expect(nextHostThreadCommand({
      threadId: "th_claude",
      entry,
      alreadyBound: false,
      settings,
      developerInstructions: "Design safely.",
    })).toMatchObject({
      type: "thread.resume",
      settings: { model: "claude::claude-sonnet-5", effort: "high" },
    });
  });

  it("keeps two houses' copies of the same conversation id apart", () => {
    const houseA: ThreadIndexEntry = {
      threadId: "th_shared",
      providerThread: { provider: "codex", id: "codex_a" },
      title: "Initial House Conversation",
      createdAt: 1,
      updatedAt: 1,
      lastStatus: "completed",
      turnCount: 1,
      discardedTurnIds: [],
      projectId: "/tmp/hailey",
      projectName: "hailey's house",
    };
    const houseB: ThreadIndexEntry = {
      ...houseA,
      title: "Starting a House Conversation",
      projectId: "/tmp/hailey-2",
      projectName: "hailey's house 2",
      updatedAt: 2,
    };
    const titled: AgentEvent = {
      type: "thread.title",
      threadId: "th_shared",
      title: "Renamed on house 2",
    };
    const next = applyIndexEvent([houseA, houseB], titled, 3, "/tmp/hailey-2");
    expect(next).toHaveLength(2);
    expect(next.find((entry) => entry.projectId === "/tmp/hailey")?.title).toBe(
      "Initial House Conversation",
    );
    expect(next.find((entry) => entry.projectId === "/tmp/hailey-2")?.title).toBe(
      "Renamed on house 2",
    );
  });

  it("resumes the Codex id for the owning house when ids are shared", () => {
    const entries: ThreadIndexEntry[] = [
      {
        threadId: "th_shared",
        providerThread: { provider: "codex", id: "codex_a" },
        title: "Initial House Conversation",
        createdAt: 1,
        updatedAt: 1,
        lastStatus: "completed",
        turnCount: 1,
        discardedTurnIds: [],
        projectId: "/tmp/hailey",
        projectName: "hailey's house",
      },
      {
        threadId: "th_shared",
        providerThread: { provider: "codex", id: "codex_b" },
        title: "Starting a House Conversation",
        createdAt: 1,
        updatedAt: 2,
        lastStatus: "completed",
        turnCount: 1,
        discardedTurnIds: [],
        projectId: "/tmp/hailey-2",
        projectName: "hailey's house 2",
      },
    ];
    expect(findThreadEntry(entries, "th_shared", "/tmp/hailey")?.providerThread?.id).toBe("codex_a");
    expect(findThreadEntry(entries, "th_shared", "/tmp/hailey-2")?.providerThread?.id).toBe("codex_b");
  });

  it("decrements the turn count when a turn is discarded", () => {
    let entries: ThreadIndexEntry[] = [];
    entries = applyIndexEvent(entries, {
      type: "thread.started",
      threadId: "th_alpha",
      providerThread: { provider: "codex", id: "codex_alpha" },
      model: "gpt-5.6-luna",
      effort: "medium",
    });
    entries = applyIndexEvent(entries, {
      type: "turn.started",
      threadId: "th_alpha",
      turnId: "tu_1",
      providerTurn: { provider: "codex", id: "c_1" },
      atMs: 1,
    });
    entries = applyIndexEvent(entries, {
      type: "turn.completed",
      threadId: "th_alpha",
      turnId: "tu_1",
      status: "completed",
      durationMs: 10,
    });
    expect(entries[0]?.turnCount).toBe(1);
    entries = applyIndexEvent(entries, {
      type: "turn.discarded",
      threadId: "th_alpha",
      turnId: "tu_1",
      atMs: 2,
    });
    expect(entries[0]?.turnCount).toBe(0);
    expect(entries[0]?.lastStatus).toBe("idle");
  });

  it("ignores a second discard for the same turn", () => {
    let entries: ThreadIndexEntry[] = [];
    entries = applyIndexEvent(entries, {
      type: "thread.started",
      threadId: "th_alpha",
      providerThread: { provider: "codex", id: "codex_alpha" },
      model: "gpt-5.6-luna",
      effort: "medium",
    });
    entries = applyIndexEvent(entries, {
      type: "turn.started",
      threadId: "th_alpha",
      turnId: "tu_1",
      providerTurn: { provider: "codex", id: "c_1" },
      atMs: 1,
    });
    entries = applyIndexEvent(entries, {
      type: "turn.started",
      threadId: "th_alpha",
      turnId: "tu_2",
      providerTurn: { provider: "codex", id: "c_2" },
      atMs: 2,
    });
    expect(entries[0]?.turnCount).toBe(2);
    const discard: AgentEvent = {
      type: "turn.discarded",
      threadId: "th_alpha",
      turnId: "tu_1",
      atMs: 3,
    };
    entries = applyIndexEvent(entries, discard);
    entries = applyIndexEvent(entries, { ...discard, atMs: 4 });
    expect(entries[0]?.turnCount).toBe(1);
    expect(entries[0]?.discardedTurnIds).toEqual(["tu_1"]);
  });

  it("treats a new conversation as unstarted until a session or turn exists", () => {
    expect(threadDiscussionStarted(undefined)).toBe(false);
    expect(threadDiscussionStarted(emptyThreadEntry("th_new"))).toBe(false);
    const [started] = applyIndexEvent([], {
      type: "thread.started",
      threadId: "th_alpha",
      providerThread: { provider: "codex", id: "codex_alpha" },
      model: "cursor::cursor-grok-4.6",
      effort: "medium",
    });
    expect(threadDiscussionStarted(started)).toBe(true);
    const [withTurn] = applyIndexEvent([started!], {
      type: "turn.started",
      threadId: "th_alpha",
      turnId: "tu_1",
      providerTurn: { provider: "codex", id: "c_1" },
      atMs: 1,
    });
    const [discarded] = applyIndexEvent([withTurn!], {
      type: "turn.discarded",
      threadId: "th_alpha",
      turnId: "tu_1",
      atMs: 2,
    });
    expect(discarded?.turnCount).toBe(0);
    expect(threadDiscussionStarted(discarded)).toBe(true);
  });

  it("ThreadSession resumes the Codex id from the persisted log on the next send", async () => {
    const log = createMemoryLog("house-resume");
    await log.append("th_alpha", [
      {
        type: "thread.started",
        threadId: "th_alpha",
        providerThread: { provider: "codex", id: "codex_alpha" },
        model: "gpt-5.6-luna",
        effort: "low",
      },
    ]);
    const sent: string[] = [];
    const client = new AgentClient({
      socketFactory: () => ({
        readyState: 1,
        send: (data: string) => sent.push(data),
        close() {},
        onopen: null,
        onmessage: null,
        onclose: null,
        onerror: null,
      }),
      heartbeatMs: 0,
      sleep: async () => undefined,
    });
    client.connect({ url: "ws://127.0.0.1:4712/agent", token: "session-code" });
    const session = new ThreadSession({
      threadId: "th_alpha",
      client,
      log,
      getSettings: () => settings,
      getDeveloperInstructions: () => "Be brief.",
      getHouseContext: () => "house",
    });
    await session.hydrate();
    const command = session.hostThreadCommand();
    expect(command).toEqual({
      type: "thread.resume",
      threadId: "th_alpha",
      providerThread: { provider: "codex", id: "codex_alpha" },
      // the conversation's own AI, as the log says it was started (not the current default's effort)
      settings: { ...settings, effort: "low" },
      developerInstructions: "Be brief.",
    });
  });
});
