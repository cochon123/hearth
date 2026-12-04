// What the review of #189 found, as the window sees it: each of these failed on 6c0082ba.
import "@/editor/studio-ready.fixtures";
import "@/editor/checks";
import "@hearth/checks";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { HouseService } from "@/service/house-service";
import { MemoryStorage } from "@/service/storage";
import { TurnRunner } from "@/service/turns";
import type { StoredTurn, TurnHost, TurnStore } from "@/service/turn-port";
import type { HouseLink } from "./house-link";
import { setHouseLink } from "./house-link";
import { memoryHouseLink } from "./house-link-memory";
import { houseSync, useEditorStore } from "./store";
import { adoptServedTurns, openServedTurn, resetServedTurnsForTests } from "./served-turns";

const session = new Map<string, string>();
Object.defineProperty(globalThis, "sessionStorage", {
  configurable: true,
  value: { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => void session.set(k, v), removeItem: (k: string) => void session.delete(k), clear: () => session.clear() },
});

const house = { ...buildSampleHouse(), id: "house-review", name: "Start" };
const quiet = new AbortController().signal;
const call = (turnId: string, tool: string, args: unknown, callId = "c") => ({ type: "tool.call" as const, threadId: "th", turnId, callId, itemId: callId, tool, args, houseId: house.id });
const settle = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

class MemoryTurnStore implements TurnStore {
  readonly kept = new Map<string, StoredTurn>();
  async write(turn: StoredTurn) { this.kept.set(turn.turn, structuredClone(turn)); }
  async remove(turn: string) { this.kept.delete(turn); }
  async list() { return [...this.kept.values()].map((t) => structuredClone(t)); }
}

let service: HouseService;
let link: HouseLink;

async function start() {
  service = new HouseService({ storage: new MemoryStorage(), host: "desktop", saveDelayMs: 0, turns: (host: TurnHost) => new TurnRunner(host), turnStore: new MemoryTurnStore() });
  houseSync.reset();
  resetServedTurnsForTests();
  link = memoryHouseLink(service);
  setHouseLink(link);
  useEditorStore.setState({ agentTurns: {}, turnBranches: {}, drawing: false });
  useEditorStore.getState().loadModel(structuredClone(house));
  useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "Before" } } as never);
  await houseSync.flushAll();
  await settle();
}

const nameOf = () => useEditorStore.getState().model.name;
const kept = async () => (await link.request("open", { id: house.id }))!.text;

