import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import { validateArchitecture } from "./helpers";

const wall = (id: string, levelId: string, a: [number, number], b: [number, number]) =>
  ({ type: "architecture.addWall", payload: { id, levelId, a: { x: a[0], y: a[1] }, b: { x: b[0], y: b[1] }, thicknessMm: 100, wallRole: "internal" } }) as const;
const reduce = createReduce(architectureCommands);

/** A square of walls: the room the walls enclose. */
function square(model: HouseModel, id: string, levelId: string, x: number, y: number, size: number): HouseModel {
  let next = model;
  const c: [number, number][] = [[x, y], [x + size, y], [x + size, y + size], [x, y + size]];
  c.forEach((a, i) => { next = reduce(next, wall(`${id}_${i}`, levelId, a, c[(i + 1) % 4]!)); });
  return reduce(next, {
    type: "architecture.addRoom",
    payload: { id, levelId, name: id, roomType: "bedroom", polygon: [{ x: x + 50, y: y + 50 }, { x: x + size - 50, y: y + 50 }, { x: x + size - 50, y: y + size - 50 }, { x: x + 50, y: y + size - 50 }] },
  });
}

describe("room overlap", () => {
  it("never reports two rooms the walls enclose as overlapping: a space is a face of the walls, and faces do not overlap", () => {
    // Two squares of walls whose drawn outlines would overlap (the old check's `arch.room.overlap`): their walls cross, and the faces they enclose are what the building has.
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const model = square(square(empty, "a", levelId, 0, 0, 4000), "b", levelId, 3000, 3000, 4000);
    const issues = validateArchitecture(model);
    expect(issues.some((i) => i.code === "arch.room.overlap")).toBe(false);
  });

  it("stays quiet for adjacent rooms sharing a wall edge", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const model = square(square(empty, "a", levelId, 0, 0, 4000), "b", levelId, 4000, 0, 4000);
    expect(validateArchitecture(model).some((i) => i.code === "arch.room.overlap")).toBe(false);
  });

  it("ignores rooms on different levels", () => {
    const empty = createEmptyHouse();
    const l0 = empty.levels[0]!.id;
    const withLevel = reduce(empty, { type: "level.add", payload: { level: { id: "l1", name: "First", elevationMm: 3000, heightMm: 3000, order: 1 } } });
    const model = square(square(withLevel, "a", l0, 0, 0, 4000), "b", "l1", 0, 0, 4000);
    expect(validateArchitecture(model).some((i) => i.code === "arch.room.overlap")).toBe(false);
  });
});
