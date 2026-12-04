import { describe, expect, it } from "vitest";
import type { AgentCommand, AgentEvent } from "@/agent/contracts";
import { JournalCatchUp } from "./journal-catch-up";

const item = (seq: number): AgentEvent => ({
  type: "item.completed", threadId: "th_1", turnId: "tu_1", atMs: seq,
  item: { type: "agentMessage", id: `m${seq}`, text: `step ${seq}` }, journalSeq: seq, journalEpoch: "e1",
});

function setup(options: { saved?: number; epoch?: string; connected?: boolean; timeoutMs?: number; answer?: (command: Extract<AgentCommand, { type: "journal.read" }>) => AgentEvent | null } = {}) {
  const delivered: AgentEvent[] = [];
  const asked: { threadId: string; afterSeq: number }[] = [];
  const all = Array.from({ length: 5 }, (_, i) => item(i + 1));
  const catchUp: JournalCatchUp = new JournalCatchUp({
    send: (command) => {
      if (command.type !== "journal.read") return false;
      asked.push({ threadId: command.threadId, afterSeq: command.afterSeq });
      const reply = options.answer
        ? options.answer(command)
        : (() => {
            const reset = command.afterSeq > 0 && command.epoch !== (options.epoch ?? "e1");
            const from = reset ? 0 : command.afterSeq;
            const entries = all.filter((e) => e.journalSeq! > from).slice(0, 2).map((event) => ({ seq: event.journalSeq!, atMs: 0, event }));
            const reached = entries.at(-1)?.seq ?? from;
            return { type: "journal.entries", requestId: command.requestId, threadId: command.threadId, entries, epoch: options.epoch ?? "e1", lastSeq: 5, more: reached < 5, reset } as AgentEvent;
          })();
      if (reply) queueMicrotask(() => catchUp.intercept(reply));
      return true;
    },
    deliver: (event) => { delivered.push(event); catchUp.noteDelivered(event); },
    savedCursor: async () => ({ epoch: options.saved ? "e1" : undefined, seq: options.saved ?? 0 }),
    connected: () => options.connected ?? true,
    newRequestId: (() => { let n = 0; return () => `r${++n}`; })(),
    timeoutMs: options.timeoutMs ?? 50,
  });
  return { catchUp, delivered, asked };
}