describe("review of #189", () => {
  beforeEach(async () => {
    session.clear();
    await start();
  });

  it("R2: a finished turn whose window went away is merged, once, by the window that holds the house, and not by the service", async () => {
    // "tab A" begins the turn on its own connection and goes away; this window is "tab B", which only watches
    const a = service.connect(() => undefined);
    expect((await a.request("turnOpen", { turn: "tu_a", id: house.id, label: "Rename it" })).ok).toBe(true);
    await service.houseTools.run(call("tu_a", "house_set_name", { name: "By the AI" }), quiet);
    await settle();
    expect(useEditorStore.getState().turnBranches["tu_a"]?.served).toBe(true);
    service.houseTools.ended("tu_a", "completed");
    await settle();
    // the window that began it is still there: this one leaves the turn to it
    expect(service.turns!.has("tu_a")).toBe(true);
    expect(nameOf()).toBe("Before");
    a.close();
    await settle(150);
    // it is gone: the window that holds the house takes the turn, and merges it
    expect(service.turns!.has("tu_a")).toBe(false);
    expect(nameOf()).toBe("By the AI");
    expect(useEditorStore.getState().agentTurns["tu_a"]).toMatchObject({ open: false, merged: { seqs: [expect.any(Number)] } });
    expect(useEditorStore.getState().turnBranches["tu_a"]).toBeUndefined();
  });

  it("R2b: a merge that finds the turn merged already (another window first) is recorded as merged, never as thrown away", async () => {
    expect(await openServedTurn("tu_b", house.id, "Rename it")).toBe(true);
    await service.houseTools.run(call("tu_b", "house_set_name", { name: "First come" }), quiet);
    await settle();
    // A second window reacts to readiness immediately, before this replica's
    // asynchronous merge request reaches the service.
    let first;
    const other = service.connect((event) => {
      if (event.type === "turn.ready" && event.turn === "tu_b") {
        first = other.request("turnMerge", { turn: event.turn });
      }
    });
    await other.request("watch", { id: house.id });
    service.houseTools.ended("tu_b", "completed");
    await vi.waitFor(() => expect(useEditorStore.getState().turnBranches["tu_b"]).toBeUndefined());
    expect(await first).toMatchObject({ ok: true });
    other.close();
    expect(useEditorStore.getState().agentTurns["tu_b"]).toMatchObject({ open: false, merged: { seqs: expect.any(Array) } });
    expect(nameOf()).toBe("First come");
  });

  it("R3: the person's edits that were not sent yet reach the service before the merge, so a clash is seen and their values stay", async () => {
    expect(await openServedTurn("tu_c", house.id, "Rename it")).toBe(true);
    await service.houseTools.run(call("tu_c", "house_set_name", { name: "The AI's name" }), quiet);
    await settle();
    // the person renames the house, and the edit has not left this window
    useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "The person's name" } } as never);
    expect(houseSync.holdsUnsent(house.id)).toBe(true);
    service.houseTools.ended("tu_c", "completed");
    await vi.waitFor(() => expect(useEditorStore.getState().agentTurns["tu_c"]).toMatchObject({ open: false, merged: { seqs: expect.any(Array) } }));
    expect(nameOf()).toBe("The person's name");
    expect(await kept()).toContain("The person's name");
    expect(useEditorStore.getState().agentTurns["tu_c"]?.mergeStop).toBeUndefined();
  });

  it("R3b: a window that holds edits it cannot send does not ask for the merge, and the turn stays ready", async () => {
    expect(await openServedTurn("tu_d", house.id, "Rename it")).toBe(true);
    await service.houseTools.run(call("tu_d", "house_add_level", { name: "Attic", elevationMm: 5400, heightMm: 2400, order: 5 }), quiet);
    await settle();
    const asked: string[] = [];
    const request = link.request.bind(link);
    const fault = vi.spyOn(link, "request").mockImplementation(async (op, args) => {
      asked.push(op);
      if (op === "append") throw new Error("The house service is not reachable.");
      return request(op, args);
    });
    try {
      useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "Typed while away" } } as never);
      service.houseTools.ended("tu_d", "completed");
      await vi.waitFor(() => expect(service.turns!.list(house.id)[0]?.ready).toBe(true));
      await adoptServedTurns(house.id);
      await settle();
      expect(asked).not.toContain("turnMerge");
      expect(service.turns!.has("tu_d")).toBe(true);
    } finally {
      fault.mockRestore();
    }
    await houseSync.flushAll();
    await adoptServedTurns(house.id);
    await vi.waitFor(() => expect(useEditorStore.getState().turnBranches["tu_d"]).toBeUndefined());
    expect(nameOf()).toBe("Typed while away");
  });




  it("P3: a list of the service's fetched before a merge cannot bring the merged turn back", async () => {
    expect(await openServedTurn("tu_h", house.id, "x")).toBe(true);
    await service.houseTools.run(call("tu_h", "house_set_name", { name: "Merged" }), quiet);
    await settle();
    const stale = await link.request("turnList", { id: house.id });
    expect(stale.map((t) => t.turn)).toEqual(["tu_h"]);
    service.houseTools.ended("tu_h", "completed");
    await vi.waitFor(() => expect(useEditorStore.getState().turnBranches["tu_h"]).toBeUndefined());
    await settle();
    expect(useEditorStore.getState().turnBranches["tu_h"]).toBeUndefined();
    // the answer to a list asked for before the merge arrives now
    setHouseLink({ ...link, host: () => link.host(), request: async (op, args) => (op === "turnList" ? stale : link.request(op, args)), onEvent: (l) => link.onEvent(l), onStatus: (l) => link.onStatus(l), watch: (id) => link.watch(id), unwatch: (id) => link.unwatch(id), answerAsks: () => undefined, offerScreen: () => undefined, close: () => undefined } as HouseLink);
    await adoptServedTurns(house.id);
    expect(useEditorStore.getState().turnBranches["tu_h"]).toBeUndefined();
    expect(useEditorStore.getState().agentTurns["tu_h"]).toMatchObject({ open: false });
  });
});
