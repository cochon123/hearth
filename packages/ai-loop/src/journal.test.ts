import { describe, expect, it } from "vitest";
import type { AgentEvent } from "./contract";
import { isJournaled, Journal, openTurnIds, type JournalEntry, type JournalStore } from "./journal";
import { KV_CHUNK_SIZE, KvJournalStore, type JournalKv } from "./kv-store";

const started = (threadId: string, turnId: string): AgentEvent => ({ type: "turn.started", threadId, turnId, atMs: 1 });
const done = (threadId: string, turnId: string): AgentEvent => ({ type: "turn.completed", threadId, turnId, status: "completed", durationMs: 1 });
const delta = (threadId: string, turnId: string): AgentEvent => ({ type: "item.delta", threadId, turnId, itemId: "i", stream: "text", delta: "x" });
const picture = (threadId: string, bytes: number, tag = "a"): AgentEvent => ({
  type: "item.started", threadId, turnId: "t", atMs: 1,
  item: { type: "userMessage", id: "u", parts: [{ type: "image", dataUrl: `data:image/png;base64,${tag.repeat(bytes)}`, name: "p.png", mime: "image/png", bytes }] },
});
const dataUrl = (e: JournalEntry) => ((e.event as Extract<AgentEvent, { type: "item.started" }>).item as { parts: { dataUrl: string }[] }).parts[0]!.dataUrl;

function memoryKv(): JournalKv & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  // a store hands back copies, as IndexedDB does
  return {
    data,
    get: async <T>(key: string) => (data.has(key) ? (structuredClone(data.get(key)) as T) : undefined),
    set: async (key, value) => { await Promise.resolve(); data.set(key, structuredClone(value)); },
    del: async (key) => { data.delete(key); },
  };
}

/** A store that is only memory, and answers at once like a file does. */
function syncStore(): JournalStore & { kept: Map<string, JournalEntry[]>; epochs: Map<string, string> } {
  const kept = new Map<string, JournalEntry[]>();
  const epochs = new Map<string, string>();
  return {
    kept, epochs,
    write: (id, entries, epoch) => { epochs.set(id, epoch); kept.set(id, [...(kept.get(id) ?? []), ...structuredClone(entries)]); },
    lastSeq: (id) => kept.get(id)?.at(-1)?.seq ?? 0,
    epoch: (id) => epochs.get(id) ?? null,
    read: (id, after, limit) => (kept.get(id) ?? []).filter((e) => e.seq > after).slice(0, limit),
    remove: (id) => { kept.delete(id); epochs.delete(id); },
  };
}

