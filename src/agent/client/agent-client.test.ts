import { afterEach, describe, expect, it } from "vitest";
import type { AgentEvent } from "@/agent/contracts";
import { AgentClient, type AgentSocket } from "./agent-client";
import { createMemoryLog, resetMemoryLogs } from "./thread-log";

const HOST_READY: AgentEvent = {
  type: "host.ready",
  account: { installed: true, authenticated: true, authMethod: "chatgpt" },
  models: [
    {
      id: "gpt-5.6-luna",
      displayName: "Luna",
      description: "",
      efforts: ["low", "medium"],
      defaultEffort: "medium",
      supportsImages: true,
      isDefault: true,
      hidden: false,
    },
  ],
  version: "test",
};

function turnStarted(n: number, threadId = "th_one"): AgentEvent {
  return {
    type: "turn.started",
    threadId,
    turnId: `tu_${n}`,
    providerTurn: { provider: "codex", id: `cx_${n}` },
    atMs: n,
  };
}

class MockSocket implements AgentSocket {
  readyState = 0;
  sent: string[] = [];
  onopen: ((ev?: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev?: unknown) => void) | null = null;
  onerror: ((ev?: unknown) => void) | null = null;

  send(data: string): void {
    this.sent.push(data);
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }

  incoming(seq: number, event: AgentEvent): void {
    this.onmessage?.({ data: JSON.stringify({ seq, event }) });
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.();
  }
}

