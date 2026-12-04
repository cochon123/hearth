// This test checks a whole house: the architecture check reads the compiler's building, which the checks package gives the engine.
import "@hearth/checks";
import { describe, expect, it } from "vitest";
import { HeadlessExecutor } from "@/agent/executor/headless-executor";
import { forbiddenCopy } from "@/agent/tools/mutate";
import { createReduce } from "@/core/commands/reducer";
import { pointAlongSegment } from "@/core/geometry/segments";
import { transpileLayoutModule } from "@/core/layout/eval";
import { planLayout } from "@/core/layout/apply";
import { resolveLayout } from "@/core/layout/resolve";
import { DEFAULTS } from "@/core/model/defaults";
import type { HouseElement } from "@/core/model/elements";
import { isDoor, isRoof, isWall } from "@/core/model/guards";
import { elementsOnLevel } from "@/core/model/queries";
import type { HouseModel } from "@/core/model/types";
import { createEmptyHouse } from "@/core/samples/empty";
import { mergeCommandHandlers } from "@/core/registry";
import { ENGINE_SYSTEMS } from "@/systems/analysis-registry";
import { summarizeModel } from "@/ai/context";

const reduce = createReduce(mergeCommandHandlers(ENGINE_SYSTEMS));
const GF = "lvl_ground";
const FALLBACK = { selection: [] as string[], activeLevelId: GF };

function applyAll(model: HouseModel, commands: { type: string; payload: unknown }[]): HouseModel {
  let next = model;
  for (const command of commands) next = reduce(next, command as never);
  return next;
}

function typicalUnit(): HouseModel {
  const empty = createEmptyHouse();
  const ground = { ...empty.levels[0]!, id: GF, name: "Ground", elevationMm: 0, heightMm: DEFAULTS.levelHeightMm, order: 0 };
  const T = DEFAULTS.wallThicknessExternalMm;
  const H = DEFAULTS.wallHeightMm;
  const south: HouseElement = {
    id: "wall_south",
    kind: "wall",
    systemId: "architecture",
    levelId: GF,
    name: "South",
    a: { x: 0, y: 6000 },
    b: { x: 8000, y: 6000 },
    thicknessMm: T,
    heightMm: H,
    isLoadBearing: true,
    wallRole: "external",
  };
  const north: HouseElement = {
    ...south,
    id: "wall_north",
    name: "North",
    a: { x: 0, y: 0 },
    b: { x: 8000, y: 0 },
  };
  const west: HouseElement = {
    ...south,
    id: "wall_west",
    name: "West",
    a: { x: 0, y: 0 },
    b: { x: 0, y: 6000 },
  };
  const east: HouseElement = {
    ...south,
    id: "wall_east",
    name: "East",
    a: { x: 8000, y: 0 },
    b: { x: 8000, y: 6000 },
  };
  const split: HouseElement = {
    ...south,
    id: "wall_split",
    name: "Split",
    wallRole: "internal",
    isLoadBearing: false,
    thicknessMm: DEFAULTS.wallThicknessInternalMm,
    a: { x: 4000, y: 0 },
    b: { x: 4000, y: 6000 },
  };
  const front: HouseElement = {
    id: "door_front",
    kind: "door",
    systemId: "architecture",
    levelId: GF,
    name: "Front door",
    hostId: "wall_south",
    wallId: "wall_south",
    offsetMm: 3500,
    widthMm: DEFAULTS.doorWidthMm,
    heightMm: DEFAULTS.doorHeightMm,
    swing: "left",
    doorType: "single",
  };
  const inner: HouseElement = {
    ...front,
    id: "door_inner",
    name: "Inner door",
    hostId: "wall_split",
    wallId: "wall_split",
    offsetMm: 2500,
  };
  const living: HouseElement = {
    id: "room_living",
    kind: "room",
    systemId: "architecture",
    levelId: GF,
    name: "Living",
    roomType: "living",
    polygon: [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
      { x: 4000, y: 6000 },
      { x: 0, y: 6000 },
    ],
  };
  const kitchen: HouseElement = {
    id: "room_kitchen",
    kind: "room",
    systemId: "architecture",
    levelId: GF,
    name: "Kitchen",
    roomType: "kitchen",
    polygon: [
      { x: 4000, y: 0 },
      { x: 8000, y: 0 },
      { x: 8000, y: 6000 },
      { x: 4000, y: 6000 },
    ],
  };
  const roof: HouseElement = {
    id: "roof_1",
    kind: "roof",
    systemId: "architecture",
    levelId: GF,
    polygon: [
      { x: 0, y: 0 },
      { x: 8000, y: 0 },
      { x: 8000, y: 6000 },
      { x: 0, y: 6000 },
    ],
    pitchDeg: 30,
    roofType: "gable",
  };
  const panel: HouseElement = {
    id: "panel_1",
    kind: "electrical.panel",
    systemId: "electrical",
    levelId: GF,
    name: "Main panel",
    position: { x: 400, y: 400 },
    mainAmps: 200,
    spaces: 40,
  } as HouseElement;
  const circuit: HouseElement = {
    id: "circ_1",
    kind: "electrical.circuit",
    systemId: "electrical",
    levelId: GF,
    panelId: "panel_1",
    hostId: "panel_1",
    breakerAmps: 20,
    poles: 1,
    wireGauge: 14,
    protection: "none",
    label: "Lights",
    slot: 1,
  } as HouseElement;
  const device: HouseElement = {
    id: "dev_1",
    kind: "electrical.device",
    systemId: "electrical",
    levelId: GF,
    deviceType: "receptacle",
    position: { x: 1800, y: 1800 },
    mountHeightMm: 300,
    wattsOrVa: 180,
    circuitId: "circ_1",
  } as HouseElement;
  return {
    ...empty,
    name: "Typical unit",
    levels: [ground],
    elements: {
      wall_south: south,
      wall_north: north,
      wall_west: west,
      wall_east: east,
      wall_split: split,
      door_front: front,
      door_inner: inner,
      room_living: living,
      room_kitchen: kitchen,
      roof_1: roof,
      panel_1: panel,
      circ_1: circuit,
      dev_1: device,
    },
  };
}

