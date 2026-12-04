/**
 * A reload just after a request and its design check. The saved conversation is the one the desktop app left in the reviewer's run: the
 * app wrote the answers and ends of both passes itself, ahead of the window's own rows, and the reload came when the window had written
 * up to the start of the check. The window reads the rest from the host's journal.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { AgentCommand, AgentEvent, UserInputPart } from "@/agent/contracts";
import { AgentClient, type AgentSocket } from "./agent-client";
import { createMemoryLog, resetMemoryLogs } from "./thread-log";
import { inJournalOrder, ThreadSession } from "./thread-session";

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

const TH = "th_reload";
const ASKED = "tu_asked";
const CHECK = "tu_check";
const EPOCH = "e1";

/** The host's journal of the conversation, place by place. */
const journal: Record<number, AgentEvent> = {
  1: { type: "thread.started", threadId: TH, providerThread: { provider: "codex", id: "cx_thread" }, model: "gpt-5.6-luna", effort: "medium" },
  2: { type: "turn.started", threadId: TH, turnId: ASKED, providerTurn: { provider: "codex", id: "cx_1" }, atMs: 1_795_750_694_371, houseId: "house_1" },
  3: { type: "item.started", threadId: TH, turnId: ASKED, atMs: 1_795_750_694_376, item: { type: "userMessage", id: "u1", parts: [{ type: "text", text: "Add a studio next to the house." }] } },
  4: { type: "item.completed", threadId: TH, turnId: ASKED, atMs: 1_795_750_696_667, item: { type: "toolCall", id: "c1", callId: "c1", tool: "add_room", args: {}, status: "done", startedAtMs: 1_795_750_696_000, result: { ok: true, text: "Added" } } },
  5: { type: "item.completed", threadId: TH, turnId: ASKED, atMs: 1_795_750_698_690, item: { type: "toolCall", id: "c2", callId: "c2", tool: "add_wall", args: {}, status: "done", startedAtMs: 1_795_750_698_000, result: { ok: true, text: "Added" } } },
  6: { type: "item.completed", threadId: TH, turnId: ASKED, atMs: 1_795_750_699_631, item: { type: "toolCall", id: "c3", callId: "c3", tool: "add_wall", args: {}, status: "done", startedAtMs: 1_795_750_699_000, result: { ok: true, text: "Added" } } },
  7: { type: "item.started", threadId: TH, turnId: ASKED, atMs: 1_795_750_700_557, item: { type: "agentMessage", id: "a1", text: "", phase: "final_answer" } },
  8: { type: "item.completed", threadId: TH, turnId: ASKED, atMs: 1_795_750_700_562, item: { type: "agentMessage", id: "a1", text: "I added a studio.", phase: "final_answer" } },
  9: { type: "turn.completed", threadId: TH, turnId: ASKED, status: "completed", durationMs: 6_000 },
  10: { type: "turn.started", threadId: TH, turnId: CHECK, providerTurn: { provider: "codex", id: "cx_2" }, atMs: 1_795_750_703_131, houseId: "house_1" },
  11: { type: "item.started", threadId: TH, turnId: CHECK, atMs: 1_795_750_703_235, item: { type: "agentMessage", id: "a2", text: "", phase: "final_answer" } },
  12: { type: "item.completed", threadId: TH, turnId: CHECK, atMs: 1_795_750_703_264, item: { type: "agentMessage", id: "a2", text: "Checked.", phase: "final_answer" } },
  13: { type: "turn.completed", threadId: TH, turnId: CHECK, status: "completed", durationMs: 130 },
  14: { type: "item.completed", threadId: TH, turnId: ASKED, atMs: 1_795_750_704_242, item: { type: "agentMessage", id: "a3", text: "Still open: one thing to fix.", phase: "final_answer" } },
};
const at = (seq: number): AgentEvent => ({ ...journal[seq]!, journalSeq: seq, journalEpoch: EPOCH });

/** The saved copy at the reload: the app's own rows (answers and ends) first, then the window's, up to the check's start. */
const SAVED_AT_RELOAD = [1, 2, 3, 4, 8, 9, 12, 13, 5, 6, 7, 8, 9, 10];

