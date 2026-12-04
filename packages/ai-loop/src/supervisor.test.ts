import { describe, expect, it } from "vitest";
import type { AgentCommand, AgentEvent } from "./contract";
import { agentCommandSchema, agentEventSchema } from "./schema";
import { Journal, type JournalStore } from "./journal";
import { KvJournalStore } from "./kv-store";
import { TurnSupervisor, type HouseToolRunner } from "./supervisor";
import { collect, ScriptedAdapter, type ScriptStep } from "./scripted";

const settings = { model: "m", effort: "medium" };
const start = (threadId: string, turnId: string, houseId?: string): AgentCommand => ({
  type: "turn.start", threadId, turnId, input: [{ type: "text", text: "add a bedroom" }], houseContext: "", settings, ...(houseId ? { houseId } : {}),
});
const types = (events: AgentEvent[], turnId?: string) =>
  events.filter((e) => !turnId || ("turnId" in e && e.turnId === turnId)).map((e) => e.type);

function setup(scripts?: ScriptStep[][]) {
  const adapter = new ScriptedAdapter({ scripts });
  const { events, onEvent } = collect();
  const loop = new TurnSupervisor({ adapters: [adapter], onEvent, toolTimeoutMs: 40 });
  return { adapter, events, loop };
}

describe("a turn through the loop", () => {
  it("runs, ends, and every event of it is in the journal in order, with the live-only ones left out", async () => {
    const { loop, events } = setup([[{ say: "Added a bedroom." }]]);
    await loop.handle({ type: "thread.start", threadId: "th_1", settings, developerInstructions: "" });
    await loop.handle(start("th_1", "tu_1"));
    expect(types(events, "tu_1")).toEqual(["turn.started", "item.started", "item.delta", "item.completed", "turn.completed"]);
    const journaled = (await loop.journal.read("th_1")).entries;
    expect(journaled.map((e) => e.event.type)).toEqual(["thread.started", "turn.started", "item.started", "item.completed", "turn.completed"]);
    expect(journaled.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(loop.hasActiveTurn()).toBe(false);
  });

  it("puts only app ids and provider references on the wire, and every event it sends is one the schema accepts", async () => {
    const { loop, events } = setup([[{ say: "ok" }, { tool: "house_info" }]]);
    const answer = (async () => {
      await loop.handle({ type: "thread.start", threadId: "th_1", settings, developerInstructions: "" });
      await loop.handle({ type: "thread.resume", threadId: "th_2", providerThread: { provider: "codex", id: "c2" }, settings, developerInstructions: "" });
      const run = loop.handle(start("th_1", "tu_1"));
      await new Promise((r) => setTimeout(r, 5));
      await loop.handle({ type: "tool.result", callId: "tu_1_c2", result: { ok: true, text: "done" } });
      await run;
    })();
    await answer;
    for (const event of events) expect(agentEventSchema.safeParse(event).success, JSON.stringify(event)).toBe(true);
    for (const command of [
      start("th_1", "tu_1"),
      { type: "thread.resume", threadId: "t", providerThread: { provider: "claude", id: "s" }, settings, developerInstructions: "" } as AgentCommand,
    ]) expect(agentCommandSchema.safeParse(command).success).toBe(true);
    expect(JSON.stringify(events)).not.toMatch(/codexThreadId|codexTurnId/);
    // a command that still names a provider in a field of its own is not the contract
    expect(agentCommandSchema.safeParse({ type: "thread.resume", threadId: "t", codexThreadId: "x", settings, developerInstructions: "" }).success).toBe(false);
  });

  it("refuses a second turn on the same conversation while one runs, in words, and finishes it as failed", async () => {
    let release!: () => void;
    const { loop, events } = setup([[{ wait: new Promise<void>((resolve) => { release = resolve; }) }]]);
    const first = loop.handle(start("th_1", "tu_1"));
    await loop.handle(start("th_1", "tu_2"));
    expect(events.find((e) => e.type === "error")).toMatchObject({ turnId: "tu_2", willRetry: false });
    expect(events.find((e) => e.type === "turn.completed" && e.turnId === "tu_2")).toMatchObject({ status: "failed" });
    release();
    await first;
    expect(events.find((e) => e.type === "turn.completed" && e.turnId === "tu_1")).toMatchObject({ status: "completed" });
  });

  it("refuses a second turn on the same house from another conversation", async () => {
    let release!: () => void;
    const { loop, events } = setup([[{ wait: new Promise<void>((resolve) => { release = resolve; }) }], [{ say: "ok" }]]);
    const first = loop.handle(start("th_1", "tu_1", "house_a"));
    await loop.handle(start("th_2", "tu_2", "house_a"));
    expect(events.find((e) => e.type === "turn.completed" && e.turnId === "tu_2")).toMatchObject({ status: "failed" });
    // another house is free to work
    await loop.handle(start("th_3", "tu_3", "house_b"));
    expect(events.find((e) => e.type === "turn.completed" && e.turnId === "tu_3")).toMatchObject({ status: "completed" });
    release();
    await first;
  });

  it("runs a turn.start that arrives twice once", async () => {
    let release!: () => void;
    const { loop, adapter } = setup([[{ wait: new Promise<void>((resolve) => { release = resolve; }) }]]);
    const first = loop.handle(start("th_1", "tu_1"));
    await loop.handle(start("th_1", "tu_1"));
    release();
    await first;
    expect(adapter.seen.filter((c) => c.type === "turn.start")).toHaveLength(1);
  });

  it("puts the house a turn works on on its turn.started and its tool calls", async () => {
    const { loop, events } = setup([[{ tool: "house_info" }]]);
    const run = loop.handle(start("th_1", "tu_1", "house_a"));
    await new Promise((r) => setTimeout(r, 5));
    await loop.handle({ type: "tool.result", callId: "tu_1_c1", result: { ok: true, text: "ok" } });
    await run;
    expect(events.find((e) => e.type === "turn.started")).toMatchObject({ houseId: "house_a" });
    expect(events.find((e) => e.type === "tool.call")).toMatchObject({ houseId: "house_a", tool: "house_info" });
  });
});

describe("stopping", () => {
  it("drops a turn.start that arrives after its stop (the window sent the prompt and the stop in a breath)", async () => {
    const { loop, adapter, events } = setup();
    expect(await loop.interruptTurn("th_1", "tu_1")).toBe(true);
    expect(events.find((e) => e.type === "turn.completed")).toMatchObject({ turnId: "tu_1", status: "interrupted" });
    await loop.handle(start("th_1", "tu_1"));
    expect(adapter.seen.filter((c) => c.type === "turn.start")).toHaveLength(0);
    // and only that one: the same conversation can start another turn
    await loop.handle(start("th_1", "tu_2"));
    expect(adapter.seen.filter((c) => c.type === "turn.start")).toHaveLength(1);
  });

  it("stops a running turn through its adapter, and the turn ends interrupted", async () => {
    let release!: () => void;
    const { loop, events } = setup([[{ wait: new Promise<void>((resolve) => { release = resolve; }) }, { say: "never said" }]]);
    const run = loop.handle(start("th_1", "tu_1"));
    await new Promise((r) => setTimeout(r, 5));
    await loop.interruptTurn("th_1", "tu_1");
    release();
    await run;
    const completed = events.filter((e) => e.type === "turn.completed");
    expect(completed).toHaveLength(1);
    expect(completed[0]).toMatchObject({ status: "interrupted" });
    expect(events.some((e) => e.type === "item.completed")).toBe(false);
    expect(loop.hasActiveTurn()).toBe(false);
  });

  it("stops every running turn", async () => {
    let release!: () => void;
    const { loop } = setup([[{ wait: new Promise<void>((resolve) => { release = resolve; }) }]]);
    const run = loop.handle(start("th_1", "tu_1"));
    await new Promise((r) => setTimeout(r, 5));
    expect(await loop.interruptActiveTurns()).toBe(true);
    release();
    await run;
    expect(await loop.interruptActiveTurns()).toBe(false);
  });
});

describe("house tools", () => {
  it("wait for the window's answer and hand it to the provider", async () => {
    const { loop, adapter } = setup([[{ tool: "house_info" }]]);
    const run = loop.handle(start("th_1", "tu_1"));
    await new Promise((r) => setTimeout(r, 5));
    expect([...loop.pendingTools.keys()]).toEqual(["tu_1_c1"]);
    await loop.handle({ type: "tool.result", callId: "tu_1_c1", result: { ok: true, text: "3 rooms" } });
    await run;
    expect(adapter.toolResults).toEqual([{ tool: "house_info", ok: true, text: "3 rooms" }]);
    expect(loop.pendingTools.size).toBe(0);
  });

  it("tell the provider the window did not answer, after the time allowed", async () => {
    const { loop, adapter } = setup([[{ tool: "house_info" }]]);
    await loop.handle(start("th_1", "tu_1"));
    expect(adapter.toolResults).toEqual([{ tool: "house_info", ok: false, text: "Hearth did not answer in time" }]);
  });

  it("are all answered when the loop stops, so nothing hangs on them", async () => {
    const { loop, adapter } = setup([[{ tool: "house_info" }]]);
    const run = loop.handle(start("th_1", "tu_1"));
    await new Promise((r) => setTimeout(r, 5));
    loop.stop();
    await run;
    expect(adapter.toolResults[0]).toMatchObject({ ok: false, text: "Hearth is stopping." });
  });
});

describe("adapters", () => {
  it("are asked in order until one takes the command", async () => {
    const quiet = new ScriptedAdapter({ id: "quiet", takes: () => false });
    const loud = new ScriptedAdapter({ id: "loud" });
    const loop = new TurnSupervisor({ adapters: [quiet, loud] });
    await loop.handle({ type: "thread.start", threadId: "th_1", settings, developerInstructions: "" });
    expect(quiet.seen).toHaveLength(0);
    expect(loud.seen).toHaveLength(1);
  });

  it("report what they can do, and the loop does not need their name to act on it", () => {
    const caps = new ScriptedAdapter().capabilities();
    expect(caps.turns.supportsInterrupt).toBe(true);
    expect(caps.turns.terminalStatusQuality).toBe("strong");
  });
});

describe("the journal, through the loop", () => {
  it("puts each journaled event's place on the event itself, which is what a window keeps as its cursor", async () => {
    const { loop, events } = setup([[{ say: "ok" }]]);
    await loop.handle({ type: "thread.start", threadId: "th_1", settings, developerInstructions: "" });
    await loop.handle(start("th_1", "tu_1"));
    const stamped = events.filter((e) => e.journalSeq !== undefined).map((e) => e.journalSeq);
    expect(stamped).toEqual([1, 2, 3, 4, 5]);
    expect(events.find((e) => e.type === "item.delta")?.journalSeq).toBeUndefined();
  });

  it("answers a window's read with what came after its cursor", async () => {
    const { loop } = setup([[{ say: "ok" }]]);
    await loop.handle({ type: "thread.start", threadId: "th_1", settings, developerInstructions: "" });
    await loop.handle(start("th_1", "tu_1"));
    const page = await loop.readJournal("th_1", { epoch: loop.journal.epochOf("th_1")!, seq: 2 });
    expect(page.entries.map((e) => e.seq)).toEqual([3, 4, 5]);
    expect(page).toMatchObject({ lastSeq: 5, more: false });
  });

  it("ends a turn the journal leaves open when nothing is running it (the app was closed on it), and says so once", async () => {
    // the first run of the app: a turn starts, and the app closes before it ends
    const shared = new Journal();
    const first = new TurnSupervisor({ journal: shared, adapters: [new ScriptedAdapter({ scripts: [[{ wait: new Promise(() => undefined) }]] })] });
    void first.handle(start("th_1", "tu_1"));
    await new Promise((r) => setTimeout(r, 5));
    // the next run: a window reads the conversation
    const { events, onEvent } = collect();
    const next = new TurnSupervisor({ journal: shared, adapters: [new ScriptedAdapter()], onEvent });
    const page = await next.readJournal("th_1", 0);
    expect(page.entries.at(-1)!.event).toMatchObject({ type: "turn.completed", turnId: "tu_1", status: "interrupted", error: { code: "closed" } });
    expect(events.filter((e) => e.type === "turn.completed")).toHaveLength(1);
    expect(await next.readJournal("th_1", 0)).toMatchObject({ lastSeq: page.lastSeq }); // not ended twice
  });

  it("leaves a turn that is running alone", async () => {
    let release!: () => void;
    const { loop } = setup([[{ wait: new Promise<void>((resolve) => { release = resolve; }) }]]);
    const run = loop.handle(start("th_1", "tu_1"));
    await new Promise((r) => setTimeout(r, 5));
    const page = await loop.readJournal("th_1", 0);
    expect(page.entries.map((e) => e.event.type)).toEqual(["turn.started"]);
    release();
    await run;
  });
});

describe("commands for one conversation, with a journal that is kept", () => {
  it("are taken in the order they came, however long the first one's journal takes to get ready", async () => {
    const slow: JournalStore = {
      write: () => undefined,
      lastSeq: () => new Promise<number>((resolve) => setTimeout(() => resolve(0), 30)),
      epoch: () => null,
      read: () => [],
    };
    const adapter = new ScriptedAdapter();
    const loop = new TurnSupervisor({ journal: new Journal({ store: slow }), adapters: [adapter] });
    await Promise.all([
      loop.handle({ type: "thread.start", threadId: "th_1", settings, developerInstructions: "" }),
      loop.handle(start("th_1", "tu_1")),
      loop.handle({ type: "turn.interrupt", threadId: "th_1", turnId: "tu_1" }),
    ]);
    expect(adapter.seen.map((c) => c.type)).toEqual(["thread.start", "turn.start", "turn.interrupt"]);
  });
});

describe("a conversation the journal let go of from memory, with a store that answers later", () => {
  function kvStore() {
    const data = new Map<string, unknown>();
    return new KvJournalStore({
      get: async <T>(key: string) => (data.has(key) ? (structuredClone(data.get(key)) as T) : undefined),
      set: async (key, value) => { await Promise.resolve(); data.set(key, structuredClone(value)); },
      del: async (key) => { data.delete(key); },
    });
  }

  it("is opened again before it is written to: its numbering and epoch go on, and nothing stored is lost", async () => {
    const store = kvStore();
    let now = 0;
    const journal = new Journal({ store, now: () => now, idleMs: 1000 });
    const adapter = new ScriptedAdapter({ scripts: [[{ say: "one" }], [{ say: "two" }]] });
    const { events, onEvent } = collect();
    const loop = new TurnSupervisor({ journal, adapters: [adapter], onEvent });
    await loop.handle({ type: "thread.start", threadId: "th_a", settings, developerInstructions: "" });
    await loop.handle(start("th_a", "tu_1"));
    const epoch = journal.epochOf("th_a")!;
    const before = journal.lastSeq("th_a");
    expect(before).toBeGreaterThan(3);
    await store.lastSeq("th_a"); // the writes are done

    // ten minutes later another conversation is written to, and this one is let go of
    now = 600_000;
    await loop.handle({ type: "thread.start", threadId: "th_b", settings, developerInstructions: "" });
    expect(journal.resident("th_a")).toBe(false);

    // a new turn on the conversation that was let go of
    await loop.handle(start("th_a", "tu_2"));
    await store.lastSeq("th_a");
    expect(journal.epochOf("th_a")).toBe(epoch);
    const all = await journal.readAll("th_a");
    expect(all.map((e) => e.seq)).toEqual(Array.from({ length: all.length }, (_, i) => i + 1));
    expect(all.length).toBeGreaterThan(before + 3);
    expect(all.filter((e) => e.event.type === "turn.started").map((e) => (e.event as { turnId: string }).turnId)).toEqual(["tu_1", "tu_2"]);
    // and the windows heard the new turn's events with places that follow the old ones
    const heard = events.filter((e) => e.type !== "item.delta" && "turnId" in e && e.turnId === "tu_2").map((e) => e.journalSeq);
    expect(heard.every((seq) => typeof seq === "number" && seq > before)).toBe(true);
    expect(events.find((e) => e.type === "turn.completed" && e.turnId === "tu_2")).toBeTruthy();
  });

  it("delivers events made while it is being opened again in the order they were made, once", async () => {
    const store = kvStore();
    let now = 0;
    const journal = new Journal({ store, now: () => now, idleMs: 1000 });
    const { events, onEvent } = collect();
    const loop = new TurnSupervisor({ journal, adapters: [], onEvent });
    loop.emit({ type: "thread.title", threadId: "th_a", title: "one" });
    await store.lastSeq("th_a");
    now = 600_000;
    loop.emit({ type: "thread.title", threadId: "th_b", title: "x" }); // lets th_a go
    expect(journal.resident("th_a")).toBe(false);
    loop.emit({ type: "thread.title", threadId: "th_a", title: "two" });
    loop.emit({ type: "thread.title", threadId: "th_a", title: "three" });
    await new Promise((r) => setTimeout(r, 20));
    const titles = events.filter((e) => e.type === "thread.title" && e.threadId === "th_a");
    expect(titles.map((e) => (e as { title: string }).title)).toEqual(["one", "two", "three"]);
    expect(titles.map((e) => e.journalSeq)).toEqual([1, 2, 3]);
  });
});

describe("a conversation the person deleted", () => {
  it("has its journal deleted, and begins again under a new epoch if it is written to later", async () => {
    const { loop, events } = setup([[{ say: "ok" }]]);
    await loop.handle({ type: "thread.start", threadId: "th_1", settings, developerInstructions: "" });
    await loop.handle(start("th_1", "tu_1"));
    const first = loop.journal.epochOf("th_1");
    expect(loop.journal.lastSeq("th_1")).toBeGreaterThan(0);
    await loop.handle({ type: "journal.forget", threadId: "th_1" });
    expect(loop.journal.lastSeq("th_1")).toBe(0);
    expect(loop.journal.threadIds()).not.toContain("th_1");
    expect(events.filter((e) => e.type === "journal.entries")).toEqual([]); // nothing sent for it
    await loop.handle({ type: "thread.start", threadId: "th_1", settings, developerInstructions: "" });
    expect(loop.journal.epochOf("th_1")).not.toBe(first);
  });

  it("is not forgotten while a turn runs on it", async () => {
    let release!: () => void;
    const { loop } = setup([[{ wait: new Promise<void>((resolve) => { release = resolve; }) }]]);
    const run = loop.handle(start("th_1", "tu_1"));
    await new Promise((r) => setTimeout(r, 5));
    await loop.handle({ type: "journal.forget", threadId: "th_1" });
    expect(loop.journal.lastSeq("th_1")).toBeGreaterThan(0);
    release();
    await run;
  });

  it("is told to the store too: nothing of it is kept on disk", async () => {
    const kept = new Map<string, unknown[]>();
    const store: JournalStore = {
      write: (id, entries) => { kept.set(id, [...(kept.get(id) ?? []), ...entries]); },
      lastSeq: () => 0, epoch: () => null, read: () => [],
      remove: (id) => { kept.delete(id); },
    };
    const loop = new TurnSupervisor({ journal: new Journal({ store }), adapters: [new ScriptedAdapter()] });
    await loop.handle(start("th_1", "tu_1"));
    expect(kept.get("th_1")?.length).toBeGreaterThan(0);
    await loop.handle({ type: "journal.forget", threadId: "th_1" });
    expect(kept.has("th_1")).toBe(false);
  });
});

describe("house tools run where the house is kept", () => {
  function withRunner(runner: HouseToolRunner, scripts: ScriptStep[][]) {
    const adapter = new ScriptedAdapter({ scripts });
    const { events, onEvent } = collect();
    const loop = new TurnSupervisor({ adapters: [adapter], onEvent, toolTimeoutMs: 40, houseTools: runner });
    return { adapter, events, loop };
  }

  it("answers a call of a turn the runner holds itself: no window is asked, and the journal keeps what it did", async () => {
    const seen: string[] = [];
    const runner: HouseToolRunner = {
      run: (event) => {
        seen.push(`${event.turnId}:${event.tool}:${event.houseId}`);
        return Promise.resolve({ ok: true, text: "3 rooms" });
      },
      ended: () => undefined,
    };
    const { loop, adapter, events } = withRunner(runner, [[{ tool: "house_info" }]]);
    await loop.handle({ type: "thread.start", threadId: "th_1", settings, developerInstructions: "" });
    await loop.handle(start("th_1", "tu_1", "house_a"));
    expect(seen).toEqual(["tu_1:house_info:house_a"]);
    expect(adapter.toolResults).toEqual([{ tool: "house_info", ok: true, text: "3 rooms" }]);
    expect(events.some((e) => e.type === "tool.call")).toBe(false);
    expect(loop.pendingTools.size).toBe(0);
    const done = events.find((e) => e.type === "item.completed" && e.item.type === "toolCall");
    expect(done).toMatchObject({ item: { type: "toolCall", tool: "house_info", status: "done", result: { ok: true, text: "3 rooms" } } });
    const journaled = (await loop.journal.read("th_1")).entries.map((e) => e.event.type);
    expect(journaled).toContain("item.completed");
    expect(journaled).not.toContain("tool.call");
  });

  it("refuses a call for a turn the runner does not hold", async () => {
    const { loop, adapter, events } = withRunner({ run: () => null, ended: () => undefined }, [[{ tool: "house_info" }]]);
    await loop.handle(start("th_1", "tu_1"));
    expect(events.some((event) => event.type === "tool.call")).toBe(false);
    expect(loop.pendingTools.size).toBe(0);
    expect(adapter.toolResults).toEqual([{ tool: "house_info", ok: false, text: "This design pass is not available on that house." }]);
  });

  it("tells the provider a call failed where the runner could not run it, and does not hang", async () => {
    const { loop, adapter } = withRunner({ run: () => Promise.reject(new Error("boom")), ended: () => undefined }, [[{ tool: "house_info" }]]);
    await loop.handle(start("th_1", "tu_1"));
    expect(adapter.toolResults).toEqual([{ tool: "house_info", ok: false, text: "That action could not be done." }]);
  });

  it("tells the runner how a turn ended, before any window hears it", async () => {
    const order: string[] = [];
    const runner: HouseToolRunner = { run: () => null, ended: (turnId, status) => order.push(`ended ${turnId} ${status}`) };
    const adapter = new ScriptedAdapter({ scripts: [[{ say: "Done." }]] });
    const loop = new TurnSupervisor({ adapters: [adapter], houseTools: runner, onEvent: (event) => order.push(event.type) });
    await loop.handle(start("th_1", "tu_1"));
    expect(order.slice(-2)).toEqual(["ended tu_1 completed", "turn.completed"]);
  });

  it("gives the runner a signal that is aborted when the time allowed runs out, before the AI is told, and not when the call finished in time", async () => {
    const signals: AbortSignal[] = [];
    const told: boolean[] = [];
    const never: HouseToolRunner = {
      run: (_event, signal) => { signals.push(signal); return new Promise(() => undefined); },
      ended: () => undefined,
    };
    const slow = withRunner(never, [[{ tool: "house_info" }]]);
    await slow.loop.handle(start("th_1", "tu_1"));
    expect(signals[0]!.aborted).toBe(true);
    expect(slow.adapter.toolResults).toEqual([{ tool: "house_info", ok: false, text: "Hearth did not answer in time" }]);
    // a runner that answers in time is never aborted
    const quick: HouseToolRunner = { run: (_event, signal) => { signals.push(signal); signal.addEventListener("abort", () => told.push(true)); return Promise.resolve({ ok: true, text: "fine" }); }, ended: () => undefined };
    const fast = withRunner(quick, [[{ tool: "house_info" }]]);
    await fast.loop.handle(start("th_2", "tu_2"));
    await new Promise((r) => setTimeout(r, 60));
    expect(signals[1]!.aborted).toBe(false);
    expect(told).toEqual([]);
  });

  it("goes on when the runner cannot be told the turn ended", async () => {
    const { loop, events } = withRunner({ run: () => null, ended: () => { throw new Error("gone"); } }, [[{ say: "Done." }]]);
    await loop.handle(start("th_1", "tu_1"));
    expect(events.at(-1)).toMatchObject({ type: "turn.completed", status: "completed" });
  });
});

describe("a request that was cut off, and the next one on the house (review of #189)", () => {
  function withRunner(runner: HouseToolRunner, scripts: ScriptStep[][]) {
    const adapter = new ScriptedAdapter({ scripts });
    const { events, onEvent } = collect();
    const loop = new TurnSupervisor({ adapters: [adapter], onEvent, toolTimeoutMs: 40, houseTools: runner });
    return { adapter, events, loop };
  }

  it("R5: the chat says in plain words that the changes of a stopped request were set aside, at the moment the host accepts the next turn", async () => {
    const asked: Array<[string, string | undefined]> = [];
    const runner: HouseToolRunner = {
      run: () => null,
      started: (turnId, houseId) => { asked.push([turnId, houseId]); return "The unfinished changes from the stopped request were set aside."; },
      ended: () => undefined,
    };
    const adapter = new ScriptedAdapter({ scripts: [[{ say: "Done." }]] });
    const { events, onEvent } = collect();
    const loop = new TurnSupervisor({ adapters: [adapter], houseTools: runner, onEvent });
    await loop.handle({ type: "thread.start", threadId: "th_1", settings, developerInstructions: "" });
    await loop.handle(start("th_1", "tu_1", "house_a"));
    expect(asked).toEqual([["tu_1", "house_a"]]);
    const note = events.findIndex((e) => e.type === "item.completed" && e.item.type === "agentMessage" && e.item.text.startsWith("The unfinished changes"));
    const began = events.findIndex((e) => e.type === "turn.started");
    expect(began).toBeGreaterThanOrEqual(0);
    expect(note).toBeGreaterThan(began);
    expect(events.find((e) => e.type === "item.completed" && e.item.type === "agentMessage" && e.item.text.startsWith("The unfinished changes"))).toMatchObject({ turnId: "tu_1", threadId: "th_1" });
    // said once, for this turn
    expect(events.filter((e) => e.type === "item.completed" && e.item.type === "agentMessage" && e.item.text.startsWith("The unfinished changes"))).toHaveLength(1);
  });

  it("R5: says nothing when nothing was set aside, and goes on when the house cannot be asked", async () => {
    const quiet: HouseToolRunner = { run: () => null, started: () => null, ended: () => undefined };
    const a = withRunner(quiet, [[{ say: "Done." }]]);
    await a.loop.handle(start("th_1", "tu_1", "house_a"));
    expect(a.events.some((e) => e.type === "item.completed" && e.item.type === "agentMessage" && /set aside/.test(e.item.text))).toBe(false);
    const broken: HouseToolRunner = { run: () => null, started: () => { throw new Error("gone"); }, ended: () => undefined };
    const b = withRunner(broken, [[{ say: "Done." }]]);
    await b.loop.handle(start("th_2", "tu_2", "house_a"));
    expect(b.events.at(-1)).toMatchObject({ type: "turn.completed", status: "completed" });
  });

  it("R5: the notice that Hearth was closed on a request says the changes so far are shown but not added, and that the next request starts from the house as it is", async () => {
    const { loop, events } = setup([[{ say: "x" }]]);
    const store = new Map<string, string>();
    void store;
    const journal = loop.journal;
    await journal.open("th_dead");
    journal.append({ type: "turn.started", threadId: "th_dead", turnId: "tu_dead", atMs: 1 });
    await loop.closeDeadTurns("th_dead");
    const closed = events.find((e) => e.type === "turn.completed" && e.turnId === "tu_dead");
    expect(closed).toMatchObject({ status: "interrupted", error: { code: "closed", message: expect.stringContaining("not added to the house") } });
    expect(closed && closed.type === "turn.completed" && closed.error?.message).toContain("next request starts from the house as it is");
    expect(closed && closed.type === "turn.completed" && closed.error?.message).not.toContain("Nothing it was doing was kept");
  });
});
