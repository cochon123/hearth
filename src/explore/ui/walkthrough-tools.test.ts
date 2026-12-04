import { afterEach, describe, expect, it } from "vitest";
import type { VisitBuilding } from "@hearth/scene";
import { useExploreStore } from "../store";
import {
  applyWalkthroughClick,
  cancelOpenTape,
  hitToPlanPoint,
  notesMessage,
  placeNote,
  snapTape,
  tapeLengthMm,
  tapeMeasure,
  WALK_MEASURE_PREFIX,
  WALK_NOTE_PREFIX,
} from "./walkthrough-tools";

/** The building as the walkthrough reads it, with the one room these tests stand in (the tools read where things are and what rooms are called, nothing more). */
function house() {
  const room = { id: "room", levelId: "ground", name: "Living room", roomType: "living", polygon: [{ x: -5000, y: -5000 }, { x: 5000, y: -5000 }, { x: 5000, y: 5000 }, { x: -5000, y: 5000 }], holes: [], areaMm2: 1e8, ceilingMm: 3000 };
  return {
    levels: [{ id: "ground", storey: "ground", name: "Ground", order: 0, elevationMm: 0, heightMm: 3000, ceilingMm: 3000 }],
    rooms: [room],
    thingOf: (id: string) => (id === "room" ? { id, kind: "room", catalogue: "living", system: null, name: "Living room", levelId: "ground" } : undefined),
  } as unknown as VisitBuilding;
}

const hit = {
  elementId: "room",
  surface: "floor" as const,
  layer: "floor" as const,
  point: [1.2, 1.6, 0.4] as [number, number, number],
  distanceM: 2,
};

afterEach(() => {
  useExploreStore.getState().resetVisit();
});

describe("walkthrough tools", () => {
  it("turns a click into plan millimetres on that storey", () => {
    const point = hitToPlanPoint(house(), hit, "ground");
    expect(point).toEqual({ x: 1200, y: 400, heightMm: 1600, levelId: "ground" });
  });

  it("leaves selection alone when no tool is armed", () => {
    expect(applyWalkthroughClick(house(), hit)).toBe(false);
    expect(useExploreStore.getState().annotations).toEqual([]);
  });

  it("takes two clicks to leave a measurement and never selects", () => {
    const model = house();
    useExploreStore.setState({ tool: "measure", picked: hit });
    expect(applyWalkthroughClick(model, { ...hit, normal: [0, 1, 0] })).toBe(true);
    expect(useExploreStore.getState().picked).toBeNull();
    expect(useExploreStore.getState().measureFrom).toMatchObject({ point: [1.2, 1.6, 0.4] });
    expect(useExploreStore.getState().annotations).toEqual([]);
    const second = { ...hit, point: [2.2, 1.6, 0.4] as [number, number, number], normal: [0, 1, 0] as [number, number, number] };
    expect(applyWalkthroughClick(model, second)).toBe(true);
    const [line] = useExploreStore.getState().annotations;
    expect(line).toMatchObject({ type: "measure" });
    expect(line?.id.startsWith(WALK_MEASURE_PREFIX)).toBe(true);
    if (line?.type === "measure") {
      expect(line.to.x - line.from.x).toBeCloseTo(1000, 0);
      expect(line.to.y).toBeCloseTo(line.from.y, 0);
    }
    expect(useExploreStore.getState().measureFrom).toBeNull();
    expect(useExploreStore.getState().picked).toBeNull();
    expect(useExploreStore.getState().tool).toBe("measure");
  });

  it("takes back an open tape without putting the tape away", () => {
    useExploreStore.setState({ tool: "measure" });
    expect(cancelOpenTape()).toBe(false);
    useExploreStore.getState().setMeasureFrom(hit);
    expect(cancelOpenTape()).toBe(true);
    expect(useExploreStore.getState().measureFrom).toBeNull();
    expect(useExploreStore.getState().measureHover).toBeNull();
    expect(useExploreStore.getState().tool).toBe("measure");
  });

  it("pins a note in the room and says it in plain words", () => {
    const model = house();
    useExploreStore.setState({ tool: "note" });
    expect(applyWalkthroughClick(model, hit)).toBe(true);
    const at = useExploreStore.getState().noteDraft;
    expect(at).toMatchObject({ x: 1200, y: 400, levelId: "ground" });
    expect(placeNote(model, at!, "  keep this wall  ")).toBe(true);
    expect(useExploreStore.getState().noteDraft).toBeNull();
    const [note] = useExploreStore.getState().annotations;
    expect(note).toMatchObject({ type: "label", text: "keep this wall" });
    expect(note?.id.startsWith(WALK_NOTE_PREFIX)).toBe(true);
    expect(notesMessage(model, useExploreStore.getState().annotations)).toBe(
      "While walking: Living room — keep this wall",
    );
  });

  it("keeps a floor tape on the floor, and leaves wall-to-floor in space", () => {
    const floor = { elementId: "room", point: [0, 0, 0] as [number, number, number], distanceM: 1, normal: [0, 1, 0] as [number, number, number] };
    const along = { elementId: "room", point: [2, 0.4, 0] as [number, number, number], distanceM: 1, normal: [0, 1, 0] as [number, number, number] };
    const snapped = snapTape(floor, along);
    expect(snapped.point[1]).toBeCloseTo(0);
    expect(snapped.point[0]).toBeCloseTo(2);
    expect(tapeLengthMm(floor, along)).toBeCloseTo(2000);
    const wall = { elementId: "wall", point: [0, 1.2, 0] as [number, number, number], distanceM: 1, normal: [0, 0, 1] as [number, number, number] };
    expect(snapTape(floor, wall).point[1]).toBeCloseTo(1.2);
    const drawn = tapeMeasure(house(), floor, along, "tape");
    expect(drawn.from.heightMm).toBeCloseTo(0);
    expect(drawn.to.heightMm).toBeCloseTo(0);
    expect(drawn.from).toEqual(tapeMeasure(house(), floor, along, "preview").from);
    expect(drawn.to).toEqual(tapeMeasure(house(), floor, along, "preview").to);
  });

  it("names the real distance between facing walls, not a lifted one", () => {
    const left = { elementId: "wall", point: [0, 1.2, 0] as [number, number, number], distanceM: 1, normal: [0, 0, 1] as [number, number, number] };
    const right = { elementId: "wall", point: [0, 1.2, 3] as [number, number, number], distanceM: 1, normal: [0, 0, -1] as [number, number, number] };
    expect(tapeLengthMm(left, right)).toBeCloseTo(3000);
    const tape = tapeMeasure(house(), left, right, "tape");
    expect(tape.from.y).toBeCloseTo(0);
    expect(tape.to.y).toBeCloseTo(3000);
    expect(tape.from.heightMm).toBeCloseTo(1200);
    expect(tape.to.heightMm).toBeCloseTo(1200);
  });
});
