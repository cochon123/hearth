// A turn the house service runs, as the window sees it: its copy of the branch follows the service's steps, the service merges it, and a window that was reloaded builds the copy again.
import "@/editor/studio-ready.fixtures";
import "@/editor/checks";
import "@hearth/checks";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { HouseService } from "@/service/house-service";
import { MemoryStorage } from "@/service/storage";
import { TurnRunner } from "@/service/turns";
import type { StoredTurn, TurnHost, TurnStore } from "@/service/turn-port";
import { setHouseLink } from "./house-link";
import { memoryHouseLink } from "./house-link-memory";
import { houseSync, useEditorStore } from "./store";
import { getHouseLink } from "./house-link";
import { openStoredHouse } from "./houses";
import { z } from "zod";
import { createToolCatalog, type ToolCatalog } from "@/agent/tools/tool-catalog";
import { asCommand } from "@/agent/tools/mutate";
import { discardServedTurn, revertServedTurn, setScreenRunner, adoptServedTurns, isClaimed, isServedTurn, openServedTurn, resetServedTurnsForTests } from "./served-turns";

// (a tab's session storage: what keeps a turn this window began its own across a reload)
const session = new Map<string, string>();
Object.defineProperty(globalThis, "sessionStorage", {
  configurable: true,
  value: { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => void session.set(k, v), removeItem: (k: string) => void session.delete(k), clear: () => session.clear() },
});

const house = { ...buildSampleHouse(), id: "house-served", name: "Start" };
const quiet = new AbortController().signal;
const call = (turnId: string, tool: string, args: unknown, callId = "c") => ({ type: "tool.call" as const, threadId: "th", turnId, callId, itemId: callId, tool, args, houseId: house.id });

class MemoryTurnStore implements TurnStore {
  readonly kept = new Map<string, StoredTurn>();
  async write(turn: StoredTurn) { this.kept.set(turn.turn, structuredClone(turn)); }
  async remove(turn: string) { this.kept.delete(turn); }
  async list() { return [...this.kept.values()].map((t) => structuredClone(t)); }
}

let service: HouseService;
let turnStore: MemoryTurnStore;
const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

async function start(withTurns = true, tools?: ToolCatalog) {
  turnStore = new MemoryTurnStore();
  service = new HouseService({ storage: new MemoryStorage(), host: "desktop", saveDelayMs: 0, ...(withTurns ? { turns: (host: TurnHost) => new TurnRunner(host, tools ? { tools } : {}), turnStore } : {}) });
  houseSync.reset();
  resetServedTurnsForTests();
  // (the host said it offers no general actions: from the host, never from this window's environment)
  setHouseLink(memoryHouseLink(service));
  useEditorStore.setState({ agentTurns: {}, turnBranches: {}, drawing: false });
  useEditorStore.getState().loadModel(structuredClone(house));
  // (a house offered as an old-format one is made on the service by its first change)
  useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "Before" } } as never);
  await houseSync.flushAll();
  await settle();
}

const nameOf = () => useEditorStore.getState().model.name;
const branchOf = (turn: string) => useEditorStore.getState().turnBranches[turn];