async function tick(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("AgentClient reconnect and seq gaps", () => {
  afterEach(() => resetMemoryLogs());

  it("tracks the host's active turn only while its connection is live", () => {
    const socket = new MockSocket();
    const client = new AgentClient({ socketFactory: () => socket, heartbeatMs: 0 });
    client.connect({ url: "ws://127.0.0.1:4712/agent", token: "session-code" });
    socket.open();
    socket.incoming(1, { ...HOST_READY, activeTurn: { threadId: "th_one", turnId: "tu_one" } });
    expect(client.snapshot().hostActiveTurn).toEqual({ threadId: "th_one", turnId: "tu_one" });
    expect(client.snapshot().hostSnapshotAtMs).toBeTypeOf("number");
    client.close();
    expect(client.snapshot().hostSnapshotAtMs).toBeUndefined();
  });

  it("reconnects with increasing backoff after the socket closes", async () => {
    const sockets: MockSocket[] = [];
    const delays: number[] = [];
    const client = new AgentClient({
      socketFactory: () => {
        const socket = new MockSocket();
        sockets.push(socket);
        return socket;
      },
      sleep: async (ms) => {
        delays.push(ms);
      },
      heartbeatMs: 0,
    });
    client.connect({ url: "ws://127.0.0.1:4712/agent", token: "session-code" });
    expect(sockets).toHaveLength(1);
    sockets[0]!.open();
    expect(client.getStatus()).toBe("ready");
    expect(client.snapshot().lastSeq).toBe(0);
    sockets[0]!.close();
    await tick();
    expect(delays[0]).toBe(500);
    expect(sockets).toHaveLength(2);
    sockets[1]!.open();
    expect(client.getStatus()).toBe("ready");
    expect(client.snapshot().generation).toBe(2);
    expect(client.snapshot().lastSeq).toBe(0);
    sockets[1]!.close();
    await tick();
    expect(delays[1]).toBe(500);
    client.close();
  });

  it("increases backoff when reconnect attempts keep failing", async () => {
    const sockets: MockSocket[] = [];
    const delays: number[] = [];
    const client = new AgentClient({
      socketFactory: () => {
        const socket = new MockSocket();
        sockets.push(socket);
        return socket;
      },
      sleep: async (ms) => {
        delays.push(ms);
      },
      heartbeatMs: 0,
    });
    client.connect({ url: "ws://127.0.0.1:4712/agent", token: "session-code" });
    sockets[0]!.close();
    await tick();
    expect(delays[0]).toBe(500);
    sockets[1]!.close();
    await tick();
    expect(delays[1]).toBe(1_000);
    client.close();
  });

  it("treats a seq skip as a gap and refetches the local log", async () => {
    const log = createMemoryLog("house-1");
    const sockets: MockSocket[] = [];
    const client = new AgentClient({
      socketFactory: () => {
        const socket = new MockSocket();
        sockets.push(socket);
        return socket;
      },
      sleep: async () => undefined,
      heartbeatMs: 0,
      log,
    });
    client.connect({ url: "ws://127.0.0.1:4712/agent", token: "session-code" });
    sockets[0]!.open();
    sockets[0]!.incoming(1, HOST_READY);
    sockets[0]!.incoming(2, turnStarted(1));
    sockets[0]!.incoming(3, turnStarted(2));
    await tick();
    expect(client.snapshot().lastSeq).toBe(3);
    sockets[0]!.incoming(5, turnStarted(4));
    await client.flush();
    expect(client.snapshot().gapCount).toBe(1);
    const events = client.eventsFor("th_one").filter((event) => event.type === "turn.started");
    expect(events.map((event) => event.type)).toEqual([
      "turn.started",
      "turn.started",
      "turn.started",
    ]);
    expect(events.map((event) => ("turnId" in event ? event.turnId : ""))).toEqual([
      "tu_1",
      "tu_2",
      "tu_4",
    ]);
    client.close();
  });

  it("does not treat a new connection's seq 1 as a gap", async () => {
    const sockets: MockSocket[] = [];
    const client = new AgentClient({
      socketFactory: () => {
        const socket = new MockSocket();
        sockets.push(socket);
        return socket;
      },
      sleep: async () => undefined,
      heartbeatMs: 0,
    });
    client.connect({ url: "ws://127.0.0.1:4712/agent", token: "session-code" });
    sockets[0]!.open();
    sockets[0]!.incoming(1, HOST_READY);
    sockets[0]!.incoming(2, turnStarted(1));
    sockets[0]!.close();
    await tick();
    sockets[1]!.open();
    sockets[1]!.incoming(1, HOST_READY);
    expect(client.snapshot().gapCount).toBe(0);
    expect(client.snapshot().lastSeq).toBe(1);
    client.close();
  });
});

describe("AgentClient forget", () => {
  afterEach(() => resetMemoryLogs());

  it("drops buffered events, skips persistence, and ignores late events", async () => {
    const log = createMemoryLog("house-forget");
    const client = new AgentClient({ heartbeatMs: 0, log });
    client.injectEvent(turnStarted(1));
    await client.flush();
    expect(client.eventsFor("th_one")).toHaveLength(1);
    expect((await log.readAll("th_one" as never)).length).toBe(1);

    const seen: AgentEvent[] = [];
    client.onEvent((event) => seen.push(event));
    client.forget("th_one" as never);
    expect(client.isForgotten("th_one" as never)).toBe(true);
    expect(client.eventsFor("th_one")).toEqual([]);

    client.injectEvent(turnStarted(2));
    await client.flush();
    expect(seen).toEqual([]);
    expect(client.eventsFor("th_one")).toEqual([]);
    expect((await log.readAll("th_one" as never)).length).toBe(1);
    client.close();
  });
});

describe("AgentClient working conversations", () => {
  it("knows which conversations are working, in any house, until each pass ends", () => {
    const client = new AgentClient({ heartbeatMs: 0 });
    let changes = 0;
    client.onWorkingChange(() => { changes += 1; });
    client.injectEvent(turnStarted(1));
    client.injectEvent(turnStarted(2, "th_two"));
    client.injectEvent(turnStarted(3, "th_three"));
    expect([...client.workingThreads().keys()].sort()).toEqual(["th_one", "th_three", "th_two"]);

    const before = client.workingThreads();
    client.injectEvent({ type: "item.delta", threadId: "th_one", turnId: "tu_1", itemId: "it", stream: "text", delta: "Hi" });
    expect(client.workingThreads()).toBe(before);

    client.injectEvent({ type: "turn.completed", threadId: "th_one", turnId: "tu_1", status: "interrupted", durationMs: 1 });
    client.injectEvent({ type: "error", threadId: "th_two", turnId: "tu_2", message: "No luck", willRetry: false });
    client.forget("th_three");
    expect([...client.workingThreads().keys()]).toEqual([]);
    expect(changes).toBe(6);
  });

  it("follows the host's own list after a reconnect or reload", () => {
    const socket = new MockSocket();
    const client = new AgentClient({ socketFactory: () => socket, heartbeatMs: 0 });
    client.connect({ url: "ws://127.0.0.1:4712/agent", token: "session-code" });
    socket.open();
    socket.incoming(1, turnStarted(1));
    socket.incoming(2, turnStarted(2, "th_two"));
    socket.incoming(3, { type: "turn.completed", threadId: "th_two", turnId: "tu_2", status: "completed", durationMs: 1 });
    // The pass on th_one was lost; th_hidden is still running from before this window opened.
    socket.incoming(4, {
      ...HOST_READY,
      activeTurns: [
        { threadId: "th_hidden", turnId: "tu_hidden", houseId: "house_b" },
        { threadId: "th_two", turnId: "tu_2" },
      ],
    });
    expect([...client.workingThreads()]).toEqual([["th_hidden", new Set(["house_b"])]]);

    // A ready message without a list leaves what is known alone.
    socket.incoming(5, HOST_READY);
    expect([...client.workingThreads()]).toEqual([["th_hidden", new Set(["house_b"])]]);
    client.close();
  });
});
