import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { createEmptyHouse } from "@/core/samples/empty";
import type { WallElement } from "@/core/model/elements";
import { plumbingCommands } from "./commands";
import { manhattanRoute } from "./geometry";
import { connectFixtureToStack, supplyFromHeater } from "./routing";
import "./elements";

const reduce = createReduce(plumbingCommands);

function houseWithWalls() {
  const empty = createEmptyHouse();
  const levelId = empty.levels[0]!.id;
  const wall: WallElement = {
    id: "wall_n",
    kind: "wall",
    systemId: "architecture",
    levelId,
    a: { x: 0, y: 0 },
    b: { x: 4000, y: 0 },
    thicknessMm: 100,
    heightMm: 2700,
    isLoadBearing: false,
    wallRole: "internal",
  };
  let model = reduce(empty, { type: "element.add", payload: { element: wall } });
  model = reduce(model, {
    type: "plumbing.addFixture",
    payload: {
      id: "fix_1",
      levelId,
      fixtureType: "toilet",
      position: { x: 800, y: 400 },
      wallId: "wall_n",
    },
  });
  model = reduce(model, {
    type: "plumbing.addStack",
    payload: {
      id: "stack_1",
      levelId,
      position: { x: 3200, y: 1800 },
      replicate: false,
      servesLevelIds: [levelId],
    },
  });
  return { model, levelId };
}

describe("manhattanRoute", () => {
  it("returns an L-shaped orthogonal path", () => {
    const pts = manhattanRoute({ x: 0, y: 0 }, { x: 1000, y: 400 }, "h-first");
    expect(pts.length).toBe(3);
    expect(pts[1]).toEqual({ x: 1000, y: 0 });
    for (let i = 1; i < pts.length; i += 1) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      expect(a.x === b.x || a.y === b.y).toBe(true);
    }
  });

  it("collapses a colinear pair to two points", () => {
    const pts = manhattanRoute({ x: 0, y: 10 }, { x: 500, y: 10 });
    expect(pts).toHaveLength(2);
  });
});

describe("connectFixtureToStack", () => {
  it("produces an orthogonal drain from the fixture to the stack", () => {
    const { model } = houseWithWalls();
    const routed = connectFixtureToStack(model, "fix_1", "stack_1");
    expect(routed).not.toBeNull();
    expect(routed!.runType).toBe("drain");
    expect(routed!.fromId).toBe("fix_1");
    expect(routed!.toId).toBe("stack_1");
    expect(routed!.diameterMm).toBe(75);
    expect(routed!.points.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < routed!.points.length; i += 1) {
      const a = routed!.points[i - 1]!;
      const b = routed!.points[i]!;
      expect(a.x === b.x || a.y === b.y).toBe(true);
    }
  });

  it("returns null for unknown ids", () => {
    const { model } = houseWithWalls();
    expect(connectFixtureToStack(model, "nope", "stack_1")).toBeNull();
  });
});

describe("supplyFromHeater", () => {
  it("creates hot and cold runs for a lavatory", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = reduce(empty, {
      type: "plumbing.addFixture",
      payload: {
        id: "wh",
        levelId,
        fixtureType: "water-heater",
        position: { x: 0, y: 0 },
      },
    });
    model = reduce(model, {
      type: "plumbing.addFixture",
      payload: {
        id: "lav",
        levelId,
        fixtureType: "lavatory",
        position: { x: 2000, y: 1500 },
      },
    });
    const runs = supplyFromHeater(model, ["lav"], "wh");
    expect(runs.some((r) => r.runType === "supply-hot")).toBe(true);
    expect(runs.some((r) => r.runType === "supply-cold")).toBe(true);
    expect(runs.every((r) => r.material === "PEX")).toBe(true);
  });
});