async function reloadWith(saved: number[]) {
  const socket = new MockSocket();
  const client = new AgentClient({ socketFactory: () => socket, heartbeatMs: 0, sleep: async () => undefined });
  const log = createMemoryLog("reload-house");
  await log.append(TH, saved.map(at));
  client.connect({ url: "ws://127.0.0.1:1/agent", token: "t" });
  socket.open();
  const session = new ThreadSession({
    threadId: TH, client, log,
    getSettings: () => ({ model: "gpt-5.6-luna", effort: "medium" }), getDeveloperInstructions: () => "", getHouseContext: () => "house",
  });
  client.onEvent((event) => session.pushEvent(event));
  await session.hydrate();
  // the host answers the window's read of its journal from the last place the saved copy holds
  await expect.poll(() => socket.sent.some((command) => command.type === "journal.read")).toBe(true);
  const read = socket.sent.find((command): command is Extract<AgentCommand, { type: "journal.read" }> => command.type === "journal.read")!;
  const after = Object.keys(journal).map(Number).filter((seq) => seq > read.afterSeq);
  socket.incoming({
    type: "journal.entries", requestId: read.requestId, threadId: TH, epoch: EPOCH, lastSeq: 14, more: false, reset: false,
    entries: after.map((seq) => ({ seq, atMs: seq, event: journal[seq]! })),
  });
  await client.flush();
  /** What the composer does with a message: an update to the pass at work, or a new request. */
  const ask = async (text: string) => {
    const parts: UserInputPart[] = [{ type: "text", text }];
    if (session.state().view.running) await session.steer(parts);
    else await session.send(parts);
  };
  return { socket, session, ask };
}

afterEach(() => resetMemoryLogs());

describe("a reload right after a design check closes", () => {
  it("shows the check as finished, and a request sent then starts a new pass", async () => {
    const { socket, session, ask } = await reloadWith(SAVED_AT_RELOAD);
    expect(session.state().view.turns.map((turn) => [turn.turnId, turn.status])).toEqual([[ASKED, "completed"], [CHECK, "completed"]]);
    expect(session.state().view.running).toBe(false);

    await ask("Please review the house again.");
    expect(socket.sent.filter((command) => command.type === "turn.steer")).toEqual([]);
    expect(socket.sent.filter((command) => command.type === "turn.start")).toHaveLength(1);
  });

  it("starts a message the host turned away from the finished check as a new pass", async () => {
    const { socket, session } = await reloadWith(SAVED_AT_RELOAD);
    // (an update that reaches the host after the check is over)
    await session.steer([{ type: "text", text: "Make the studio bigger." }]);
    const steer = socket.sent.find((command): command is Extract<AgentCommand, { type: "turn.steer" }> => command.type === "turn.steer")!;
    socket.incoming({ type: "error", threadId: TH, turnId: CHECK, message: "later", code: "steerMissed", willRetry: true, steerId: steer.steerId, journalSeq: 15, journalEpoch: EPOCH });
    await expect.poll(() => socket.sent.filter((command) => command.type === "turn.start")).toHaveLength(1);
    expect(socket.sent.find((command) => command.type === "turn.start")).toMatchObject({ input: [{ type: "text", text: "Make the studio bigger." }] });
  });
});

describe("inJournalOrder", () => {
  it("puts a saved copy back in the journal's order, each place once, and leaves the window's own rows where they were", () => {
    const local: AgentEvent = { type: "turn.discarded", threadId: TH, turnId: "tu_local", atMs: 1 };
    const read = inJournalOrder([at(1), at(9), local, at(2), at(9), at(10)]);
    expect(read.map((event) => event.journalSeq ?? "local")).toEqual([1, 2, "local", 9, 10]);
  });

  it("keeps the same copy when it is already in order", () => {
    const saved = [at(1), at(2), at(3)];
    expect(inJournalOrder(saved)).toBe(saved);
  });

  it("orders each beginning of the journal after the one before it", () => {
    const later = { ...journal[2]!, journalSeq: 1, journalEpoch: "e2" } as AgentEvent;
    expect(inJournalOrder([at(1), at(5), later, at(3)]).map((event) => `${event.journalEpoch}:${event.journalSeq}`)).toEqual(["e1:1", "e1:3", "e1:5", "e2:1"]);
  });
});