function doorsOn(model: HouseModel, levelId: string) {
  return elementsOnLevel(model, levelId).filter(isDoor);
}

describe("layout transpile", () => {
  it("strips types and rewrites hearth/layout imports", () => {
    const js = transpileLayoutModule(`
import { stackAbove, rotate, place, skip } from "hearth/layout";
import type { LayoutContext, Placement } from "hearth/layout";

export default function (ctx: LayoutContext): Placement {
  const occs: Occurrence[] = stackAbove(ctx, { count: 2 }).map((occ, i) =>
    i % 2 === 0 ? occ : rotate(occ, 180),
  );
  return place(ctx, occs, (el, occ) => {
    if (el.kind === "roof") return skip;
    return el as HouseElement;
  });
}
`);
    expect(js).toContain("const { stackAbove, rotate, place, skip } = hearthLayout;");
    expect(js).toContain("return function (ctx)");
    expect(js).not.toContain("import");
    expect(js).not.toContain("LayoutContext");
  });
});

describe("layout resolve", () => {
  it("takes two rooms without the rest of the storey", () => {
    const house = typicalUnit();
    const result = resolveLayout(house, { kind: "rooms", roomIds: ["room_living", "room_kitchen"] }, FALLBACK);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ids = new Set(result.layout.memberIds);
    expect(ids.has("room_living")).toBe(true);
    expect(ids.has("room_kitchen")).toBe(true);
    expect(ids.has("wall_south")).toBe(true);
    expect(ids.has("door_front")).toBe(true);
    expect(ids.has("roof_1")).toBe(false);
  });

  it("keeps a single room from swallowing the other", () => {
    const house = typicalUnit();
    const result = resolveLayout(house, { kind: "rooms", roomIds: ["room_kitchen"] }, FALLBACK);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ids = new Set(result.layout.memberIds);
    expect(ids.has("room_kitchen")).toBe(true);
    expect(ids.has("room_living")).toBe(false);
    expect(ids.has("roof_1")).toBe(false);
  });

  it("does not pull overlapping geometry from another storey", () => {
    const house = typicalUnit();
    house.levels.push({ id: "lvl_upper", name: "Upper", elevationMm: 2700, heightMm: 2700, order: 1 });
    house.elements.wall_upper = {
      ...(house.elements.wall_split as Extract<HouseElement, { kind: "wall" }>),
      id: "wall_upper",
      levelId: "lvl_upper",
    };
    const result = resolveLayout(house, { kind: "level", levelId: GF }, FALLBACK);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.layout.memberIds).not.toContain("wall_upper");
  });
});

