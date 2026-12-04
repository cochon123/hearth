import "@/editor/studio-ready.fixtures";
import "@hearth/checks";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import type { HouseModel } from "@/core/model/types";
import type { Issue } from "@/core/validation/types";
import { HouseService } from "@/service/house-service";
import { MemoryStorage } from "@/service/storage";
import { TurnRunner } from "@/service/turns";
import type { TurnHost } from "@/service/turn-port";
import type { HouseLink } from "./house-link";
import { setHouseLink } from "./house-link";
import { memoryHouseLink } from "./house-link-memory";
import { houseSync, useEditorStore } from "./store";
import { openServedTurn, resetServedTurnsForTests, revertServedTurn } from "./served-turns";

const session = new Map<string, string>();
Object.defineProperty(globalThis, "sessionStorage", {
  configurable: true,
  value: { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => void session.set(k, v), removeItem: (k: string) => void session.delete(k), clear: () => session.clear() },
});

const house = { ...buildSampleHouse(), id: "house-gate", name: "Start" };
const quiet = new AbortController().signal;
const call = (turnId: string, tool: string, args: unknown, callId = "c") => ({ type: "tool.call" as const, threadId: "th", turnId, callId, itemId: callId, tool, args, houseId: house.id });
const settle = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
const issue = (id: string): Issue => ({ id, code: id, severity: "error", message: id, elementIds: [], blocking: true }) as unknown as Issue;

let service: HouseService;
let link: HouseLink;

async function start() {
  // a finding that exists once the house is named "Together" and has a third storey: the turn (the name) and the person (the storey) make it between them
  const validate = (m: HouseModel): Issue[] => (/Together/.test(m.name) && m.levels.length > 2 ? [issue("together")] : []);
  service = new HouseService({ storage: new MemoryStorage(), host: "desktop", saveDelayMs: 0, turns: (host: TurnHost) => new TurnRunner(host, { validate }) });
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

describe("the window and the check of a turn", () => {
  beforeEach(async () => {
    session.clear();
    await start();
  });

  it("gives the turns a follow-up carried on the merge of the whole request, so that taking the request back from the first of them takes back all of it", async () => {
    expect(await openServedTurn("tu_h1", house.id, "Add floors")).toBe(true);
    await service.houseTools.run(call("tu_h1", "house_add_level", { name: "Attic", elevationMm: 5400, heightMm: 2400, order: 5 }), quiet);
    await settle();
    expect(service.turns!.handOver("tu_h1", "tu_h2")).toBe(true);
    await settle();
    await service.houseTools.run(call("tu_h2", "house_add_level", { name: "Roof terrace", elevationMm: 8400, heightMm: 2400, order: 6 }, "c2"), quiet);
    await settle();
    const levels = () => useEditorStore.getState().model.levels.map((l) => l.name);
    service.houseTools.ended("tu_h2", "completed");
    await vi.waitFor(() => expect(useEditorStore.getState().agentTurns["tu_h1"]?.merged).toBeDefined());
    const records = useEditorStore.getState().agentTurns;
    expect(records["tu_h2"]!.merged!.seqs.length).toBeGreaterThan(0);
    expect(records["tu_h1"]!.merged).toEqual(records["tu_h2"]!.merged);
    expect(levels()).toEqual(expect.arrayContaining(["Attic", "Roof terrace"]));
    // taken back from the first turn: both pieces of work go
    await revertServedTurn("tu_h1");
    expect(levels()).not.toContain("Attic");
    expect(levels()).not.toContain("Roof terrace");
  });
});