describe("a window catching up with the host's journal", () => {
  it("asks for what came after the last place it kept, a page at a time, and delivers it in order", async () => {
    const { catchUp, delivered, asked } = setup({ saved: 1 });
    await catchUp.catchUp("th_1");
    expect(asked).toEqual([{ threadId: "th_1", afterSeq: 1 }, { threadId: "th_1", afterSeq: 3 }]);
    expect(delivered.map((e) => e.journalSeq)).toEqual([2, 3, 4, 5]);
  });

  it("starts from the beginning when the window kept nothing", async () => {
    const { catchUp, delivered, asked } = setup();
    await catchUp.catchUp("th_1");
    expect(asked[0]).toEqual({ threadId: "th_1", afterSeq: 0 });
    expect(delivered.map((e) => e.journalSeq)).toEqual([1, 2, 3, 4, 5]);
  });

  it("holds the events that arrive live while it reads, then lets them through after the journal's, less any the journal gave", async () => {
    const { catchUp, delivered } = setup({ saved: 3 });
    const running = catchUp.catchUp("th_1");
    // live: 5 is in the journal's answer as well, 6 is newer, and a token delta has no place at all
    expect(catchUp.intercept(item(5))).toBe(true);
    expect(catchUp.intercept(item(6))).toBe(true);
    expect(catchUp.intercept({ type: "item.delta", threadId: "th_1", turnId: "tu_1", itemId: "m6", stream: "text", delta: "x" })).toBe(true);
    // another conversation is not held
    expect(catchUp.intercept({ ...(item(1) as Extract<AgentEvent, { type: "item.completed" }>), threadId: "th_other" })).toBe(false);
    await running;
    expect(delivered.map((e) => e.journalSeq)).toEqual([4, 5, 6, undefined]);
    // done: live events go straight through
    expect(catchUp.intercept(item(7))).toBe(false);
  });

  it("catches a conversation up once per connection, and again after a new one", async () => {
    const { catchUp, asked } = setup();
    await Promise.all([catchUp.catchUp("th_1"), catchUp.catchUp("th_1")]);
    const first = asked.length;
    await catchUp.catchUp("th_1");
    expect(asked.length).toBe(first);
    catchUp.reset();
    await catchUp.catchUp("th_1");
    expect(asked.length).toBeGreaterThan(first);
  });

  it("starts over when the host says the window's place is from another beginning of the journal (the host restarted)", async () => {
    // the window holds place 4 of epoch e1; the host's journal is now epoch e2 and begins again at 1
    const { catchUp, delivered, asked } = setup({ saved: 4, epoch: "e2" });
    await catchUp.catchUp("th_1");
    expect(asked[0]).toEqual({ threadId: "th_1", afterSeq: 4 });
    expect(delivered.map((e) => e.journalSeq)).toEqual([1, 2, 3, 4, 5]);
    expect(delivered.every((e) => e.journalEpoch === "e2")).toBe(true);
    // and from then on the window's place is in the new epoch
    catchUp.reset();
    await catchUp.catchUp("th_1");
    expect(asked.at(-1)).toEqual({ threadId: "th_1", afterSeq: 5 });
  });

  it("does not drop a live event of the new epoch because its number is small", async () => {
    const { catchUp, delivered } = setup({ saved: 4, epoch: "e2" });
    const running = catchUp.catchUp("th_1");
    catchUp.intercept({ ...(item(2) as Extract<AgentEvent, { type: "item.completed" }>), journalEpoch: "e1" }); // an old life's late event: delivered, not mistaken for one the journal gave
    await running;
    expect(delivered.at(-1)).toMatchObject({ journalSeq: 2, journalEpoch: "e1" });
  });

  it("goes on without the journal when the host does not answer (an older host), and lets the held events through", async () => {
    const { catchUp, delivered } = setup({ answer: () => null, timeoutMs: 20 });
    const running = catchUp.catchUp("th_1");
    catchUp.intercept(item(9));
    await running;
    expect(delivered.map((e) => e.journalSeq)).toEqual([9]);
  });

  it("does nothing while the window is not connected", async () => {
    const { catchUp, asked } = setup({ connected: false });
    await catchUp.catchUp("th_1");
    expect(asked).toEqual([]);
  });

  it("does not start again from the saved place when it has already delivered further", async () => {
    const { catchUp, asked } = setup({ saved: 0 });
    await catchUp.catchUp("th_1");
    catchUp.reset();
    await catchUp.catchUp("th_1");
    expect(asked.at(-1)!.afterSeq).toBe(5);
  });
});

const call = (seq: number): AgentEvent => ({ type: "tool.call", threadId: "th_1", turnId: "tu_1", callId: `c${seq}`, itemId: `i${seq}`, tool: "add_room", args: {}, journalSeq: seq, journalEpoch: "e1" });
const question = (seq: number): AgentEvent => ({
  type: "question.asked", threadId: "th_1", turnId: "tu_1", requestId: `q${seq}`, journalSeq: seq, journalEpoch: "e1",
  item: { type: "question", id: `q${seq}`, questions: [], isBlocking: true },
});
const done = (seq: number): AgentEvent => ({ type: "turn.completed", threadId: "th_1", turnId: "tu_1", status: "completed", durationMs: 1, journalSeq: seq, journalEpoch: "e1" });

/** A catch-up over a journal that has exactly these entries, answering at once. */
function over(entries: AgentEvent[], io: { connected?: () => boolean; timeoutMs?: number } = {}) {
  const delivered: AgentEvent[] = [];
  const asked: number[] = [];
  const catchUp: JournalCatchUp = new JournalCatchUp({
    send: (command) => {
      if (command.type !== "journal.read") return false;
      asked.push(command.afterSeq);
      const lines = entries.filter((e) => e.journalSeq! > command.afterSeq).map((event) => ({ seq: event.journalSeq!, atMs: 0, event }));
      queueMicrotask(() => catchUp.intercept({ type: "journal.entries", requestId: command.requestId, threadId: command.threadId, entries: lines, epoch: "e1", lastSeq: entries.length, more: false, reset: false } as AgentEvent));
      return true;
    },
    deliver: (event) => { delivered.push(event); catchUp.noteDelivered(event); },
    savedCursor: async () => ({ seq: 0 }),
    connected: io.connected ?? (() => true),
    newRequestId: (() => { let n = 0; return () => `r${++n}`; })(),
    timeoutMs: io.timeoutMs ?? 50,
  });
  return { catchUp, delivered, asked };
}

