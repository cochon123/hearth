import { showPreview, showPreviewStep } from "@/editor/turn-preview.fixtures";
/**
 * An AI turn works on a branch of the house's history (stage 5, plan D2), in the studio: the person keeps seeing and editing the main line, the turn's work is drawn over it as a preview, the turn merges
 * when it ends (stopping where the person changed what it touched), and a stopped or failed turn is thrown away. Real store, real history; the browser's storage is jsdom's.
 */
import "@/editor/studio-ready.fixtures";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { canUndo } from "@/core/commands/history";
import type { HouseModel } from "@/core/model/types";
import type { Command } from "@/core/commands/types";
import { clearHouseSnapshotsForTests, peekHouseSnapshot } from "./experience/project-cache";
import { loadLiveParts } from "./live-session";
import { useEditorStore } from "./store";
import { viewModelOf } from "./view-line";

const state = () => useEditorStore.getState();
const has = (m: HouseModel, id: string) => Boolean(m.elements[id]);

/** A house of four walls (9 m by 4 m) on the history, on screen. */
function startHouse(id: string): void {
  state().newHouse();
  clearHouseSnapshotsForTests();
  const level = state().model.levels[0]!.id;
  const corners = [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 4000 }, { x: 0, y: 4000 }];
  corners.forEach((p, i) => state().dispatch({ type: "architecture.addWall", payload: { id: `${id}-w${i}`, levelId: level, a: p, b: corners[(i + 1) % 4]! } }, `Wall ${i + 1}`));
  // a partition: two rooms, so that two edits in different rooms are not in the same place
  state().dispatch({ type: "architecture.addWall", payload: { id: `${id}-mid`, levelId: level, a: { x: 4500, y: 0 }, b: { x: 4500, y: 4000 } } }, "Partition");
  state().loadModel({ ...state().model, id } as HouseModel);
  levelOf[id] = state().model.levels[0]!.id;
}
const level = () => state().model.levels[0]!.id;
/** Another house on screen, the one that was on screen held in memory with its history. */
function switchTo(id: string): void {
  state().newHouse();
  state().loadModel({ ...state().model, id } as HouseModel);
  levelOf[id] = state().model.levels[0]!.id;
}
/** The commands name the level of the house they are for, as the AI's do: asked for while that house is on screen. */
const levelOf: Record<string, string> = {};
const door = (id: string, wall: string, offsetMm: number): Command => ({ type: "architecture.addDoor", payload: { id, levelId: levelOf[wall.split("-w")[0]!] ?? level(), wallId: wall, offsetMm, widthMm: 900 } });
const A = "turn-house-a";
const B = "turn-house-b";

describe("an AI turn on a branch of the house", () => {
  beforeAll(async () => {
    await loadLiveParts();
    window.matchMedia ??= ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as never;
  });
  beforeEach(() => {
    window.sessionStorage.clear();
    useEditorStore.setState({ agentTurns: {}, drawing: false, turnBranches: {}, turnLines: null, viewLine: "main", modelNotice: null });
  });
  afterEach(() => {
    useEditorStore.setState({ agentTurns: {}, drawing: false, turnBranches: {}, turnLines: null, viewLine: "main" });
  });

  it("the turn's work goes on its branch: the main line is untouched, the person's own undo is not the turn's, and the turn is drawn over the house as a preview", () => {
    startHouse(A);
    const main = state().live!;
    showPreview("t1", "Add a door", A);
    expect(state().turnBranches["t1"]).toBeDefined();
    const effect = showPreviewStep("t1", [door("ai-door", `${A}-w3`, 1000)]);
    expect(effect.addedIds).toContain("ai-door");
    // the main line: the same house, the same history
    expect(state().live).toBe(main);
    expect(has(state().model, "ai-door")).toBe(false);
    // what the person sees: the preview
    expect(state().turnLines?.houseId).toBe(A);
    expect(state().viewLine).toBe("preview");
    expect(has(viewModelOf(state()), "ai-door")).toBe(true);
    // the person cannot choose what is only on the branch
    state().select(["ai-door"]);
    expect(state().selection).toEqual([]);
    // nothing of the turn is on the person's undo stack
    expect(canUndo(state().history)).toBe(false);
  });

  it("switch house mid-turn and back: the preview is there again", () => {
    startHouse(A);
    showPreview("t1", "Add a door", A);
    showPreviewStep("t1", [door("ai-door", `${A}-w3`, 1000)]);
    const heldA = state().model;
    switchTo(B);
    expect(state().turnLines).toBeNull();
    state().loadModel(peekHouseSnapshot(A)?.model ?? heldA);
    expect(state().model.id).toBe(A);
    expect(state().turnLines?.houseId).toBe(A);
    expect(has(viewModelOf(state()), "ai-door")).toBe(true);
    expect(has(state().model, "ai-door")).toBe(false);
  });

});