describe("the journal", () => {
  it("numbers each conversation's events from 1, in order, with no gaps", () => {
    const journal = new Journal({ now: () => 7 });
    expect(journal.append(started("a", "t1"))?.seq).toBe(1);
    expect(journal.append(started("b", "t2"))?.seq).toBe(1);
    expect(journal.append(done("a", "t1"))).toMatchObject({ seq: 2, atMs: 7 });
    expect(journal.lastSeq("a")).toBe(2);
    expect(journal.lastSeq("none")).toBe(0);
  });

  it("keeps the live-only events out: token deltas, the host's own events, answers to a read, and anything with no conversation", () => {
    const journal = new Journal();
    expect(journal.append(delta("a", "t1"))).toBeNull();
    expect(journal.append({ type: "host.auth.changed", authenticated: true, authMethod: "chatgpt" })).toBeNull();
    expect(journal.append({ type: "error", message: "no conversation", willRetry: false })).toBeNull();
    expect(journal.append({ type: "visual.review.completed", requestId: "r", problems: [] })).toBeNull();
    expect(journal.append({ type: "journal.entries", requestId: "r", threadId: "a", entries: [], epoch: null, lastSeq: 0, more: false, reset: false })).toBeNull();
    expect(journal.lastSeq("a")).toBe(0);
    expect(isJournaled(started("a", "t1"))).toBe(true);
  });

  it("reads what came after a cursor, a page at a time, which is how a window that came back catches up", async () => {
    const journal = new Journal();
    for (const event of [started("a", "t1"), done("a", "t1"), started("a", "t2"), done("a", "t2"), started("a", "t3")]) journal.append(event);
    const all = await journal.read("a");
    expect(all.entries.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(all).toMatchObject({ lastSeq: 5, more: false, reset: false });
    expect((await journal.read("a", { epoch: all.epoch!, seq: 3 })).entries.map((e) => e.event.type)).toEqual(["turn.completed", "turn.started"]);
    expect(await journal.read("a", { epoch: all.epoch!, seq: 5 })).toMatchObject({ entries: [], reset: false });
    const first = await journal.read("a", 0, 2);
    expect(first).toMatchObject({ more: true });
    expect(first.entries.map((e) => e.seq)).toEqual([1, 2]);
    const next = await journal.read("a", { epoch: first.epoch!, seq: 2 }, 2);
    expect(next.entries.map((e) => e.seq)).toEqual([3, 4]);
    expect((await journal.readAll("a")).map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
  });

  it("names the turns it leaves open", () => {
    const entries = [started("a", "t1"), done("a", "t1"), started("a", "t2"), started("a", "t3"), { type: "turn.discarded", threadId: "a", turnId: "t3", atMs: 1 } as AgentEvent]
      .map((event, index) => ({ seq: index + 1, atMs: 1, event }));
    expect(openTurnIds(entries)).toEqual(["t2"]);
  });
});

describe("a place in the journal belongs to one beginning of it", () => {
  it("tells a window whose place is from another life of the host to start over, and gives it all that is kept", async () => {
    const before = new Journal();
    for (let i = 0; i < 40; i++) before.append(started("a", `t${i}`));
    const window = { epoch: before.epochOf("a")!, seq: 40 };
    // the host restarts with no store: a new journal, which numbers the conversation from 1 again
    const after = new Journal();
    for (let i = 0; i < 12; i++) after.append(started("a", `n${i}`));
    const read = await after.read("a", window);
    expect(read.reset).toBe(true);
    expect(read.entries.map((e) => e.seq)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(read.epoch).toBe(after.epochOf("a"));
    expect(read.epoch).not.toBe(window.epoch);
    expect(await after.read("a", { epoch: read.epoch!, seq: 10 })).toMatchObject({ reset: false, entries: [{ seq: 11 }, { seq: 12 }] });
  });

  it("keeps every place valid across a restart when a store kept the journal, and goes on numbering", async () => {
    const store = syncStore();
    const before = new Journal({ store });
    for (let i = 0; i < 40; i++) before.append(started("a", `t${i}`));
    const window = { epoch: before.epochOf("a")!, seq: 40 };
    const after = new Journal({ store }); // a new life of the host over the same store
    expect(after.append(started("a", "n0"))?.seq).toBe(41);
    expect(after.epochOf("a")).toBe(window.epoch);
    expect(await after.read("a", window)).toMatchObject({ reset: false, entries: [{ seq: 41 }] });
  });

  it("says start over for a conversation the host does not have (at all, or no longer), whatever the window held", async () => {
    const journal = new Journal();
    expect(await journal.read("never", { epoch: "x", seq: 5 })).toEqual({ entries: [], epoch: null, lastSeq: 0, more: false, reset: true });
    expect(await journal.read("never", 0)).toMatchObject({ reset: false });
  });

  it("begins a conversation again under a new epoch after it was forgotten, in its store too", async () => {
    const store = syncStore();
    const journal = new Journal({ store });
    journal.append(started("a", "t1"));
    const first = journal.epochOf("a")!;
    await journal.forget("a");
    expect(store.kept.has("a")).toBe(false);
    expect(journal.append(started("a", "t2"))?.seq).toBe(1);
    expect(journal.epochOf("a")).not.toBe(first);
    expect((await journal.read("a", { epoch: first, seq: 1 })).reset).toBe(true);
  });

  it("does not say it covers a place that is past its end, from another epoch, or older than what it keeps", () => {
    const journal = new Journal({ memoryLimit: 2 });
    for (let i = 0; i < 4; i++) journal.append(started("a", `t${i}`));
    const epoch = journal.epochOf("a")!;
    expect(journal.covers("a", { epoch, seq: 2 })).toBe(true);
    expect(journal.covers("a", { epoch, seq: 4 })).toBe(true);
    expect(journal.covers("a", { epoch, seq: 1 })).toBe(false); // gone from memory
    expect(journal.covers("a", { epoch, seq: 5 })).toBe(false); // past the end
    expect(journal.covers("a", { epoch, seq: 99 })).toBe(false);
    expect(journal.covers("a", { epoch: "another", seq: 3 })).toBe(false);
    expect(journal.covers("unknown", 0)).toBe(false);
  });

  it("drops the oldest from memory past its limit, and reads them from its store", async () => {
    const store = syncStore();
    const journal = new Journal({ store, memoryLimit: 2 });
    for (let i = 0; i < 5; i++) journal.append(started("a", `t${i}`));
    expect((await journal.read("a", 0)).entries.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    const memoryOnly = new Journal({ memoryLimit: 2 });
    for (let i = 0; i < 5; i++) memoryOnly.append(started("a", `t${i}`));
    // with nothing but memory, what has gone is gone: the read begins where memory does
    expect((await memoryOnly.read("a", 0)).entries.map((e) => e.seq)).toEqual([4, 5]);
  });
});

describe("what the journal keeps in memory is bounded", () => {
  it("keeps a picture once, by reference, however many entries name it, and puts it back when it reads", async () => {
    const journal = new Journal();
    const first = picture("a", 100_000);
    const entry = journal.append(first)!;
    journal.append(picture("a", 100_000)); // the same picture again
    journal.append(picture("a", 100_000, "b")); // another
    expect(entry.event).toBe(first); // what the caller has is the event itself
    const read = (await journal.read("a")).entries;
    expect(dataUrl(read[0]!)).toBe(dataUrl({ seq: 0, atMs: 0, event: first }));
    expect(dataUrl(read[1]!)).toBe(dataUrl(read[0]!));
    expect(dataUrl(read[2]!)).not.toBe(dataUrl(read[0]!));
    const bytes = (journal as unknown as { threads: Map<string, { bytes: number }> }).threads.get("a")!.bytes;
    expect(bytes).toBeLessThan(10_000); // three 100 KB pictures are not 600 KB of entries
  });

  it("hands a store the entry with the picture by reference, never the bytes", () => {
    const store = syncStore();
    new Journal({ store }).append(picture("a", 100_000));
    expect(JSON.stringify(store.kept.get("a")).length).toBeLessThan(2_000);
  });

  it("reads a picture the limit has let go as its reference, not as nothing", async () => {
    const journal = new Journal({ pictureBytes: 150_000 });
    journal.append(picture("a", 100_000, "a"));
    journal.append(picture("a", 100_000, "b"));
    journal.append(picture("a", 100_000, "c"));
    const urls = (await journal.read("a")).entries.map(dataUrl);
    expect(urls[0]!.startsWith("hearth-picture:")).toBe(true);
    expect(urls[2]!.startsWith("data:image/png")).toBe(true);
  });

  it("lets go of the least recently used conversations past a limit, never one with a turn running, and the one being written", () => {
    const journal = new Journal({ maxThreads: 3 });
    journal.pinWhen((id) => id === "t0");
    for (let i = 0; i < 6; i++) journal.append(started(`t${i}`, "x"));
    expect(journal.threadIds()).toContain("t0");
    expect(journal.threadIds()).toContain("t5");
    expect(journal.threadIds().length).toBeLessThanOrEqual(3);
    expect(journal.threadIds()).not.toContain("t1");
  });

  it("lets go of a conversation nobody has written to or read for a long time, unless a turn is running on it", async () => {
    let now = 0;
    const journal = new Journal({ now: () => now, idleMs: 1000 });
    journal.pinWhen((id) => id === "busy");
    journal.append(started("quiet", "x"));
    journal.append(started("busy", "x"));
    now = 5000;
    journal.append(started("other", "x"));
    expect(journal.threadIds().sort()).toEqual(["busy", "other"]);
    now = 5500;
    await journal.read("other"); // a read is a use: it keeps a conversation
    now = 6200;
    journal.append(started("third", "x"));
    expect(journal.threadIds()).toContain("other");
  });

  it("holds a bounded number of bytes whatever is written", () => {
    const journal = new Journal({ maxBytes: 50_000, maxThreads: 100 });
    for (let i = 0; i < 40; i++) {
      journal.append({ type: "item.completed", threadId: `t${i}`, turnId: "x", atMs: 1, item: { type: "agentMessage", id: "m", text: "word ".repeat(2000) } });
    }
    const total = [...(journal as unknown as { threads: Map<string, { bytes: number }> }).threads.values()].reduce((n, t) => n + t.bytes, 0);
    expect(total).toBeLessThanOrEqual(50_000 + 40_000);
    expect(journal.threadIds()).toContain("t39");
  });

  it("a conversation let go of from memory is read back from the store, and goes on numbering where it was", async () => {
    const store = syncStore();
    const journal = new Journal({ store, maxThreads: 1 });
    journal.append(started("a", "t1"));
    journal.append(started("b", "t1")); // "a" goes
    expect(journal.threadIds()).toEqual(["b"]);
    expect((await journal.read("a")).entries.map((e) => e.seq)).toEqual([1]);
    expect(journal.append(started("a", "t2"))?.seq).toBe(2);
  });
});

describe("the journal and its store", () => {
  it("hands every entry to its store as it is appended, and a store that fails never stops the conversation", async () => {
    const store = syncStore();
    const journal = new Journal({ store });
    journal.append(started("a", "t1"));
    expect(store.kept.get("a")).toHaveLength(1);
    const broken = new Journal({ store: { ...store, write: () => { throw new Error("disk full"); } } });
    expect(broken.append(started("b", "t1"))?.seq).toBe(1);
    const rejecting = new Journal({ store: { ...store, write: () => Promise.reject(new Error("disk full")) } });
    expect(rejecting.append(started("c", "t1"))?.seq).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 0)); // no unhandled rejection
  });

  it("goes on numbering where an earlier run left off, with a store that answers at once", async () => {
    const store = syncStore();
    const first = new Journal({ store });
    first.append(started("a", "t1"));
    first.append(done("a", "t1"));
    const later = new Journal({ store });
    expect(later.append(started("a", "t2"))?.seq).toBe(3);
    expect((await later.read("a", { epoch: first.epochOf("a")!, seq: 1 })).entries.map((e) => e.seq)).toEqual([2, 3]);
  });

  it("goes on numbering where an earlier run left off, with a store that answers later, once opened", async () => {
    const kv = memoryKv();
    const first = new Journal({ store: new KvJournalStore(kv) });
    await first.open("a");
    first.append(started("a", "t1"));
    first.append(done("a", "t1"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    const later = new Journal({ store: new KvJournalStore(kv) });
    await later.open("a");
    expect(later.append(started("a", "t2"))?.seq).toBe(3);
    expect(later.epochOf("a")).toBe(first.epochOf("a"));
  });
});

describe("the journal over a key-value store", () => {
  it("keeps a conversation across chunks, in order, and reads from any cursor", async () => {
    const kv = memoryKv();
    const store = new KvJournalStore(kv);
    const count = KV_CHUNK_SIZE * 2 + 5;
    const journal = new Journal({ store, memoryLimit: 1 });
    await journal.open("a");
    for (let i = 0; i < count; i++) journal.append(started("a", `t${i}`));
    await store.lastSeq("a"); // waits for the writes
    expect(await store.lastSeq("a")).toBe(count);
    expect((await store.read("a", 0, 1000)).map((e) => e.seq)).toEqual(Array.from({ length: count }, (_, i) => i + 1));
    expect((await store.read("a", KV_CHUNK_SIZE - 1, 3)).map((e) => e.seq)).toEqual([KV_CHUNK_SIZE, KV_CHUNK_SIZE + 1, KV_CHUNK_SIZE + 2]);
    expect(await store.read("a", count, 10)).toEqual([]);
    expect((await journal.readAll("a")).length).toBe(count);
  });

  it("never doubles an entry that is written twice, keeps conversations apart, and drops a journal that has begun again", async () => {
    const kv = memoryKv();
    const store = new KvJournalStore(kv);
    const entry: JournalEntry = { seq: 1, atMs: 1, event: started("a", "t1") };
    await store.write("a", [entry], "e1");
    await store.write("a", [entry], "e1");
    await store.write("b", [{ ...entry, event: started("b", "t1") }], "e1");
    expect(await store.read("a", 0, 10)).toHaveLength(1);
    expect(await store.read("b", 0, 10)).toHaveLength(1);
    expect(await store.epoch("a")).toBe("e1");
    await store.write("a", [{ ...entry, event: started("a", "again") }], "e2");
    expect(await store.epoch("a")).toBe("e2");
    expect((await store.read("a", 0, 10)).map((e) => (e.event as { turnId: string }).turnId)).toEqual(["again"]);
    await store.remove("a");
    expect(await store.read("a", 0, 10)).toEqual([]);
    expect(await store.lastSeq("a")).toBe(0);
    expect(await store.epoch("a")).toBeNull();
    expect(await store.lastSeq("b")).toBe(1);
  });
});

describe("the journal's age limit and a deleted conversation", () => {
  it("sweeps the conversations a key-value store has not written to for long, and keeps the recent ones", async () => {
    const kv = memoryKv();
    (kv as JournalKv).keys = async () => [...kv.data.keys()];
    const store = new KvJournalStore(kv);
    const journal = new Journal({ store });
    await journal.open("old");
    await journal.open("recent");
    journal.append(started("old", "t1"));
    journal.append(started("recent", "t1"));
    await store.lastSeq("old");
    await store.lastSeq("recent");
    const day = 24 * 60 * 60 * 1000;
    const meta = kv.data.get("hearth.journal.old.meta") as { touchedAt: number };
    meta.touchedAt = Date.now() - 40 * day;
    expect(await journal.sweepOld(30 * day)).toBe(1);
    expect(await store.lastSeq("old")).toBe(0);
    expect(await store.lastSeq("recent")).toBe(1);
    expect([...kv.data.keys()].some((key) => key.startsWith("hearth.journal.old."))).toBe(false);
  });

  it("does not record, nor restart numbering for, a conversation a later-answering store has not been opened for (the loop opens it first)", async () => {
    const kv = memoryKv();
    const store = new KvJournalStore(kv);
    const journal = new Journal({ store });
    expect(journal.append(started("never-opened", "t1"))).toBeNull();
    expect(journal.resident("never-opened")).toBe(false);
    await journal.open("never-opened");
    expect(journal.append(started("never-opened", "t1"))?.seq).toBe(1);
  });

  it("says nothing was swept for a journal with no store, or a store that cannot list", async () => {
    expect(await new Journal().sweepOld(1)).toBe(0);
    expect(await new Journal({ store: new KvJournalStore(memoryKv()) }).sweepOld(1)).toBe(0);
  });
});
