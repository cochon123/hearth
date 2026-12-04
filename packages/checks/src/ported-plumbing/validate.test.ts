import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { createEmptyHouse } from "@/core/samples/empty";
import { createSampleHouse } from "@/core/samples/two-storey";
import type { RoomElement, WallElement } from "@/core/model/elements";
import { plumbingCommands } from "@/systems/plumbing/commands";
import { seedPlumbing } from "@/systems/plumbing/seed";
import { validatePlumbing } from "./helpers";
import { twoStorey } from "@/systems/services/fixtures";
import "@/systems/plumbing/elements";

const reduce = createReduce(plumbingCommands);

function applyAll(model: ReturnType<typeof createEmptyHouse>, cmds: Parameters<typeof reduce>[1][]) {
  return cmds.reduce((m, c) => reduce(m, c), model);
}

describe("plumbing validation", () => {
  it("blocks kitchen and bath rooms missing their minimum fixtures", () => {
    const model = createEmptyHouse();
    const levelId = model.levels[0]!.id;
    // three rooms side by side: a room is the space its walls enclose, so rooms do not share an outline
    const room = (id: string, roomType: RoomElement["roomType"], x: number): RoomElement => ({
      id,
      name: id,
      kind: "room",
      systemId: "architecture",
      levelId,
      roomType,
      polygon: [{ x, y: 0 }, { x: x + 4000, y: 0 }, { x: x + 4000, y: 4000 }, { x, y: 4000 }],
    });
    model.elements.kitchen = room("kitchen", "kitchen", 0);
    model.elements.bath = room("bath", "bathroom", 5000);
    model.elements.bedroom = room("bedroom", "bedroom", 10000);

    const findings = validatePlumbing(model).filter((issue) => issue.code === "plumbing.room.fixture.missing");
    // (the building lists its rooms by id)
    expect(findings.map((issue) => issue.id).sort()).toEqual([
      "plumbing.room.fixture.bath.lavatory",
      "plumbing.room.fixture.bath.shower-or-bathtub",
      "plumbing.room.fixture.bath.toilet",
      "plumbing.room.fixture.kitchen.kitchen-sink",
    ]);
    expect(findings.every((issue) => issue.severity === "error")).toBe(true);
    expect(validatePlumbing(model).some((issue) => issue.id === "plumbing.dwelling.bathroom.missing")).toBe(true);
  });

  it("blocks a complete bathroom whose fixtures have no connected waste runs", () => {
    const model = createEmptyHouse();
    const levelId = model.levels[0]!.id;
    model.elements.bath = {
      id: "bath", kind: "room", systemId: "architecture", levelId, name: "Bathroom", roomType: "bathroom",
      polygon: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }],
    };
    for (const [id, fixtureType, position] of [
      ["wc", "toilet", { x: 800, y: 800 }],
      ["lav", "lavatory", { x: 1600, y: 800 }],
      ["shower", "shower", { x: 2600, y: 1200 }],
    ] as const) {
      model.elements[id] = {
        id, kind: "plumbing.fixture", systemId: "plumbing", levelId, fixtureType, position, rotation: 0,
        dfu: fixtureType === "toilet" ? 3 : 2, sfu: 1, hot: true, cold: true, heightMm: 1000, elevationMm: 0,
      };
    }
    const findings = validatePlumbing(model).filter((issue) => issue.id.startsWith("plumbing.fixture.nodrain."));
    expect(findings.map((issue) => issue.elementIds[0]).sort()).toEqual(["lav", "shower", "wc"]);
    expect(findings.every((issue) => issue.severity === "error")).toBe(true);
  });

  it("accepts a fixture branch that joins a main drain before reaching a served stack", () => {
    const model = createEmptyHouse();
    const levelId = model.levels[0]!.id;
    model.elements.wc = {
      id: "wc", kind: "plumbing.fixture", systemId: "plumbing", levelId, fixtureType: "toilet",
      position: { x: 1000, y: 1000 }, rotation: 0, dfu: 3, sfu: 2, hot: false, cold: true,
      heightMm: 450, elevationMm: 0,
    };
    model.elements.stack = {
      id: "stack", kind: "plumbing.stack", systemId: "plumbing", levelId,
      position: { x: 3000, y: 1000 }, diameterMm: 100, servesLevelIds: [levelId], heightMm: 2700,
    };
    model.elements.branch = {
      id: "branch", kind: "plumbing.run", systemId: "plumbing", levelId, runType: "drain",
      points: [{ x: 1000, y: 1000 }, { x: 1500, y: 1000 }], fromId: "wc", toId: "main",
      diameterMm: 75, material: "PVC", slopePercent: 2, elevationMm: 0,
    };
    model.elements.main = {
      id: "main", kind: "plumbing.run", systemId: "plumbing", levelId, runType: "drain",
      points: [{ x: 1500, y: 1000 }, { x: 3000, y: 1000 }], toId: "stack",
      diameterMm: 100, material: "PVC", slopePercent: 2, elevationMm: 0,
    };

    expect(validatePlumbing(model).some((issue) => issue.id === "plumbing.fixture.nodrain.wc")).toBe(false);
  });

  it("takes a stack drawn on one storey as running the height of the house, so it serves the fixture on another", () => {
    // The old check refused a stack that did not serve the fixture's level. In the model a stack is one thing from under the slab to above the roof, and the importer gives an old one that height.
    const model = createEmptyHouse();
    const ground = model.levels[0]!;
    model.levels.push({ id: "upper", name: "Upper", elevationMm: 2700, heightMm: 2700, order: 1 });
    model.elements.upper_wc = {
      id: "upper_wc", kind: "plumbing.fixture", systemId: "plumbing", levelId: "upper", fixtureType: "toilet",
      position: { x: 1000, y: 1000 }, rotation: 0, dfu: 4, sfu: 3, hot: false, cold: true, heightMm: 450, elevationMm: 0,
    };
    model.elements.ground_stack = {
      id: "ground_stack", kind: "plumbing.stack", systemId: "plumbing", levelId: ground.id,
      position: { x: 3000, y: 1000 }, diameterMm: 100, servesLevelIds: [ground.id], heightMm: 5400,
    };
    model.elements.upper_drain = {
      id: "upper_drain", kind: "plumbing.run", systemId: "plumbing", levelId: "upper", runType: "drain",
      points: [{ x: 1000, y: 1000 }, { x: 3000, y: 1000 }], diameterMm: 100, material: "PVC",
      fromId: "upper_wc", toId: "ground_stack", slopePercent: 2, elevationMm: 0,
    };
    expect(validatePlumbing(model).some((issue) => issue.id === "plumbing.fixture.nodrain.upper_wc")).toBe(false);
  });

  it("flags a drain slope outside 1–4%", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const model = reduce(empty, {
      type: "plumbing.addRun",
      payload: {
        id: "drain_1",
        levelId,
        runType: "drain",
        points: [
          { x: 0, y: 0 },
          { x: 2000, y: 0 },
        ],
        slopePercent: 8,
      },
    });
    const issues = validatePlumbing(model);
    expect(issues.some((i) => i.id.includes("slope.range"))).toBe(true);
    expect(issues.find((i) => i.id.includes("slope.range"))?.fix).toBeTruthy();
  });

  it("flags a toilet drain smaller than 75 mm", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = reduce(empty, {
      type: "plumbing.addFixture",
      payload: {
        id: "wc",
        levelId,
        fixtureType: "toilet",
        position: { x: 100, y: 100 },
      },
    });
    model = reduce(model, {
      type: "plumbing.addRun",
      payload: {
        id: "d1",
        levelId,
        runType: "drain",
        points: [
          { x: 100, y: 100 },
          { x: 800, y: 100 },
        ],
        diameterMm: 38,
        fromId: "wc",
        slopePercent: 2,
      },
    });
    const issues = validatePlumbing(model);
    expect(issues.some((i) => i.id.includes("dia.toilet"))).toBe(true);
  });

  it("warns when a trapped fixture has no nearby vent", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const model = reduce(empty, {
      type: "plumbing.addFixture",
      payload: {
        id: "lav",
        levelId,
        fixtureType: "lavatory",
        position: { x: 5000, y: 5000 },
      },
    });
    const issues = validatePlumbing(model);
    const issue = issues.find((i) => i.id.includes("unvented"));
    expect(issue?.severity).toBe("error");
  });

  it("blocks a house with fixtures but no water heater", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const model = reduce(empty, {
      type: "plumbing.addFixture",
      payload: {
        id: "lav",
        levelId,
        fixtureType: "lavatory",
        position: { x: 0, y: 0 },
      },
    });
    expect(validatePlumbing(model).find((i) => i.id === "plumbing.plant.noheater")?.severity).toBe("error");
  });

  it("warns when a hot fixture has no hot supply", () => {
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
        position: { x: 2000, y: 0 },
      },
    });
    const issue = validatePlumbing(model).find((i) => i.id.includes("nohot"));
    expect(issue?.severity).toBe("error");
  });

  it("notes a shower in a living room", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const room: RoomElement = {
      id: "room_liv",
      kind: "room",
      systemId: "architecture",
      levelId,
      name: "Living",
      polygon: [
        { x: 0, y: 0 },
        { x: 4000, y: 0 },
        { x: 4000, y: 4000 },
        { x: 0, y: 4000 },
      ],
      roomType: "living",
    };
    let model = reduce(empty, { type: "element.add", payload: { element: room } });
    model = reduce(model, {
      type: "plumbing.addFixture",
      payload: {
        id: "shr",
        levelId,
        fixtureType: "shower",
        position: { x: 2000, y: 2000 },
      },
    });
    expect(validatePlumbing(model).some((i) => i.id.includes("roomtype"))).toBe(true);
  });

  it("notes a fixture that is not near a wall", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const model = reduce(empty, {
      type: "plumbing.addFixture",
      payload: {
        id: "lav",
        levelId,
        fixtureType: "lavatory",
        position: { x: 8000, y: 8000 },
      },
    });
    expect(validatePlumbing(model).some((i) => i.id.includes("nowall"))).toBe(true);
  });

  it("has no stack that fails to continue to a level it serves: a stack is one thing across the storeys", () => {
    const empty = createEmptyHouse();
    const ground = empty.levels[0]!;
    let model = reduce(empty, {
      type: "level.add",
      payload: {
        level: {
          id: "lvl_up",
          name: "Level 1",
          elevationMm: 2700,
          heightMm: 2700,
          order: 1,
        },
      },
    });
    model = reduce(model, {
      type: "plumbing.addStack",
      payload: {
        id: "st",
        levelId: ground.id,
        position: { x: 100, y: 100 },
        servesLevelIds: [ground.id, "lvl_up"],
        replicate: false,
      },
    });
    expect(validatePlumbing(model).some((i) => i.id.includes("stack.continue"))).toBe(false);
  });

  it("warns when a hose bib is not on an exterior wall", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const wall: WallElement = {
      id: "w_int",
      kind: "wall",
      systemId: "architecture",
      levelId,
      a: { x: 0, y: 0 },
      b: { x: 3000, y: 0 },
      thicknessMm: 100,
      heightMm: 2700,
      isLoadBearing: false,
      wallRole: "internal",
    };
    let model = reduce(empty, { type: "element.add", payload: { element: wall } });
    model = reduce(model, {
      type: "plumbing.addFixture",
      payload: {
        id: "hb",
        levelId,
        fixtureType: "hose-bib",
        position: { x: 400, y: 80 },
        wallId: "w_int",
      },
    });
    expect(validatePlumbing(model).some((i) => i.id.includes("hosebib"))).toBe(true);
  });
});

