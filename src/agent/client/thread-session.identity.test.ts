import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent } from "@/agent/contracts";
import { AgentClient } from "./agent-client";
import { createMemoryLog } from "./thread-log";
import { mergeEvents, ThreadSession, discardTurnSuffix, createMergeIndex } from "./thread-session";
import { streamingAssistantEvents } from "@/editor/chat/timeline/fixtures";

const settings = {
  model: "gpt-5.6-luna",
  effort: "medium" as const,
};

function mockClient(): AgentClient {
  return new AgentClient({
    socketFactory: () => ({
      readyState: 1,
      send() {},
      close() {},
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
    }),
    heartbeatMs: 0,
    sleep: async () => undefined,
  });
}

function sessionFor(threadId: string): ThreadSession {
  return new ThreadSession({
    threadId,
    client: mockClient(),
    log: createMemoryLog("house-identity"),
    getSettings: () => settings,
    getDeveloperInstructions: () => "Be brief.",
    getHouseContext: () => "house",
  });
}

describe("ThreadSession event identity", () => {
  it("targets a restored running turn and waits for the host to confirm Stop", async () => {
    const client = mockClient();
    const sent = vi.spyOn(client, "sendWhenReady").mockResolvedValue(true);
    const log = createMemoryLog("restored-stop");
    const started: AgentEvent = {
      type: "turn.started", threadId: "th_restored", turnId: "tu_restored", providerTurn: { provider: "codex", id: "cx_restored" }, atMs: 1,
    };
    await log.append("th_restored", [started]);
    vi.spyOn(client, "snapshot").mockReturnValue({
      status: "ready", generation: 1, lastSeq: 0, gapCount: 0,
      hostActiveTurn: { threadId: "th_restored", turnId: "tu_restored" }, hostSnapshotAtMs: Date.now(),
    });
    const session = new ThreadSession({
      threadId: "th_restored", client, log,
      getSettings: () => settings, getDeveloperInstructions: () => "", getHouseContext: () => "",
    });
    await session.hydrate();
    await session.stop();
    expect(sent).toHaveBeenCalledWith({ type: "turn.interrupt", threadId: "th_restored", turnId: "tu_restored" });
    expect(session.state().view.running).toBe(true);
    expect(session.state().stopping).toBe(true);
    session.pushEvent({ type: "turn.completed", threadId: "th_restored", turnId: "tu_restored", status: "interrupted", durationMs: 0 });
    expect(session.state().view.running).toBe(false);
    expect(session.state().stopping).toBe(false);
  });

  describe("a follow-up goes with the conversation's own AI", () => {
    function follow(selected: { model: string; effort: string }, started: { provider: "claude" | "cursor" | "codex"; id: string; model: string; effort: string }) {
      const client = mockClient();
      const sent = vi.spyOn(client, "sendWhenReady").mockResolvedValue(true);
      const session = new ThreadSession({
        threadId: "th_follow", client, log: createMemoryLog(`follow-${started.provider}-${selected.model}`),
        getSettings: () => selected, getDeveloperInstructions: () => "", getHouseContext: () => "house",
      });
      session.pushEvent({ type: "thread.started", threadId: "th_follow", providerThread: { provider: started.provider, id: started.id }, model: started.model, effort: started.effort });
      const turn = async () => {
        await session.send([{ type: "text", text: "Make the kitchen bigger" }]);
        return sent.mock.calls.map((call) => call[0]).filter((command) => command.type === "turn.start" || command.type === "thread.resume");
      };
      return { turn };
    }

    it("sends the conversation's provider, model and effort, not the default's, when the default is another provider's", async () => {
      // started with Claude; the person has since picked Cursor's model as the default for new conversations
      const commands = await follow({ model: "cursor-grok-4.6", effort: "high" }, { provider: "claude", id: "claude-1", model: "claude::claude-opus-5-5", effort: "medium" }).turn();
      expect(commands.map((command) => command.type)).toEqual(["thread.resume", "turn.start"]);
      for (const command of commands) expect(command).toMatchObject({ settings: { model: "claude::claude-opus-5-5", effort: "medium" } });
    });

    it("does the same for a conversation of ChatGPT whose default became Claude's", async () => {
      const commands = await follow({ model: "claude::claude-fable-5-1", effort: "high" }, { provider: "codex", id: "codex-1", model: "gpt-5.6-luna", effort: "low" }).turn();
      expect(commands.at(-1)).toMatchObject({ type: "turn.start", settings: { model: "gpt-5.6-luna", effort: "low" } });
    });

    it("lets the person's pick stand where it is a pick within the conversation's own provider", async () => {
      const commands = await follow({ model: "claude::claude-fable-5-1", effort: "high" }, { provider: "claude", id: "claude-1", model: "claude::claude-opus-5-5", effort: "medium" }).turn();
      expect(commands.at(-1)).toMatchObject({ type: "turn.start", settings: { model: "claude::claude-fable-5-1", effort: "high" } });
    });
  });

  it("sends a steering message the AI never got as the next message once the pass ends", async () => {
    const client = mockClient();
    const sent = vi.spyOn(client, "sendWhenReady").mockResolvedValue(true);
    const session = new ThreadSession({
      threadId: "th_steer", client, log: createMemoryLog("steer-missed"),
      getSettings: () => settings, getDeveloperInstructions: () => "", getHouseContext: () => "house",
    });
    session.pushEvent({ type: "turn.started", threadId: "th_steer", turnId: "tu_running", providerTurn: { provider: "codex", id: "cx" }, atMs: 1 });
    const porch = [{ type: "text" as const, text: "Add a porch" }];
    await session.steer(porch);
    const steer = sent.mock.calls.at(-1)?.[0];
    expect(steer).toMatchObject({ type: "turn.steer", threadId: "th_steer", turnId: "tu_running", input: porch });
    const steerId = steer?.type === "turn.steer" ? steer.steerId : undefined;
    expect(steerId).toBeTruthy();

    session.pushEvent({ type: "error", threadId: "th_steer", turnId: "tu_running", message: "later", code: "steerMissed", willRetry: true, steerId });
    expect(sent.mock.calls.some(([command]) => command.type === "turn.start")).toBe(false);
    expect(session.state().view.running).toBe(true);

    session.pushEvent({ type: "turn.completed", threadId: "th_steer", turnId: "tu_running", status: "completed", durationMs: 1 });
    await vi.waitFor(() => {
      expect(sent.mock.calls.some(([command]) => command.type === "turn.start" && JSON.stringify(command.input) === JSON.stringify(porch))).toBe(true);
    });
  });

  it("does not send a held steering message after Stop", async () => {
    const client = mockClient();
    const sent = vi.spyOn(client, "sendWhenReady").mockResolvedValue(true);
    const session = new ThreadSession({
      threadId: "th_stop", client, log: createMemoryLog("steer-stop"),
      getSettings: () => settings, getDeveloperInstructions: () => "", getHouseContext: () => "house",
    });
    session.pushEvent({ type: "turn.started", threadId: "th_stop", turnId: "tu_running", providerTurn: { provider: "codex", id: "cx" }, atMs: 1 });
    await session.steer([{ type: "text", text: "Add a porch" }]);
    const steer = sent.mock.calls.at(-1)?.[0];
    const steerId = steer?.type === "turn.steer" ? steer.steerId : undefined;
    session.pushEvent({ type: "error", threadId: "th_stop", turnId: "tu_running", message: "later", code: "steerMissed", willRetry: true, steerId });
    session.pushEvent({ type: "turn.completed", threadId: "th_stop", turnId: "tu_running", status: "interrupted", durationMs: 1 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent.mock.calls.some(([command]) => command.type === "turn.start")).toBe(false);
  });

  it("sends a steering message turned away after its pass already ended", async () => {
    const client = mockClient();
    const sent = vi.spyOn(client, "sendWhenReady").mockResolvedValue(true);
    const session = new ThreadSession({
      threadId: "th_late", client, log: createMemoryLog("steer-late"),
      getSettings: () => settings, getDeveloperInstructions: () => "", getHouseContext: () => "house",
    });
    session.pushEvent({ type: "turn.started", threadId: "th_late", turnId: "tu_running", providerTurn: { provider: "codex", id: "cx" }, atMs: 1 });
    await session.steer([{ type: "text", text: "Add a porch" }]);
    const steer = sent.mock.calls.at(-1)?.[0];
    const steerId = steer?.type === "turn.steer" ? steer.steerId : undefined;
    session.pushEvent({ type: "turn.completed", threadId: "th_late", turnId: "tu_running", status: "completed", durationMs: 1 });
    session.pushEvent({ type: "error", threadId: "th_late", turnId: "tu_running", message: "later", code: "steerMissed", willRetry: true, steerId });
    await vi.waitFor(() => {
      expect(sent.mock.calls.some(([command]) => command.type === "turn.start")).toBe(true);
    });
  });

  it("does not send a held steering message when Stop loses the race to the pass ending", async () => {
    const client = mockClient();
    const sent = vi.spyOn(client, "sendWhenReady").mockResolvedValue(true);
    const session = new ThreadSession({
      threadId: "th_race", client, log: createMemoryLog("steer-race"),
      getSettings: () => settings, getDeveloperInstructions: () => "", getHouseContext: () => "house",
    });
    session.pushEvent({ type: "turn.started", threadId: "th_race", turnId: "tu_running", providerTurn: { provider: "codex", id: "cx" }, atMs: 1 });
    await session.steer([{ type: "text", text: "Add a porch" }]);
    const steer = sent.mock.calls.at(-1)?.[0];
    const steerId = steer?.type === "turn.steer" ? steer.steerId : undefined;
    session.pushEvent({ type: "error", threadId: "th_race", turnId: "tu_running", message: "later", code: "steerMissed", willRetry: true, steerId });
    await session.stop();
    session.pushEvent({ type: "turn.completed", threadId: "th_race", turnId: "tu_running", status: "completed", durationMs: 1 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent.mock.calls.some(([command]) => command.type === "turn.start")).toBe(false);
  });

  it("settles a restored turn when the connected host confirms it is no longer running", async () => {
    const client = mockClient();
    const log = createMemoryLog("orphaned-turn");
    await log.append("th_orphan", [{
      type: "turn.started", threadId: "th_orphan", turnId: "tu_orphan", providerTurn: { provider: "codex", id: "cx_orphan" }, atMs: 1,
    }]);
    vi.spyOn(client, "snapshot").mockReturnValue({
      status: "ready", generation: 1, lastSeq: 0, gapCount: 0,
      hostActiveTurn: null, hostSnapshotAtMs: Date.now(),
    });
    const session = new ThreadSession({
      threadId: "th_orphan", client, log,
      getSettings: () => settings, getDeveloperInstructions: () => "", getHouseContext: () => "",
    });
    await session.hydrate();
    expect(session.state().view.running).toBe(false);
    expect(session.state().view.turns.at(-1)?.status).toBe("failed");
    await client.flush();
    expect((await log.readAll("th_orphan")).at(-1)?.event.type).toBe("turn.completed");
  });

  it("registers the user's original input before sending and retries", async () => {
    const client = mockClient();
    vi.spyOn(client, "sendWhenReady").mockResolvedValue(true);
    const inputs: { turnId: string; input: unknown[] }[] = [];
    const session = new ThreadSession({
      threadId: "th_audit_input",
      client,
      log: createMemoryLog("audit-input"),
      getSettings: () => settings,
      getDeveloperInstructions: () => "Be brief.",
      getHouseContext: () => "house",
      onTurnInput: (turnId, input) => inputs.push({ turnId, input }),
    });
    const parts = [{ type: "text" as const, text: "Design a whole house from this image" }];
    await session.send(parts, "tu_audit_input");
    expect(inputs).toEqual([{ turnId: "tu_audit_input", input: parts }]);
    await session.retry("tu_audit_input");
    expect(inputs).toHaveLength(2);
    expect(inputs[1]?.input).toEqual(parts);
    await client.flush();
  });

  it("clears audit bookkeeping when the command cannot be sent", async () => {
    const client = mockClient();
    vi.spyOn(client, "sendWhenReady").mockResolvedValue(false);
    const started: string[] = [];
    const cancelled: string[] = [];
    const session = new ThreadSession({
      threadId: "th_unsent_audit",
      client,
      log: createMemoryLog("unsent-audit"),
      getSettings: () => settings,
      getDeveloperInstructions: () => "Be brief.",
      getHouseContext: () => "house",
      onTurnInput: (turnId) => started.push(turnId),
      onTurnInputCancelled: (turnId) => cancelled.push(turnId),
      responseTimeoutMs: 60_000,
    });

    await session.send([{ type: "text", text: "Design a whole house" }], "tu_unsent_audit");

    expect(started).toEqual(["tu_unsent_audit"]);
    expect(cancelled).toEqual(["tu_unsent_audit"]);
    expect(session.state().view.running).toBe(false);
  });

  it("retries starting the host thread after its first start command is rejected", async () => {
    const client = mockClient();
    const sent: { type: string }[] = [];
    vi.spyOn(client, "sendWhenReady").mockImplementation(async (command) => {
      sent.push(command as { type: string });
      return sent.length > 1;
    });
    const session = new ThreadSession({
      threadId: "th_retry_host_start",
      client,
      log: createMemoryLog("retry-host-start"),
      getSettings: () => settings,
      getDeveloperInstructions: () => "Be brief.",
      getHouseContext: () => "house",
    });

    await session.send([{ type: "text", text: "Add a porch" }], "tu_first_send");
    await session.send([{ type: "text", text: "Continue the porch" }], "tu_second_send");

    expect(sent.map((command) => command.type)).toEqual(["thread.start", "thread.start", "turn.start"]);
  });

  it("persists and displays a completion note injected after the terminal event", async () => {
    const client = mockClient();
    const log = createMemoryLog("late-completion-note");
    const session = new ThreadSession({
      threadId: "th_late_note",
      client,
      log,
      getSettings: () => settings,
      getDeveloperInstructions: () => "Be brief.",
      getHouseContext: () => "house",
    });
    client.onEvent((event) => session.pushEvent(event));

    client.injectEvent({
      type: "turn.started", threadId: "th_late_note", turnId: "tu_late_note", providerTurn: { provider: "codex", id: "cx_late_note" }, atMs: 1,
    });
    client.injectEvent({
      type: "item.completed", threadId: "th_late_note", turnId: "tu_late_note", atMs: 2,
      item: { type: "agentMessage", id: "answer", text: "The rooms are in place.", phase: "final_answer" },
    });
    client.injectEvent({
      type: "turn.completed", threadId: "th_late_note", turnId: "tu_late_note", status: "completed", durationMs: 20,
    });
    client.injectEvent({
      type: "item.completed", threadId: "th_late_note", turnId: "tu_late_note", atMs: 21,
      item: { type: "agentMessage", id: "completion_check_tu_late_note", text: "The plan still has one finding to resolve.", phase: "final_answer" },
    });
    client.injectEvent({
      type: "turn.started", threadId: "th_late_note", turnId: "tu_repair", providerTurn: { provider: "codex", id: "cx_repair" }, atMs: 22,
    });
    await client.flush();

    const turn = session.state().view.turns.find((item) => item.turnId === "tu_late_note");
    expect(turn?.items.filter((item) => item.type === "agentMessage").map((item) => item.text)).toEqual([
      "The rooms are in place.",
      "The plan still has one finding to resolve.",
    ]);
    const persisted = await log.readAll("th_late_note");
    const terminalIndex = persisted.findIndex((line) => line.event.type === "turn.completed");
    const noteIndex = persisted.findIndex((line) =>
      line.event.type === "item.completed" && line.event.item.id === "completion_check_tu_late_note",
    );
    expect(noteIndex).toBeGreaterThan(terminalIndex);
    expect(persisted[noteIndex]?.event).toMatchObject({
      type: "item.completed",
      item: { id: "completion_check_tu_late_note" },
    });
    const repairTurn = session.state().view.turns.find((item) => item.turnId === "tu_repair");
    expect(repairTurn?.items.some((item) => item.type === "userMessage")).toBe(false);
  });

  it("returns the same events array when nothing changed", () => {
    const session = sessionFor("th_test");
    for (const event of streamingAssistantEvents()) session.pushEvent(event);
    const first = session.state().events;
    const second = session.state().events;
    expect(second).toBe(first);
  });

  it("keeps the events array identity when folding consecutive deltas", () => {
    const session = sessionFor("th_test");
    const prefix = streamingAssistantEvents().slice(0, -1);
    for (const event of prefix) session.pushEvent(event);
    const before = session.state().events;
    session.pushEvent({
      type: "item.delta",
      threadId: "th_test",
      turnId: "tu_stream",
      itemId: "asst_s",
      stream: "text",
      delta: " More light.",
    });
    const after = session.state().events;
    expect(after).toBe(before);
    const last = after.at(-1);
    expect(last?.type).toBe("item.delta");
    if (last?.type !== "item.delta") return;
    expect(last.delta).toContain("More light.");
  });

  it("notifies stream listeners on deltas but not meta listeners", () => {
    const session = sessionFor("th_test");
    let stream = 0;
    let meta = 0;
    session.subscribe(() => {
      stream += 1;
    });
    session.subscribeMeta(() => {
      meta += 1;
    });
    session.pushEvent({
      type: "turn.started",
      threadId: "th_test",
      turnId: "tu_1",
      providerTurn: { provider: "codex", id: "c_1" },
      atMs: 1,
    });
    expect(stream).toBe(1);
    expect(meta).toBe(1);
    session.pushEvent({
      type: "item.delta",
      threadId: "th_test",
      turnId: "tu_1",
      itemId: "asst",
      stream: "text",
      delta: "Hi",
    });
    expect(stream).toBe(2);
    expect(meta).toBe(1);
  });
});

describe("mergeEvents", () => {
  it("folds consecutive deltas onto the last row without allocating a new array", () => {
    const base: AgentEvent[] = [
      {
        type: "item.delta",
        threadId: "th_test",
        turnId: "tu_1",
        itemId: "a",
        stream: "text",
        delta: "Hello",
      },
    ];
    const next = mergeEvents(base, [
      {
        type: "item.delta",
        threadId: "th_test",
        turnId: "tu_1",
        itemId: "a",
        stream: "text",
        delta: " porch",
      },
    ]);
    expect(next).toBe(base);
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({ type: "item.delta", delta: "Hello porch" });
  });

  it("keeps a local tool result when a later completed item overwrites the same id", () => {
    const local: AgentEvent = {
      type: "item.completed",
      threadId: "th_test",
      turnId: "tu_1",
      atMs: 1,
      item: {
        type: "toolCall",
        id: "tool_1",
        callId: "call_1",
        tool: "house_get_element",
        args: { id: "room_upper_west" },
        status: "failed",
        result: { ok: false, text: "That item is not on the plan." },
        startedAtMs: 1,
        completedAtMs: 2,
      },
    };
    const fromHost: AgentEvent = {
      type: "item.completed",
      threadId: "th_test",
      turnId: "tu_1",
      atMs: 3,
      item: {
        type: "toolCall",
        id: "tool_1",
        callId: "call_1",
        tool: "house_get_element",
        args: { id: "room_upper_west" },
        status: "done",
        startedAtMs: 3,
        completedAtMs: 4,
      },
    };
    const next = mergeEvents([local], [fromHost]);
    expect(next).toHaveLength(1);
    const item = next[0];
    expect(item?.type).toBe("item.completed");
    if (item?.type !== "item.completed") return;
    expect(item.item).toMatchObject({
      type: "toolCall",
      status: "failed",
      result: { ok: false, text: "That item is not on the plan." },
    });
  });

  it("appends a reused assistant id carrying new text instead of collapsing it", () => {
    const first: AgentEvent = {
      type: "item.completed",
      threadId: "th_test",
      turnId: "tu_1",
      atMs: 1,
      item: { type: "agentMessage", id: "msg", text: "I'll start by reading the house." },
    };
    const second: AgentEvent = {
      type: "item.completed",
      threadId: "th_test",
      turnId: "tu_1",
      atMs: 2,
      item: { type: "agentMessage", id: "msg", text: "The tower is now safe to occupy." },
    };
    const merged = mergeEvents([first], [second]);
    expect(merged).toHaveLength(2);
    expect(merged[1]).toBe(second);
  });

  it("dedups an identical assistant completion replayed twice", () => {
    const event: AgentEvent = {
      type: "item.completed",
      threadId: "th_test",
      turnId: "tu_1",
      atMs: 1,
      item: { type: "agentMessage", id: "msg", text: "The tower is now safe to occupy." },
    };
    expect(mergeEvents([event], [{ ...event }])).toHaveLength(1);
  });

  it("drops rehydrated deltas for already-completed items instead of doubling text", () => {
    const completed: AgentEvent = {
      type: "item.completed",
      threadId: "th_test",
      turnId: "tu_1",
      atMs: 4,
      item: { type: "agentMessage", id: "asst", text: "The tower is now safe to occupy." },
    };
    const base: AgentEvent[] = [
      { type: "turn.started", threadId: "th_test", turnId: "tu_1", providerTurn: { provider: "codex", id: "c" }, atMs: 1 },
      completed,
    ];
    const live: AgentEvent[] = [
      {
        type: "item.delta",
        threadId: "th_test",
        turnId: "tu_1",
        itemId: "asst",
        stream: "text",
        delta: "The tower is now safe to occupy.",
      },
    ];
    const merged = mergeEvents(base, live, createMergeIndex(base), { dropCompletedDeltas: true });
    expect(merged).toHaveLength(2);
    expect(merged[1]).toBe(completed);
  });

  it("keeps rehydrated deltas for items that are still streaming", () => {
    const base: AgentEvent[] = [
      { type: "turn.started", threadId: "th_test", turnId: "tu_1", providerTurn: { provider: "codex", id: "c" }, atMs: 1 },
    ];
    const live: AgentEvent[] = [
      {
        type: "item.delta",
        threadId: "th_test",
        turnId: "tu_1",
        itemId: "asst",
        stream: "text",
        delta: "The tower is taking shape.",
      },
    ];
    const merged = mergeEvents(base, live, createMergeIndex(base), { dropCompletedDeltas: true });
    expect(merged).toHaveLength(2);
    expect(merged[1]).toBe(live[0]);
  });

  it("still applies live deltas on the streaming path without the hydrate option", () => {
    const base: AgentEvent[] = [
      {
        type: "item.completed",
        threadId: "th_test",
        turnId: "tu_1",
        atMs: 4,
        item: { type: "agentMessage", id: "asst", text: "The tower." },
      },
    ];
    const live: AgentEvent[] = [
      {
        type: "item.delta",
        threadId: "th_test",
        turnId: "tu_1",
        itemId: "asst",
        stream: "text",
        delta: " More.",
      },
    ];
    expect(mergeEvents(base, live)).toHaveLength(2);
  });
});

describe("discardTurnSuffix", () => {
  it("drops from the earliest reverted live turn through the end", () => {
    const events: AgentEvent[] = [
      { type: "turn.started", threadId: "th_test", turnId: "tu_a", providerTurn: { provider: "codex", id: "c_a" }, atMs: 1 },
      { type: "turn.started", threadId: "th_test", turnId: "tu_b", providerTurn: { provider: "codex", id: "c_b" }, atMs: 2 },
      { type: "turn.started", threadId: "th_test", turnId: "tu_c", providerTurn: { provider: "codex", id: "c_c" }, atMs: 3 },
    ];
    expect(discardTurnSuffix(events, new Set(["tu_c"]))).toEqual(["tu_c"]);
    expect(discardTurnSuffix(events, new Set(["tu_b"]))).toEqual(["tu_b", "tu_c"]);
    expect(discardTurnSuffix(events, new Set(["tu_c", "tu_a"]))).toEqual(["tu_a", "tu_b", "tu_c"]);
  });

  it("skips turns that are already discarded", () => {
    const events: AgentEvent[] = [
      { type: "turn.started", threadId: "th_test", turnId: "tu_a", providerTurn: { provider: "codex", id: "c_a" }, atMs: 1 },
      { type: "turn.started", threadId: "th_test", turnId: "tu_b", providerTurn: { provider: "codex", id: "c_b" }, atMs: 2 },
      { type: "turn.discarded", threadId: "th_test", turnId: "tu_b", atMs: 3 },
    ];
    expect(discardTurnSuffix(events, new Set(["tu_b"]))).toEqual([]);
    expect(discardTurnSuffix(events, new Set(["tu_a"]))).toEqual(["tu_a"]);
  });
});

describe("ThreadSession send stamp", () => {
  afterEach(() => vi.useRealTimers());

  it("notifies onTurnStarted with the owning house before waiting on the host", async () => {
    const started: Array<{ turnId: string; label: string; modelId?: string }> = [];
    let sendCalls = 0;
    const session = new ThreadSession({
      threadId: "th_test",
      client: {
        isForgotten: () => false,
        sendWhenReady: async () => {
          sendCalls += 1;
        },
        send() {},
        snapshot: () => ({ status: "ready" as const, generation: 1, lastSeq: 0, gapCount: 0 }),
        eventsFor: () => [],
        injectEvent() {},
      } as unknown as AgentClient,
      log: createMemoryLog("house-identity"),
      getSettings: () => settings,
      getDeveloperInstructions: () => "Be brief.",
      getHouseContext: () => "house",
      getModelId: () => "house-a",
      onTurnStarted: (turnId, label, modelId) => {
        started.push({ turnId, label, modelId });
      },
    });
    const sendPromise = session.send([{ type: "text", text: "Add a porch" }], "tu_send");
    expect(started).toEqual([{ turnId: "tu_send", label: "Add a porch", modelId: "house-a" }]);
    await sendPromise;
    expect(sendCalls).toBeGreaterThan(0);
  });

  it("stops a turn with a network error after 30 seconds without agent activity", async () => {
    vi.useFakeTimers();
    const injected: AgentEvent[] = [];
    const sent: unknown[] = [];
    const completed: string[] = [];
    const session = new ThreadSession({
      threadId: "th_silent",
      client: {
        isForgotten: () => false,
        sendWhenReady: async (command: unknown) => {
          sent.push(command);
          return true;
        },
        send: (command: unknown) => {
          sent.push(command);
        },
        snapshot: () => ({ status: "ready" as const, generation: 1, lastSeq: 0, gapCount: 0 }),
        eventsFor: () => [],
        injectEvent: (event: AgentEvent) => {
          injected.push(event);
        },
      } as unknown as AgentClient,
      log: createMemoryLog("house-silent"),
      getSettings: () => settings,
      getDeveloperInstructions: () => "Be brief.",
      getHouseContext: () => "house",
      onTurnCompleted: (turnId) => completed.push(turnId),
    });

    await session.send([{ type: "text", text: "Add a porch" }], "tu_silent");
    await vi.advanceTimersByTimeAsync(29_999);
    expect(injected).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);

    expect(injected).toContainEqual({
      type: "turn.completed",
      threadId: "th_silent",
      turnId: "tu_silent",
      status: "failed",
      durationMs: 30_000,
      error: {
        message: "Hearth did not receive a response after 30 seconds.",
        code: "timeout",
      },
    });
    expect(sent).toContainEqual({ type: "turn.interrupt", threadId: "th_silent", turnId: "tu_silent" });
    expect(completed).toEqual(["tu_silent"]);
    expect(session.state().view.running).toBe(false);
  });

  it("cancels the cutoff when the agent begins responding", async () => {
    vi.useFakeTimers();
    const injected: AgentEvent[] = [];
    const session = new ThreadSession({
      threadId: "th_answering",
      client: {
        isForgotten: () => false,
        sendWhenReady: async () => undefined,
        send() {},
        snapshot: () => ({ status: "ready" as const, generation: 1, lastSeq: 0, gapCount: 0 }),
        eventsFor: () => [],
        injectEvent: (event: AgentEvent) => injected.push(event),
      } as unknown as AgentClient,
      log: createMemoryLog("house-answering"),
      getSettings: () => settings,
      getDeveloperInstructions: () => "Be brief.",
      getHouseContext: () => "house",
    });

    await session.send([{ type: "text", text: "Add a porch" }], "tu_answering");
    session.pushEvent({
      type: "item.started",
      threadId: "th_answering",
      turnId: "tu_answering",
      item: { type: "reasoning", id: "reasoning_1", summary: [], content: [] },
      atMs: 1,
    });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(injected).toEqual([]);
  });
});

describe("hidden pass response wait", () => {
  afterEach(() => vi.useRealTimers());
  it("receives the first response even when the house's chat session is no longer mounted", async () => {
    vi.useFakeTimers();
    const client = mockClient();
    vi.spyOn(client, "sendWhenReady").mockResolvedValue(true);
    const session = new ThreadSession({ threadId: "hidden", client, log: createMemoryLog("hidden"),
      getSettings: () => settings, getDeveloperInstructions: () => "", getHouseContext: () => "", responseTimeoutMs: 30_000 });
    await session.send([{ type: "text", text: "Continue" }], "hidden-turn");
    // No mounted session forwards live events through session.pushEvent.
    client.injectEvent({ type: "item.started", threadId: "hidden", turnId: "hidden-turn",
      item: { type: "reasoning", id: "reason", summary: [], content: [] }, atMs: 1 });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(client.eventsFor("hidden").some((event) => event.type === "turn.completed")).toBe(false);
  });
});
