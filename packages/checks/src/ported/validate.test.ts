import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import { importHouse } from "@hearth/model/adapter";
import type { HouseModel } from "@/core/model/types";
import { validateArchitecture } from "./helpers";
import { createEmptyHouse } from "@/core/samples/empty";
import { roomAreaMm2 } from "@/core/model/queries";
import { isRoom } from "@/core/model/guards";
import { parseHouseModel } from "@/core/model/schema";
import { createSampleHouse } from "@/core/samples/two-storey";
import { mm2ToM2 } from "@/core/geometry/units";

const reduce = createReduce(architectureCommands);

function houseWithWall() {
  const empty = createEmptyHouse();
  const levelId = empty.levels[0]!.id;
  const withWall = reduce(empty, {
    type: "architecture.addWall",
    payload: {
      id: "wall_1",
      levelId,
      a: { x: 0, y: 0 },
      b: { x: 3000, y: 0 },
    },
  });
  return { model: withWall, levelId };
}

/**
 * What the new model does with an opening the old check flagged: it does not hold it. A door wider than its wall, a window that runs off its wall, two openings on the same stretch of wall:
 * the importer says which opening it left out and why (`opening.dropped`), so the building never has the state, and there is no finding to make. The old check's findings
 * (`arch.opening.wider`, `arch.opening.outside`, `arch.window.overlap`, `arch.door.overlap`, `arch.opening.overlap`) were about states a building cannot be in.
 */
