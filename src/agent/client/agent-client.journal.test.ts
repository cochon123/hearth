/** The window's client, with a journal that has a call in it the AI was long ago told had failed. */
import { afterEach, describe, expect, it } from "vitest";
import type { AgentCommand, AgentEvent } from "@/agent/contracts";
import { AgentClient, type AgentSocket } from "./agent-client";
import { createMemoryLog, resetMemoryLogs } from "./thread-log";

class MockSocket implements AgentSocket {
  readyState = 0;
  sent: AgentCommand[] = [];
  onopen: ((ev?: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev?: unknown) => void) | null = null;
  onerror: ((ev?: unknown) => void) | null = null;
  send(data: string): void { this.sent.push((JSON.parse(data) as { command: AgentCommand }).command); }
  open(): void { this.readyState = 1; this.onopen?.(); }
  seq = 0;
  incoming(event: AgentEvent): void { this.onmessage?.({ data: JSON.stringify({ seq: (this.seq += 1), event }) }); }
  close(): void { this.readyState = 3; this.onclose?.(); }
}

afterEach(() => resetMemoryLogs());

describe("a window that comes back during a turn it missed", () => {
  it("is shown the steps and the end of the turn, and the studio is never asked to run the tool call the journal holds", async () => {
    const socket = new MockSocket();
    const client = new AgentClient({ socketFactory: () => socket, heartbeatMs: 0 });
    client.setThreadLog("th_1", createMemoryLog("journal-client"));
    const heard: AgentEvent[] = [];
    client.onEvent((event) => heard.push(event));
    client.connect({ url: "ws://127.0.0.1:1/agent", token: "t" });
    socket.open();
    const catching = client.catchUp("th_1");
    await new Promise((resolve) => setTimeout(resolve, 5)); // (it reads its own saved copy first, then asks)
    // the host's answer to the window's read: the turn made a call, was told "did not answer in time", and ended
    const asked = socket.sent.find((c) => c.type === "journal.read")!;
    expect(asked).toMatchObject({ type: "journal.read", threadId: "th_1", afterSeq: 0 });
    const entry = (seq: number, event: AgentEvent) => ({ seq, atMs: seq, event });
    socket.incoming({
      type: "journal.entries", requestId: (asked as Extract<AgentCommand, { type: "journal.read" }>).requestId, threadId: "th_1", epoch: "e1", lastSeq: 4, more: false, reset: false,
      entries: [
        entry(1, { type: "turn.started", threadId: "th_1", turnId: "tu_1", atMs: 1 }),
        entry(2, { type: "tool.call", threadId: "th_1", turnId: "tu_1", callId: "c1", itemId: "i1", tool: "add_room", args: { name: "Studio" } }),
        entry(3, { type: "item.completed", threadId: "th_1", turnId: "tu_1", atMs: 3, item: { type: "toolCall", id: "i1", callId: "c1", tool: "add_room", args: {}, status: "failed", startedAtMs: 2, result: { ok: false, text: "Hearth did not answer in time" } } }),
        entry(4, { type: "turn.completed", threadId: "th_1", turnId: "tu_1", status: "completed", durationMs: 1 }),
      ],
    });
    await catching;
    expect(heard.map((e) => e.type)).toEqual(["turn.started", "item.completed", "turn.completed"]);
    expect(heard.some((e) => e.type === "tool.call")).toBe(false);
  });
});

describe("a conversation the person deleted", () => {
  it("tells the host to delete its journal, at once when connected, and when the connection comes back when not", async () => {
    const socket = new MockSocket();
    const client = new AgentClient({ socketFactory: () => socket, heartbeatMs: 0 });
    // not connected yet
    await client.forget("th_gone");
    expect(socket.sent).toEqual([]);
    client.connect({ url: "ws://127.0.0.1:1/agent", token: "t" });
    socket.open();
    expect(socket.sent).toContainEqual({ type: "journal.forget", threadId: "th_gone" });
    // connected: at once
    await client.forget("th_gone_too");
    expect(socket.sent).toContainEqual({ type: "journal.forget", threadId: "th_gone_too" });
    // and not told twice
    expect(socket.sent.filter((c) => c.type === "journal.forget" && c.threadId === "th_gone")).toHaveLength(1);
  });
});