describe("seedPlumbing", () => {
  it("lays out sample plumbing that reduces without throwing", () => {
    const sample = createSampleHouse();
    const cmds = seedPlumbing(sample);
    expect(cmds.length).toBeGreaterThan(8);
    const next = applyAll(sample, cmds);
    const fixtures = Object.values(next.elements).filter((el) => el.kind === "plumbing.fixture");
    expect(fixtures.length).toBeGreaterThanOrEqual(10);
    const stacks = Object.values(next.elements).filter((el) => el.kind === "plumbing.stack");
    expect(stacks.length).toBe(2);
    const errors = validatePlumbing(next).filter((i) => i.severity === "error");
    expect(errors).toEqual([]);
  });
});

describe("drain fall", () => {
  it("warns when an upstairs drain is too long to fall inside the floor", () => {
    const drain = (levelId: string) => ({
      type: "plumbing.addRun" as const,
      payload: {
        id: `drain_${levelId}`,
        levelId,
        runType: "drain" as const,
        diameterMm: 75,
        slopePercent: 2,
        points: [
          { x: 300, y: 5700 },
          { x: 7700, y: 5700 },
          { x: 7700, y: 300 },
        ],
      },
    });
    const model = applyAll(twoStorey(), [drain("u"), drain("g")]);
    const fall = validatePlumbing(model).filter((i) => i.code === "plumbing.drain.fall");
    expect(fall.map((i) => i.elementIds[0])).toEqual(["drain_u"]);
  });
});