function leftOut(model: HouseModel): { at: string; why: string }[] {
  const imported = importHouse(model);
  expect(imported.ok).toBe(true);
  return imported.ok ? imported.history.losses.filter((l) => l.code === "opening.dropped").map((l) => ({ at: l.at.replace(/^elements\//, ""), why: l.detail ?? "" })) : [];
}

describe("architecture validation", () => {
  it.each([
    { windowWidth: 1250, excessive: false },
    { windowWidth: 1251, excessive: true },
  ])("checks combined door/window widths at the 75% boundary ($windowWidth mm window)", ({ windowWidth, excessive }) => {
    const { model, levelId } = houseWithWall();
    const withDoor = reduce(model, {
      type: "architecture.addDoor",
      payload: { id: "door", levelId, wallId: "wall_1", offsetMm: 0, widthMm: 1000 },
    });
    const withWindow = reduce(withDoor, {
      type: "architecture.addWindow",
      payload: { id: "window", levelId, wallId: "wall_1", offsetMm: 1000, widthMm: windowWidth },
    });
    const otherWall = reduce(withWindow, {
      type: "architecture.addWall",
      payload: { id: "wall_2", levelId, a: { x: 0, y: 4000 }, b: { x: 3000, y: 4000 } },
    });
    const next = reduce(otherWall, {
      type: "architecture.addWindow",
      payload: { id: "other_window", levelId, wallId: "wall_2", offsetMm: 1000, widthMm: 1000 },
    });
    const issue = validateArchitecture(next).find((i) => i.id === "arch.wall.openings.wall_1");
    expect(Boolean(issue)).toBe(excessive);
    if (excessive) expect(issue?.elementIds).toEqual(["wall_1", "door", "window"]);
  });

  it("does not hold a door wider than its host wall: the importer leaves it out and says why", () => {
    const { model, levelId } = houseWithWall();
    const next = reduce(model, {
      type: "architecture.addDoor",
      payload: { id: "door_wide", levelId, wallId: "wall_1", offsetMm: 0, widthMm: 4000 },
    });
    expect(leftOut(next).map((l) => l.at)).toEqual(["door_wide"]);
    expect(leftOut(next)[0]!.why).toContain("does not fit its wall");
  });

  it("moves a window that sits outside its host wall onto the wall, and says so", () => {
    const { model, levelId } = houseWithWall();
    const next = reduce(model, {
      type: "architecture.addWindow",
      payload: { id: "win_out", levelId, wallId: "wall_1", offsetMm: 2500, widthMm: 1200 },
    });
    const imported = importHouse(next);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.history.losses.filter((l) => l.code === "opening.clamped").map((l) => l.at)).toEqual(["elements/win_out"]);
    expect(validateArchitecture(next).some((i) => i.id.includes("arch.opening.outside"))).toBe(false);
  });

  it("does not hold two windows that overlap on the same wall: the second is left out", () => {
    const { model, levelId } = houseWithWall();
    const one = reduce(model, {
      type: "architecture.addWindow",
      payload: { id: "w1", levelId, wallId: "wall_1", offsetMm: 200, widthMm: 1000 },
    });
    const two = reduce(one, {
      type: "architecture.addWindow",
      payload: { id: "w2", levelId, wallId: "wall_1", offsetMm: 800, widthMm: 1000 },
    });
    expect(leftOut(two).map((l) => l.at)).toEqual(["w2"]);
    expect(leftOut(two)[0]!.why).toContain("overlaps another opening");
  });

  it("does not hold a window drawn inside a door opening: the window is left out", () => {
    const { model, levelId } = houseWithWall();
    const one = reduce(model, {
      type: "architecture.addDoor",
      payload: { id: "d1", levelId, wallId: "wall_1", offsetMm: 200, widthMm: 900 },
    });
    const two = reduce(one, {
      type: "architecture.addWindow",
      payload: { id: "w1", levelId, wallId: "wall_1", offsetMm: 500, widthMm: 900 },
    });
    expect(leftOut(two).map((l) => l.at)).toEqual(["w1"]);
  });

  it("warns about a window starting at the wall corner", () => {
    const { model, levelId } = houseWithWall();
    const next = reduce(model, {
      type: "architecture.addWindow",
      payload: { id: "wc", levelId, wallId: "wall_1", offsetMm: 100, widthMm: 1000 },
    });
    const issues = validateArchitecture(next);
    expect(issues.some((i) => i.id === "arch.window.corner.wc")).toBe(true);
  });

  it("accepts two windows that only touch at an edge", () => {
    const { model, levelId } = houseWithWall();
    const one = reduce(model, {
      type: "architecture.addWindow",
      payload: { id: "w1", levelId, wallId: "wall_1", offsetMm: 300, widthMm: 1000 },
    });
    const two = reduce(one, {
      type: "architecture.addWindow",
      payload: { id: "w2", levelId, wallId: "wall_1", offsetMm: 1300, widthMm: 1000 },
    });
    const issues = validateArchitecture(two);
    expect(issues.some((i) => i.id.includes("arch.window.overlap"))).toBe(false);
  });

  it("stays quiet for a window clear of corners and overlaps", () => {
    const { model, levelId } = houseWithWall();
    const next = reduce(model, {
      type: "architecture.addWindow",
      payload: { id: "wok", levelId, wallId: "wall_1", offsetMm: 1000, widthMm: 1000 },
    });
    const issues = validateArchitecture(next);
    expect(issues.some((i) => i.id.includes("overlap") || i.id.includes("arch.window.corner"))).toBe(false);
  });
  it("does not hold two doors that overlap on the same wall: the second is left out", () => {
    const { model, levelId } = houseWithWall();
    const one = reduce(model, {
      type: "architecture.addDoor",
      payload: { id: "d1", levelId, wallId: "wall_1", offsetMm: 200, widthMm: 900 },
    });
    const two = reduce(one, {
      type: "architecture.addDoor",
      payload: { id: "d2", levelId, wallId: "wall_1", offsetMm: 800, widthMm: 900 },
    });
    expect(leftOut(two).map((l) => l.at)).toEqual(["d2"]);
  });

  it("accepts two doors that only touch at an edge", () => {
    const { model, levelId } = houseWithWall();
    const one = reduce(model, {
      type: "architecture.addDoor",
      payload: { id: "d1", levelId, wallId: "wall_1", offsetMm: 0, widthMm: 900 },
    });
    const two = reduce(one, {
      type: "architecture.addDoor",
      payload: { id: "d2", levelId, wallId: "wall_1", offsetMm: 900, widthMm: 900 },
    });
    const issues = validateArchitecture(two);
    expect(issues.some((i) => i.id.includes("arch.door.overlap"))).toBe(false);
  });
});

describe("sample house", () => {
  it("round-trips through the zod schema", () => {
    const sample = createSampleHouse();
    const parsed = parseHouseModel(JSON.parse(JSON.stringify(sample)));
    expect(parsed.name).toBe(sample.name);
    expect(Object.keys(parsed.elements).length).toBe(Object.keys(sample.elements).length);
  });

  it("has about 180 m² of named floor area", () => {
    const sample = createSampleHouse();
    const rooms = Object.values(sample.elements).filter(isRoom);
    const m2 = rooms.reduce((s, r) => s + mm2ToM2(roomAreaMm2(r)), 0);
    expect(m2).toBeGreaterThan(160);
    expect(m2).toBeLessThan(210);
    expect(sample.levels).toHaveLength(2);
  });
});