describe("a window and a turn the service runs", () => {
  beforeEach(async () => {
    session.clear();
    await start();
  });

  it("opens the turn in the service, follows each step it makes, and has the merge when the AI is done", async () => {
    expect(await openServedTurn("tu_1", house.id, "Rename it")).toBe(true);
    expect(isServedTurn("tu_1")).toBe(true);
    expect(isClaimed("tu_1")).toBe(true);
    expect(service.turns!.has("tu_1")).toBe(true);
    expect(useEditorStore.getState().agentTurns["tu_1"]).toMatchObject({ open: true, modelId: house.id });

    // the AI's action runs in the service; this window's copy of the branch follows it, and the house itself is not touched
    expect((await service.houseTools.run(call("tu_1", "house_set_name", { name: "By the AI" }), quiet)!).ok).toBe(true);
    await settle();
    expect(branchOf("tu_1")!.turn.branch.model.name).toBe("By the AI");
    expect(branchOf("tu_1")!.preview.model.name).toBe("By the AI");
    expect(nameOf()).toBe("Before");
    expect(useEditorStore.getState().viewLine).toBe("preview");

    service.houseTools.ended("tu_1", "completed");
    await vi.waitFor(() => expect(branchOf("tu_1")).toBeUndefined());
    expect(nameOf()).toBe("By the AI");
    expect(branchOf("tu_1")).toBeUndefined();
    expect(useEditorStore.getState().agentTurns["tu_1"]).toMatchObject({ open: false, merged: { seqs: [expect.any(Number)] } });
    expect(useEditorStore.getState().viewLine).toBe("main");
    expect(isClaimed("tu_1")).toBe(false);
    // the person can take it back, as before: the merge is on the house's own history
    await revertServedTurn("tu_1");
    expect(nameOf()).toBe("Before");
  });

  it("throws the branch away on both sides when the turn is stopped", async () => {
    await openServedTurn("tu_2", house.id, "x");
    await service.houseTools.run(call("tu_2", "house_set_name", { name: "Dropped" }), quiet);
    await settle();
    service.houseTools.ended("tu_2", "interrupted");
    await vi.waitFor(() => expect(branchOf("tu_2")).toBeUndefined());
    expect(service.turns!.has("tu_2")).toBe(false);
    expect(branchOf("tu_2")).toBeUndefined();
    expect(nameOf()).toBe("Before");
    expect(useEditorStore.getState().agentTurns["tu_2"]).toMatchObject({ open: false });
  });

  it("ends the turn in the service when the window's store throws it away (a turn that never started)", async () => {
    await openServedTurn("tu_3", house.id, "x");
    discardServedTurn("tu_3");
    await settle();
    expect(service.turns!.has("tu_3")).toBe(false);
    expect(branchOf("tu_3")).toBeUndefined();
  });

  it("adds a finished pass over a conflict with the person's values kept, and the window ends the turn as merged", async () => {
    await openServedTurn("tu_4", house.id, "x");
    await service.houseTools.run(call("tu_4", "house_set_name", { name: "The AI's name" }), quiet);
    await settle();
    useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "The person's name" } } as never);
    await houseSync.flushAll();
    service.houseTools.ended("tu_4", "completed");
    await vi.waitFor(() => expect(useEditorStore.getState().agentTurns["tu_4"]).toMatchObject({ open: false }));
    await vi.waitFor(() => expect(branchOf("tu_4")).toBeUndefined());
    expect(useEditorStore.getState().agentTurns["tu_4"]?.mergeStop).toBeUndefined();
    expect(nameOf()).toBe("The person's name");
  });

  it("takes off the copy's last steps when the service gave an action up", async () => {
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
    await start(true, createToolCatalog([], { tools: [slow as never] }));
    await openServedTurn("tu_5", house.id, "x");
    await service.houseTools.run(call("tu_5", "house_set_name", { name: "Kept" }, "c1"), quiet);
    const gaveUp = new AbortController();
    const running = service.houseTools.run(call("tu_5", "house_slow_rename", {}, "c2"), gaveUp.signal)!;
    await settle();
    expect(branchOf("tu_5")!.turn.branch.model.name).toBe("Half done");
    expect(branchOf("tu_5")!.turn.log).toHaveLength(2);
    gaveUp.abort();
    await running;
    await settle();
    // this window's copy is back where the service's branch is, and what the action still tries to do afterwards is not on it
    expect(branchOf("tu_5")!.turn.log).toHaveLength(1);
    expect(branchOf("tu_5")!.turn.branch.model.name).toBe("Kept");
    release();
    await settle();
    expect(branchOf("tu_5")!.turn.branch.model.name).toBe("Kept");
    service.houseTools.ended("tu_5", "completed");
    await vi.waitFor(() => expect(branchOf("tu_5")).toBeUndefined());
    expect(nameOf()).toBe("Kept");
  });

  it("is built again, from the service, by a window that was reloaded while the AI worked, and a window that did not begin the turn only shows it", async () => {
    await openServedTurn("tu_6", house.id, "Rename it");
    await service.houseTools.run(call("tu_6", "house_set_name", { name: "Half way" }), quiet);
    await settle();
    // the window is reloaded: its copy is gone, and so is what it knew; its tab still remembers that it began the turn
    useEditorStore.setState({ turnBranches: {}, agentTurns: {} });
    await adoptServedTurns(house.id);
    expect(branchOf("tu_6")!.turn.branch.model.name).toBe("Half way");
    expect(useEditorStore.getState().agentTurns["tu_6"]).toMatchObject({ open: true, label: "Rename it" });
    expect(isClaimed("tu_6")).toBe(true);

    // another window: nothing marks the turn as its own
    resetServedTurnsForTests();
    session.clear();
    expect(isClaimed("tu_6")).toBe(false);
    // and it follows the rest of what happens, until the window that began the turn merges it
    await service.houseTools.run(call("tu_6", "house_set_name", { name: "Done" }, "c2"), quiet);
    await settle();
    expect(branchOf("tu_6")!.turn.branch.model.name).toBe("Done");
    service.houseTools.ended("tu_6", "completed");
    await vi.waitFor(() => expect(service.turns!.list()[0]?.ready).toBe(true));
    await service.turns!.merge("tu_6");
    await settle();
    expect(branchOf("tu_6")).toBeUndefined();
    expect(nameOf()).toBe("Done");
    expect(useEditorStore.getState().agentTurns["tu_6"]).toMatchObject({ open: false, merged: { seqs: expect.any(Array) } });
  });

  it("shows a branch the app was closed on, unmerged, as a turn that stopped", async () => {
    await openServedTurn("tu_7", house.id, "Rename it");
    await service.houseTools.run(call("tu_7", "house_set_name", { name: "Unfinished" }), quiet);
    await houseSync.flushAll();
    // the app is closed and opened again: a service on the same houses and the same kept turns, and a window with nothing
    const storage = (service as unknown as { storage: MemoryStorage }).storage;
    service = new HouseService({ storage, host: "desktop", saveDelayMs: 0, turns: (host: TurnHost) => new TurnRunner(host), turnStore });
    houseSync.reset();
    resetServedTurnsForTests();
      setHouseLink(memoryHouseLink(service));
    useEditorStore.setState({ agentTurns: {}, turnBranches: {} });
    useEditorStore.getState().loadModel(structuredClone(house));
    await houseSync.flushAll();
    await openStoredHouse(house.id);
    await adoptServedTurns(house.id);
    expect(branchOf("tu_7")!.turn.branch.model.name).toBe("Unfinished");
    expect(branchOf("tu_7")!.stop).toEqual({ code: "turn.interrupted", ids: [] });
    expect(useEditorStore.getState().agentTurns["tu_7"]).toMatchObject({ open: false, mergeStop: { code: "turn.interrupted" } });
    expect(nameOf()).not.toBe("Unfinished");
    // the next design pass on the house takes its place
    expect(await openServedTurn("tu_8", house.id, "Next")).toBe(true);
    // (not before the host has accepted the turn: until then the work is as it was, and a turn that is refused costs it nothing)
    expect(branchOf("tu_7")).toBeDefined();
    expect(turnStore.kept.has("tu_7")).toBe(true);
    expect(service.houseTools.started!("tu_8", house.id)).toBe("The unfinished changes from the stopped request were set aside.");
    await settle();
    expect(branchOf("tu_7")).toBeUndefined();
    expect(turnStore.kept.has("tu_7")).toBe(false);
  });

  it("refuses the turn where the house service does not run turns", async () => {
    await start(false);
    expect(await openServedTurn("tu_9", house.id, "x")).toBe(false);
    expect(isServedTurn("tu_9")).toBe(false);
  });

  it("answers the service's request for the screen with the studio's own executor, on this window's copy of the turn's branch", async () => {
    const seen: Array<{ turn: string; tool: string; args: unknown; branchName: string | undefined }> = [];
    await openServedTurn("tu_screen", house.id, "Look");
    setScreenRunner(async (turn, tool, args) => {
      seen.push({ turn, tool, args, branchName: branchOf(turn)?.turn.branch.model.name });
      return { ok: true, text: "a picture of the branch" };
    });
    await settle();
    await service.houseTools.run(call("tu_screen", "house_set_name", { name: "Drawn so far" }), quiet);
    const result = await service.houseTools.run(call("tu_screen", "editor_capture_plan", { level: "ground" }, "c2"), quiet)!;
    expect(result).toEqual({ ok: true, text: "a picture of the branch" });
    // the picture is of the turn's branch as the service has it, which this window's copy follows
    expect(seen).toEqual([{ turn: "tu_screen", tool: "editor_capture_plan", args: { level: "ground" }, branchName: "Drawn so far" }]);
    setScreenRunner(null);
    await settle();
    expect(await service.houseTools.run(call("tu_screen", "editor_capture_plan", {}, "c3"), quiet)!).toMatchObject({ ok: false, text: expect.stringContaining("not open on any screen") });
  });

  it("goes on being asked when the person switches to another house in the middle of the turn, and the turn lands on the house it was stamped with", async () => {
    const seen: string[] = [];
    await openServedTurn("tu_switch", house.id, "Look");
    setScreenRunner(async (turn, tool) => {
      seen.push(`${tool} while ${useEditorStore.getState().model.id} is on screen`);
      return { ok: false, text: "that house is not on screen" };
    });
    await service.houseTools.run(call("tu_switch", "house_set_name", { name: "By the AI" }), quiet);
    await settle();
    // the person opens another house
    const other = { ...buildSampleHouse(), id: "house-other", name: "Other" };
    useEditorStore.getState().loadModel(structuredClone(other));
    useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "Other, renamed" } } as never);
    await houseSync.flushAll();
    await settle();
    expect(useEditorStore.getState().model.id).toBe("house-other");
    // what the AI asks for the house that is no longer on screen goes to this window, which says what it cannot do
    const asked = await service.houseTools.run(call("tu_switch", "editor_capture_plan", {}, "c2"), quiet)!;
    expect(asked).toEqual({ ok: false, text: "that house is not on screen" });
    expect(seen).toEqual(["editor_capture_plan while house-other is on screen"]);
    // the AI's edits go on landing on its own house
    expect((await service.houseTools.run(call("tu_switch", "house_set_name", { name: "By the AI, later" }, "c3"), quiet)!).ok).toBe(true);
    await settle();
    expect(branchOf("tu_switch")!.turn.branch.model.name).toBe("By the AI, later");
    service.houseTools.ended("tu_switch", "completed");
    await vi.waitFor(() => expect(branchOf("tu_switch")).toBeUndefined());
    expect(useEditorStore.getState().model.name).toBe("Other, renamed");
    // the work is on the first house, whichever house is on screen
    const kept = await getHouseLink().request("open", { id: house.id });
    expect(kept!.text).toContain("By the AI, later");
    setScreenRunner(null);
  });
});
