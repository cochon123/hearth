import { describe, expect, it } from "vitest";
import type { AgentEvent, ThreadId } from "@/agent/contracts";
import {
  clearHearthThreadStorage,
  createIdbLog,
  IDB_LOG_CHUNK_SIZE,
  indexKey,
  logChunkKey,
  logKey,
  logMetaKey,
  type PersistKv,
} from "./persist";
import { applyIndexEvent } from "./thread-index";

function trackingKv() {
  const map = new Map<string, unknown>();
  const stats = {
    gets: 0,
    sets: 0,
    getKeys: [] as string[],
    setKeys: [] as string[],
    payloads: [] as Array<{ key: string; length: number }>,
  };
  const kv: PersistKv & { stats: typeof stats; map: Map<string, unknown> } = {
    stats,
    map,
    async get<T>(key: string) {
      stats.gets += 1;
      stats.getKeys.push(key);
      return map.get(key) as T | undefined;
    },
    async set(key: string, value: unknown) {
      stats.sets += 1;
      stats.setKeys.push(key);
      const length = Array.isArray(value) ? value.length : 1;
      stats.payloads.push({ key, length });
      map.set(key, value);
    },
    async del(key: string) {
      map.delete(key);
    },
    async keys() {
      return [...map.keys()];
    },
  };
  return kv;
}

function turnStarted(n: number): AgentEvent {
  return {
    type: "turn.started",
    threadId: "th_one",
    turnId: `tu_${n}`,
    providerTurn: { provider: "codex", id: `cx_${n}` },
    atMs: n,
  };
}

function delta(n: number): AgentEvent {
  return {
    type: "item.delta",
    threadId: "th_one",
    turnId: "tu_stream",
    itemId: "asst_1",
    stream: "text",
    delta: `tok${n}`,
  };
}

describe("createIdbLog incremental persist", () => {
  it("does not persist token deltas or rewrite the thread index on them", async () => {
    const kv = trackingKv();
    const log = createIdbLog("house-a", kv);
    await log.append("th_one" as ThreadId, [turnStarted(1)]);
    const setsAfterTurn = kv.stats.setKeys.filter((key) => key === indexKey("house-a")).length;
    const getsAfterTurn = kv.stats.gets;

    for (let i = 0; i < 250; i += 1) {
      await log.append("th_one" as ThreadId, [delta(i)]);
    }

    expect(kv.stats.gets).toBe(getsAfterTurn);
    expect(kv.stats.setKeys.filter((key) => key === indexKey("house-a")).length).toBe(setsAfterTurn);

    const rows = await log.readAll("th_one" as ThreadId);
    expect(rows.some((row) => row.event.type === "item.delta")).toBe(false);
    expect(rows).toHaveLength(1);
  });

  it("appends by rewriting only the last chunk, not the whole log", async () => {
    const kv = trackingKv();
    const log = createIdbLog("house-b", kv);
    const thread = "th_one" as ThreadId;

    for (let i = 1; i <= IDB_LOG_CHUNK_SIZE + 8; i += 1) {
      await log.append(thread, [turnStarted(i)]);
    }

    const chunkPayloads = kv.stats.payloads.filter((row) => row.key.includes(".c"));
    expect(chunkPayloads.length).toBeGreaterThan(0);
    expect(Math.max(...chunkPayloads.map((row) => row.length))).toBeLessThanOrEqual(IDB_LOG_CHUNK_SIZE);

    const lastChunk = kv.map.get(logChunkKey("house-b", thread, 1));
    expect(Array.isArray(lastChunk)).toBe(true);
    expect((lastChunk as unknown[]).length).toBe(8);

    const firstChunk = kv.map.get(logChunkKey("house-b", thread, 0));
    expect((firstChunk as unknown[]).length).toBe(IDB_LOG_CHUNK_SIZE);

    const meta = kv.map.get(logMetaKey("house-b", thread)) as { count: number; chunks: number };
    expect(meta.count).toBe(IDB_LOG_CHUNK_SIZE + 8);
    expect(meta.chunks).toBe(2);

    const rows = await log.readAll(thread);
    expect(rows).toHaveLength(IDB_LOG_CHUNK_SIZE + 8);
  });

  it("does not reread the log on each append after the first", async () => {
    const kv = trackingKv();
    const log = createIdbLog("house-c", kv);
    await log.append("th_one" as ThreadId, [turnStarted(1)]);
    const getsAfterFirst = kv.stats.gets;
    for (let i = 2; i <= 40; i += 1) {
      await log.append("th_one" as ThreadId, [turnStarted(i)]);
    }
    expect(kv.stats.gets).toBe(getsAfterFirst);
  });

  it("remove drops the log, the index entry, and the caches", async () => {
    const kv = trackingKv();
    const log = createIdbLog("house-d", kv);
    await log.append("th_one" as ThreadId, [turnStarted(1)]);
    expect(await log.list!()).toEqual(["th_one"]);
    await log.remove!("th_one" as ThreadId);
    expect(await log.list!()).toEqual([]);
    expect(await log.readAll("th_one" as ThreadId)).toEqual([]);
    // A later append for another thread must not resurrect the deleted one
    // from the log's cached index.
    const second = { ...turnStarted(2), threadId: "th_two" } as AgentEvent;
    await log.append("th_two" as ThreadId, [second]);
    expect(await log.list!()).toEqual(["th_two"]);
  });
});

describe("applyIndexEvent ignores deltas", () => {
  it("keeps the same index array identity across token deltas", () => {
    let entries = applyIndexEvent([], turnStarted(1));
    const first = entries;
    for (let i = 0; i < 50; i += 1) {
      entries = applyIndexEvent(entries, delta(i));
    }
    expect(entries).toBe(first);
    expect(entries[0]?.turnCount).toBe(1);
  });
});

describe("clearHearthThreadStorage", () => {
  it("deletes conversation logs and leaves unrelated keys", async () => {
    const kv = trackingKv();
    await kv.set(indexKey("house_1"), [{ threadId: "th_one" }]);
    await kv.set(logKey("house_1", "th_one" as ThreadId), []);
    await kv.set("other.app", 1);
    await clearHearthThreadStorage(kv);
    expect(kv.map.has(indexKey("house_1"))).toBe(false);
    expect(kv.map.has(logKey("house_1", "th_one" as ThreadId))).toBe(false);
    expect(kv.map.get("other.app")).toBe(1);
  });
});
