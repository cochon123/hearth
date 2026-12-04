import { runTestAction, completeTestTurn } from "./turn-test-fixtures";
// What the review of #189 found, in the service: each of these failed on 6c0082ba.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { loadHouse } from "@hearth/compiler/testing";
import { asCommand } from "@/agent/tools/mutate";
import { createToolCatalog } from "@/agent/tools/tool-catalog";
import { HouseService } from "./house-service";
import { houseText, readHouseText } from "./house-text";
import { MemoryStorage } from "./storage";
import type { StoredTurn, TurnHost, TurnStore } from "./turn-port";
import { TurnRunner } from "./turns";

const HEADER = { id: "house_a", createdAt: "2026-11-18T09:00:00.000Z" };
const copyOf = () => ({ id: "house_a", name: "x", elements: {}, levels: [] }) as never;
const settle = (ms = 25) => new Promise((r) => setTimeout(r, ms));
const call = (turnId: string, tool: string, args: unknown, callId = "c") => ({ type: "tool.call" as const, threadId: "th", turnId, callId, itemId: callId, tool, args, houseId: "house_a" });
const quiet = new AbortController().signal;
const names = (text: string) => {
  const read = readHouseText(text);
  if (!read.ok) throw new Error(read.reason);
  return { name: read.history.head.name, levels: Object.values(read.history.head.storeys).map((l) => (l as { name?: string }).name) };
};

class LoggedStore implements TurnStore {
  readonly kept = new Map<string, StoredTurn>();
  readonly log: string[] = [];
  async write(turn: StoredTurn) { this.log.push(`write ${turn.turn}`); this.kept.set(turn.turn, structuredClone(turn)); }
  async remove(turn: string) { this.log.push(`remove ${turn}`); this.kept.delete(turn); }
  async list() { return [...this.kept.values()].map((t) => structuredClone(t)); }
}

/** A storage whose reads can be made to fail for a moment. */
class FlakyStorage extends MemoryStorage {
  failReads = 0;
  override async readHistory(id: string): Promise<string | null> {
    if (this.failReads > 0) {
      this.failReads -= 1;
      throw new Error("The file is busy.");
    }
    return super.readHistory(id);
  }
}

async function life(storage: MemoryStorage, turnStore: TurnStore, options: { tools?: ReturnType<typeof createToolCatalog>; first?: boolean } = {}) {
  const svc = new HouseService({
    storage,
    host: "daemon",
    saveDelayMs: 0,
    turns: (host: TurnHost) => new TurnRunner(host, options.tools ? { tools: options.tools } : {}),
    turnStore,
  });
  const w = svc.connect(() => undefined);
  if (options.first) {
    const history = loadHouse("slice");
    await w.request("create", { id: "house_a", name: history.head.name, text: houseText(HEADER, history), copy: copyOf(), origin: "scratch" });
  }
  return { svc, w };
}

describe("an action the host gives up or sends again", () => {
  it("R1a: is given up after the time the service allows, what it did is taken back, and what it still tries afterwards does not land", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const slow = {
      name: "house_slow_rename", namespace: "house", title: "Slow", description: "test", schema: z.object({}), mutates: true,
      run: async (ctx: { apply(c: never[], label: string): unknown }) => {
        ctx.apply([asCommand("house.setName", { name: "Half done" })] as never[], "first part");
        await gate;
        ctx.apply([asCommand("house.setName", { name: "All done" })] as never[], "second part");
        return { ok: true, text: "done" };
      },
    };
    const { svc, w } = await life(new MemoryStorage(), new LoggedStore(), { first: true, tools: createToolCatalog([], { tools: [slow as never] }) });
    await w.request("turnOpen", { turn: "tu_fwd", id: "house_a" });
    const t0 = Date.now();
    const result = await runTestAction(svc, { turn: "tu_fwd", tool: "house_slow_rename", args: {}, callId: "c1" }, AbortSignal.timeout(60));
    expect(result).toMatchObject({ ok: false, text: expect.stringContaining("Nothing of it was done") });
    expect(Date.now() - t0).toBeLessThan(2000);
    // the branch holds none of it, and the second part, released later, does not land
    expect((await w.request("turnList", { id: "house_a" }))[0]!.log).toEqual([]);
    release();
    await settle();
    expect((await w.request("turnList", { id: "house_a" }))[0]!.log).toEqual([]);
    expect(svc.turns!.has("tu_fwd")).toBe(true);
    await completeTestTurn(svc, "tu_fwd");
    expect((await w.request("turnMerge", { turn: "tu_fwd" })).ok).toBe(true);
    expect(names((await w.request("open", { id: "house_a" }))!.text).name).not.toMatch(/Half done|All done/);
  });

  it("R1b: is run once for one call id, however many times it is sent: the second answer is the first", async () => {
    const { svc, w } = await life(new MemoryStorage(), new LoggedStore(), { first: true });
    await w.request("turnOpen", { turn: "tu_once", id: "house_a" });
    const level = { name: "Annex", elevationMm: 5400, heightMm: 2400, order: 5 };
    const [one, two] = await Promise.all([
      runTestAction(svc, { turn: "tu_once", tool: "house_add_level", args: level, callId: "call_1" }),
      runTestAction(svc, { turn: "tu_once", tool: "house_add_level", args: level, callId: "call_1" }),
    ]);
    const later = await runTestAction(svc, { turn: "tu_once", tool: "house_add_level", args: level, callId: "call_1" });
    expect(one.ok).toBe(true);
    expect(two).toEqual(one);
    expect(later).toEqual(one);
    expect((await w.request("turnList", { id: "house_a" }))[0]!.log).toHaveLength(1);
    // another call id is another call
    await runTestAction(svc, { turn: "tu_once", tool: "house_add_level", args: { ...level, name: "Second", elevationMm: 8400, order: 6 }, callId: "call_2" });
    expect((await w.request("turnList", { id: "house_a" }))[0]!.log).toHaveLength(2);
  });

  it("R1b: the host's own call, sent again after a reconnect, is run once too", async () => {
    const { svc, w } = await life(new MemoryStorage(), new LoggedStore(), { first: true });
    await w.request("turnOpen", { turn: "tu_host", id: "house_a" });
    const level = { name: "Annex", elevationMm: 5400, heightMm: 2400, order: 5 };
    const first = await svc.houseTools.run(call("tu_host", "house_add_level", level, "mcp_1"), quiet)!;
    const again = await svc.houseTools.run(call("tu_host", "house_add_level", level, "mcp_1"), quiet)!;
    expect(again).toEqual(first);
    expect((await w.request("turnList", { id: "house_a" }))[0]!.log).toHaveLength(1);
  });
});