describe("what the journal tells a window is history: it is shown, and never done", () => {
  it("never hands the studio a tool call or a question from the journal, whatever order they come in, and still shows everything else", async () => {
    // the AI called a tool, the window was away, the host told the AI "did not answer in time", and the turn ended
    const { catchUp, delivered } = over([item(1), call(2), item(3), question(4), done(5)]);
    await catchUp.catchUp("th_1");
    expect(delivered.map((e) => e.type)).toEqual(["item.completed", "item.completed", "turn.completed"]);
    expect(delivered.some((e) => e.type === "tool.call" || e.type === "question.asked")).toBe(false);
    // the place the window is at still moves past them, so the next catch-up does not read them again
    catchUp.reset();
    const again = over([item(1), call(2), item(3), question(4), done(5)]);
    await again.catchUp.catchUp("th_1");
    expect(again.asked).toEqual([0]);
  });

  it("still lets through a call the host is waiting on right now (re-sent live while the catch-up reads), even though the journal has it too", async () => {
    const { catchUp, delivered } = over([item(1), call(2)]);
    const running = catchUp.catchUp("th_1");
    catchUp.intercept(call(2)); // the host re-sends the pending call to its owner as the window connects
    await running;
    expect(delivered.filter((e) => e.type === "tool.call")).toHaveLength(1);
  });
});

describe("a window that reconnects while a catch-up is waiting on the old connection", () => {
  it("reads afresh on the new connection, and the old catch-up's timeout changes nothing", async () => {
    let live = false; // the old connection: sends go nowhere
    const delivered: AgentEvent[] = [];
    const asked: string[] = [];
    const catchUp: JournalCatchUp = new JournalCatchUp({
      send: (command) => {
        if (command.type !== "journal.read") return false;
        asked.push(command.requestId);
        if (live) {
          queueMicrotask(() => catchUp.intercept({ type: "journal.entries", requestId: command.requestId, threadId: command.threadId, entries: [{ seq: 1, atMs: 0, event: item(1) }, { seq: 2, atMs: 0, event: done(2) }], epoch: "e1", lastSeq: 2, more: false, reset: false } as AgentEvent));
        }
        return true;
      },
      deliver: (event) => { delivered.push(event); catchUp.noteDelivered(event); },
      savedCursor: async () => ({ seq: 0 }),
      connected: () => true,
      newRequestId: (() => { let n = 0; return () => `r${++n}`; })(),
      timeoutMs: 100,
    });
    const first = catchUp.catchUp("th_1"); // waits on a socket that has died
    await new Promise((r) => setTimeout(r, 10));
    // a new connection within the old one's wait
    live = true;
    catchUp.reset();
    await catchUp.catchUp("th_1");
    expect(asked).toHaveLength(2);
    expect(delivered.map((e) => e.type)).toEqual(["item.completed", "turn.completed"]);
    await first;
    await new Promise((r) => setTimeout(r, 150)); // the old run's timeout has passed
    // it did not mark the conversation as done in the new connection's place, and did not drop anything
    expect(delivered).toHaveLength(2);
    expect(catchUp.intercept(item(3))).toBe(false);
  });

  it("lets through what was held for a catch-up that is dropped", async () => {
    const delivered: AgentEvent[] = [];
    const catchUp: JournalCatchUp = new JournalCatchUp({
      send: () => true,
      deliver: (event) => { delivered.push(event); },
      savedCursor: async () => ({ seq: 0 }),
      connected: () => true,
      newRequestId: () => "r",
      timeoutMs: 1000,
    });
    void catchUp.catchUp("th_1");
    await new Promise((r) => setTimeout(r, 5));
    expect(catchUp.intercept(item(7))).toBe(true);
    catchUp.reset();
    expect(delivered.map((e) => e.journalSeq)).toEqual([7]);
  });
});