describe("layout place", () => {
  it("stacks a typical unit twice with remapped doors and a unique panel", () => {
    const house = typicalUnit();
    const planned = planLayout(house, { source: { kind: "level", levelId: GF }, stack: { count: 2 } }, FALLBACK);
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const next = applyAll(house, planned.commands);
    expect(next.levels.map((level) => level.name)).toEqual(["Ground", "Level 1", "Level 2"]);
    expect(elementsOnLevel(next, planned.facts.targetLevelIds[0]!).some(isRoof)).toBe(false);
    expect(elementsOnLevel(next, planned.facts.targetLevelIds[0]!).some((el) => el.kind === "electrical.panel")).toBe(
      false,
    );

    const srcDoor = house.elements.door_inner as Extract<HouseElement, { kind: "door" }>;
    for (const levelId of planned.facts.targetLevelIds) {
      const copy = doorsOn(next, levelId).find((door) => door.name === "Inner door");
      expect(copy).toBeTruthy();
      expect(copy!.wallId).not.toBe(srcDoor.wallId);
      const wall = next.elements[copy!.wallId];
      expect(wall && isWall(wall) && wall.levelId === levelId).toBe(true);
    }

    const copiedCircuits = Object.values(next.elements).filter((el) => el.kind === "electrical.circuit" && el.id !== "circ_1");
    expect(copiedCircuits.length).toBe(2);
    for (const circuit of copiedCircuits) {
      expect((circuit as HouseElement & { panelId: string }).panelId).toBe("panel_1");
    }
    expect(
      new Set(
        Object.values(next.elements)
          .filter((el) => el.kind === "electrical.circuit")
          .map((el) => (el as HouseElement & { slot: number }).slot),
      ).size,
    ).toBe(3);
  });

  it("rejects direct patches to protected fields", () => {
    const house = typicalUnit();
    const planned = planLayout(
      house,
      {
        source: { kind: "elements", elementIds: ["wall_south"] },
        module: `
export default () => ({
  occurrences: [{ index: 0, create: { placement: "above" } }],
  members: [{ sourceId: "wall_south", occIndex: 0, patch: { id: "wall_south" } }],
});
`,
      },
      FALLBACK,
    );
    expect(planned.ok).toBe(false);
    if (planned.ok) return;
    expect(planned.error).toMatch(/protected field/i);
  });

  it("orders new basements below every existing storey", () => {
    const house = typicalUnit();
    house.levels.push({ id: "lvl_upper", name: "Upper", elevationMm: 2700, heightMm: 2700, order: 1 });
    const planned = planLayout(
      house,
      {
        source: { kind: "level", levelId: GF },
        module: `
import { stackBelow, place, skip } from "hearth/layout";
export default function (ctx) {
  return place(ctx, stackBelow(ctx, { count: 2 }), (el) =>
    el.kind === "roof" || el.kind === "electrical.panel" ? skip : el
  );
}
`,
      },
      FALLBACK,
    );
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const next = applyAll(house, planned.commands);
    const basements = planned.facts.targetLevelIds.map(
      (id) => next.levels.find((level) => level.id === id)!,
    );
    expect(basements.map((level) => level.order)).toEqual([-1, -2]);
    expect(new Set(next.levels.map((level) => level.order)).size).toBe(next.levels.length);
  });

  it("skips the entrance above Ground", () => {
    const house = typicalUnit();
    const planned = planLayout(
      house,
      {
        source: { kind: "level", levelId: GF },
        module: `
import { stackAbove, place, skip } from "hearth/layout";
export default function (ctx) {
  return place(ctx, stackAbove(ctx, { count: 1 }), (el) => {
    if (el.kind === "roof" || el.kind === "electrical.panel") return skip;
    if (el.name === "Front door") return skip;
    return el;
  });
}
`,
      },
      FALLBACK,
    );
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const next = applyAll(house, planned.commands);
    const levelId = planned.facts.targetLevelIds[0]!;
    expect(doorsOn(next, GF).some((door) => door.name === "Front door")).toBe(true);
    expect(doorsOn(next, levelId).some((door) => door.name === "Front door")).toBe(false);
    expect(doorsOn(next, levelId).some((door) => door.name === "Inner door")).toBe(true);
  });

  it("rotates odd floors 180° and keeps openings on the rotated walls", () => {
    const house = typicalUnit();
    const planned = planLayout(
      house,
      {
        source: { kind: "level", levelId: GF },
        module: `
import { stackAbove, rotate, place, skip } from "hearth/layout";
import type { LayoutContext, Placement } from "hearth/layout";

export default function (ctx: LayoutContext): Placement {
  const occs = stackAbove(ctx, { count: 2 }).map((occ, i) => (i % 2 ? rotate(occ, 180) : occ));
  return place(ctx, occs, (el) => {
    if (el.kind === "roof") return skip;
    if (el.kind === "electrical.panel") return skip;
    return el;
  });
}
`,
      },
      FALLBACK,
    );
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    expect(planned.facts.notes.join(" ")).toMatch(/odd floors turned/);
    const next = applyAll(house, planned.commands);
    const srcDoor = house.elements.door_front as Extract<HouseElement, { kind: "door" }>;
    const srcWall = house.elements[srcDoor.wallId] as Extract<HouseElement, { kind: "wall" }>;
    const srcPoint = pointAlongSegment(srcWall.a, srcWall.b, srcDoor.offsetMm);
    const origin = {
      x: (0 + 8000) / 2,
      y: (0 + 6000) / 2,
    };
    const expected = {
      x: origin.x - (srcPoint.x - origin.x),
      y: origin.y - (srcPoint.y - origin.y),
    };
    const oddLevel = planned.facts.targetLevelIds[1]!;
    const copy = doorsOn(next, oddLevel).find((door) => door.name === "Front door");
    expect(copy).toBeTruthy();
    const wall = next.elements[copy!.wallId];
    expect(wall && isWall(wall)).toBe(true);
    if (!wall || !isWall(wall)) return;
    expect(wall.levelId).toBe(oddLevel);
    const got = pointAlongSegment(wall.a, wall.b, copy!.offsetMm);
    expect(got.x).toBeCloseTo(expected.x, 5);
    expect(got.y).toBeCloseTo(expected.y, 5);
  });

  it("refuses an occupied target", () => {
    const house = typicalUnit();
    const planned = planLayout(
      house,
      { source: { kind: "level", levelId: GF }, ontoLevelIds: [GF] },
      FALLBACK,
    );
    expect(planned.ok).toBe(false);
    if (planned.ok) return;
    expect(planned.error).toMatch(/already has rooms/i);
  });

  it("uses the same plan for live and review", () => {
    const house = typicalUnit();
    const args = { source: { kind: "level" as const, levelId: GF }, stack: { count: 1 } };
    const a = planLayout(house, args, FALLBACK);
    const b = planLayout(house, args, FALLBACK);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.commands.map((command) => command.type)).toEqual(b.commands.map((command) => command.type));
    expect(a.facts.occurrenceCount).toBe(b.facts.occurrenceCount);
    expect(a.facts.copied).toBe(b.facts.copied);
    const live = applyAll(house, a.commands);
    const review = applyAll(house, b.commands);
    expect(live.levels.length).toBe(review.levels.length);
    expect(Object.keys(live.elements).length).toBe(Object.keys(review.elements).length);
  });

  it("reverts a whole turn from HeadlessExecutor", async () => {
    const house = typicalUnit();
    const executor = new HeadlessExecutor({ model: structuredClone(house) });
    executor.beginTurn("Place layout");
    const result = await executor.run("layout_place", { source: { kind: "level", levelId: GF }, stack: { count: 2 } });
    expect(result.ok).toBe(true);
    expect(forbiddenCopy(result.text)).toBe(false);
    expect(result.text).toMatch(/2 floors/);
    executor.endTurn();
    expect(executor.model.levels.length).toBe(3);
    executor.revertLastTurn();
    expect(executor.model.levels.length).toBe(1);
    expect(Object.keys(executor.model.elements).length).toBe(Object.keys(house.elements).length);
  });
});

describe("layout context", () => {
  it("summarizes a typical layout instead of listing every clone", () => {
    const house = typicalUnit();
    const planned = planLayout(house, { source: { kind: "level", levelId: GF }, stack: { count: 2 } }, FALLBACK);
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const next = applyAll(house, planned.commands);
    const text = summarizeModel(next);
    expect(text).toContain('"typical":');
    expect(text).toContain("Level 1");
  });
});
