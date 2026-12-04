import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import { validateArchitecture } from "./helpers";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";

const reduce = createReduce(architectureCommands);

function addLevel(model: HouseModel, id: string, name: string, order: number): HouseModel {
  return reduce(model, {
    type: "level.add",
    payload: { level: { id, name, elevationMm: order * 3000, heightMm: 3000, order } },
  });
}

/** A room the walls enclose: four walls round it, then the room. The check reads the building those walls make. */
function addRoom(
  model: HouseModel,
  id: string,
  levelId: string,
  name: string,
  roomType: "stair" | "elevator" | "living",
  x0: number,
): HouseModel {
  const corners = [
    { x: x0, y: 0 },
    { x: x0 + 2000, y: 0 },
    { x: x0 + 2000, y: 4000 },
    { x: x0, y: 4000 },
  ];
  let next = model;
  corners.forEach((a, i) => {
    next = reduce(next, {
      type: "architecture.addWall",
      payload: { id: `${id}_w${i}`, levelId, a, b: corners[(i + 1) % 4]!, thicknessMm: 100, wallRole: "internal" },
    });
  });
  return reduce(next, {
    type: "architecture.addRoom",
    payload: {
      id,
      levelId,
      name,
      roomType,
      polygon: corners.map((c, i) => ({ x: c.x + (i === 0 || i === 3 ? 50 : -50), y: c.y + (i < 2 ? 50 : -50) })),
    },
  });
}

/** Four stacked living floors, stacked stairs, no lift. */
function fourStoreyNoLift(): HouseModel {
  let model = createEmptyHouse();
  const l0 = model.levels[0]!.id;
  for (const [id, name, order] of [["l1", "First", 1], ["l2", "Second", 2], ["l3", "Third", 3]] as const) {
    model = addLevel(model, id, name, order);
  }
  for (const levelId of [l0, "l1", "l2", "l3"]) {
    model = addRoom(model, `stair_${levelId}`, levelId, "Stair", "stair", 0);
    model = addRoom(model, `living_${levelId}`, levelId, "Living", "living", 3000);
  }
  return model;
}

describe("lift shaft validation", () => {
  it("stays quiet for two-storey houses without a lift", () => {
    let model = createEmptyHouse();
    const l0 = model.levels[0]!.id;
    model = addLevel(model, "l1", "First", 1);
    expect(
      validateArchitecture(model).filter((i) => i.code?.startsWith("arch.lift")),
    ).toEqual([]);
    void l0;
  });

  it("blocks a four-storey house with no lift at all", () => {
    const issues = validateArchitecture(fourStoreyNoLift()).filter((i) =>
      i.code?.startsWith("arch.lift"),
    );
    expect(issues.some((i) => i.code === "arch.lift.missing" && i.severity === "error")).toBe(true);
  });

  it("goes quiet once a stacked shaft serves every floor", () => {
    let model = fourStoreyNoLift();
    for (const levelId of [model.levels[0]!.id, "l1", "l2", "l3"]) {
      model = addRoom(model, `lift_${levelId}`, levelId, "Lift", "elevator", 5000);
    }
    expect(
      validateArchitecture(model).filter((i) => i.code?.startsWith("arch.lift")),
    ).toEqual([]);
  });

  it("warns when the top shaft is not stacked over the one below", () => {
    let model = fourStoreyNoLift();
    for (const levelId of [model.levels[0]!.id, "l1", "l2"]) {
      model = addRoom(model, `lift_${levelId}`, levelId, "Lift", "elevator", 5000);
    }
    model = addRoom(model, "lift_l3", "l3", "Lift", "elevator", 20000);
    const issues = validateArchitecture(model).filter((i) => i.code === "arch.lift.unstacked");
    expect(issues).toHaveLength(1);
  });
});