describe("the branch a quit left", () => {
  it("P3: is written under its new name before the old one is removed, when it is handed to a follow-up turn", async () => {
    const store = new LoggedStore();
    const { svc, w } = await life(new MemoryStorage(), store, { first: true });
    await w.request("turnOpen", { turn: "tu_from", id: "house_a" });
    await svc.houseTools.run(call("tu_from", "house_add_level", { name: "Carried", elevationMm: 5400, heightMm: 2400, order: 5 }), quiet);
    await svc.flush();
    store.log.length = 0;
    expect(svc.turns!.handOver("tu_from", "tu_to")).toBe(true);
    await settle();
    expect(store.log).toEqual(["write tu_to", "remove tu_from"]);
    expect([...store.kept.keys()]).toEqual(["tu_to"]);
  });

  it("P3: a house that cannot be read for a moment keeps its turn, which is built again with the next request; only a house that is gone takes it away", async () => {
    const storage = new FlakyStorage();
    const store = new LoggedStore();
    const one = await life(storage, store, { first: true });
    await one.w.request("turnOpen", { turn: "tu_keep", id: "house_a" });
    await one.svc.houseTools.run(call("tu_keep", "house_add_level", { name: "Kept", elevationMm: 5400, heightMm: 2400, order: 5 }), quiet);
    await one.svc.flush();
    const two = await life(storage, store);
    storage.failReads = 1;
    expect(await two.w.request("turnList", { id: "house_a" })).toEqual([]);
    // the passing error did not delete it
    expect(store.kept.has("tu_keep")).toBe(true);
    expect((await two.w.request("turnList", { id: "house_a" })).map((t) => t.turn)).toEqual(["tu_keep"]);
    // a house that is truly gone does take its turns
    const three = await life(new MemoryStorage(), store);
    expect(await three.w.request("turnList", {})).toEqual([]);
    expect(store.kept.has("tu_keep")).toBe(false);
  });

  it("P3: is built again before anything is thrown away or merged: the first request of a life can be a discard", async () => {
    const storage = new MemoryStorage();
    const store = new LoggedStore();
    const one = await life(storage, store, { first: true });
    await one.w.request("turnOpen", { turn: "tu_first", id: "house_a" });
    await one.svc.houseTools.run(call("tu_first", "house_add_level", { name: "Unmerged", elevationMm: 5400, heightMm: 2400, order: 5 }), quiet);
    await one.svc.flush();
    const two = await life(storage, store);
    expect(await two.w.request("turnDiscard", { turn: "tu_first" })).toBe(true);
    expect(store.kept.size).toBe(0);
    const three = await life(storage, store);
    expect(await three.w.request("turnMerge", { turn: "tu_first" })).toMatchObject({ ok: false, reason: "unknown-turn" });
  });

  it("R5: a branch a quit left is shown and not merged; it stays until the host has accepted the next turn on the house, and is then set aside with the chat told", async () => {
    const storage = new MemoryStorage();
    const store = new LoggedStore();
    const one = await life(storage, store, { first: true });
    await one.w.request("turnOpen", { turn: "tu_quit", id: "house_a" });
    await one.svc.houseTools.run(call("tu_quit", "house_add_level", { name: "Half", elevationMm: 5400, heightMm: 2400, order: 5 }), quiet);
    await one.svc.flush();
    const two = await life(storage, store);
    expect(await two.w.request("turnOpen", { turn: "tu_next", id: "house_a" })).toMatchObject({ ok: true });
    expect(store.kept.has("tu_quit")).toBe(true);
    expect(names((await two.w.request("open", { id: "house_a" }))!.text).levels).not.toContain("Half");
    expect(two.svc.houseTools.started!("tu_next", "house_a")).toBe("The unfinished changes from the stopped request were set aside.");
    await settle();
    expect(store.kept.has("tu_quit")).toBe(false);
  });
});
