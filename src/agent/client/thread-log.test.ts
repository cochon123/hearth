import { afterEach, describe, expect, it } from "vitest";
import type { AgentEvent } from "@/agent/contracts";
import {
  createMemoryLog,
  initialThreadWindow,
  olderThreadWindow,
  resetMemoryLogs,
} from "./thread-log";
import { INITIAL_THREAD_USER_TURN_LIMIT, OLDER_THREAD_PAGE_USER_TURN_LIMIT } from "./constants";

function turn(n: number): AgentEvent {
  return {
    type: "turn.started",
    threadId: "th_one",
    turnId: `tu_${n}`,
    providerTurn: { provider: "codex", id: `cx_${n}` },
    atMs: n * 10,
  };
}

describe("thread log pagination", () => {
  it("keeps the last 10 user turns at first, then pages 20 earlier", () => {
    const events = Array.from({ length: 35 }, (_, i) => turn(i + 1));
    const initial = initialThreadWindow(events);
    expect(initial.hasEarlier).toBe(true);
    const firstVisible = events.slice(initial.startIndex);
    expect(firstVisible).toHaveLength(INITIAL_THREAD_USER_TURN_LIMIT);
    expect(firstVisible[0]).toMatchObject({ turnId: "tu_26" });
    const older = olderThreadWindow(events, initial.startIndex);
    expect(older.startIndex).toBe(35 - INITIAL_THREAD_USER_TURN_LIMIT - OLDER_THREAD_PAGE_USER_TURN_LIMIT);
    expect(older.hasEarlier).toBe(true);
  });
});

describe("memory log", () => {
  afterEach(() => resetMemoryLogs());

  it("appends with sequence numbers and lists the thread", async () => {
    const store = createMemoryLog("house-a");
    for (let i = 1; i <= 5; i++) await store.append("th_one", [turn(i)]);
    const all = await store.readAll("th_one");
    expect(all.map((line) => line.seq)).toEqual([1, 2, 3, 4, 5]);
    expect((await store.readAfter?.("th_one", 3))?.map((line) => line.seq)).toEqual([4, 5]);
    expect(await store.list?.()).toContain("th_one");
  });
});
