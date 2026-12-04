/** The old finishes check's tests, asked of the building's: a house in today's shape goes in, and its findings are read from the building the compiler makes of it. */
import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import type { RoomType } from "@/core/model/defaults";
import type { HouseElement, RoomElement, WallElement } from "@/core/model/elements";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import { buildDefaultHouse, buildSampleHouse } from "@/systems/sample";
import type { PlumbingFixtureElement } from "@/systems/plumbing/elements";
import { finishesCommands } from "@/systems/finishes/commands";
import type { FinishElement } from "@/systems/finishes/types";
import "@/systems/finishes/elements";
import { finishesFindings } from "../index";

const reduce = createReduce(finishesCommands);
const validateFinishes = finishesFindings;

function box(roomType: RoomType = "bedroom", name = "Bedroom") {
  const model = createEmptyHouse("2026-01-01T00:00:00.000Z");
  const levelId = model.levels[0]!.id;
  const wall = (
    id: string,
    a: { x: number; y: number },
    b: { x: number; y: number },
    role: WallElement["wallRole"] = "external",
  ): WallElement => ({
    id,
    kind: "wall",
    systemId: "architecture",
    levelId,
    a,
    b,
    thicknessMm: role === "external" ? 200 : 100,
    heightMm: 2700,
    isLoadBearing: role === "external",
    wallRole: role,
  });
  const room: RoomElement = {
    id: "room_1",
    kind: "room",
    systemId: "architecture",
    levelId,
    name,
    roomType,
    polygon: [
      { x: 100, y: 100 },
      { x: 3900, y: 100 },
      { x: 3900, y: 2900 },
      { x: 100, y: 2900 },
    ],
  };
  const elements: Record<string, HouseElement> = {
    wall_n: wall("wall_n", { x: 0, y: 0 }, { x: 4000, y: 0 }),
    wall_e: wall("wall_e", { x: 4000, y: 0 }, { x: 4000, y: 3000 }),
    wall_s: wall("wall_s", { x: 4000, y: 3000 }, { x: 0, y: 3000 }),
    wall_w: wall("wall_w", { x: 0, y: 3000 }, { x: 0, y: 0 }),
    room_1: room,
  };
  return { model: { ...model, elements }, levelId, roomId: "room_1" };
}

function put(model: HouseModel, element: HouseElement): HouseModel {
  return { ...model, elements: { ...model.elements, [element.id]: element } };
}

function finish(
  id: string,
  hostId: string,
  surface: FinishElement["surface"],
  materialId: FinishElement["materialId"],
  extra: Partial<Pick<FinishElement, "color" | "upToMm" | "rotationDeg">> = {},
): FinishElement {
  return {
    id,
    kind: "finishes.finish",
    systemId: "finishes",
    levelId: "lvl_unused",
    hostId,
    surface,
    materialId,
    ...extra,
  };
}

function shower(levelId: string, position: { x: number; y: number }): PlumbingFixtureElement {
  return {
    id: "fix_shower",
    kind: "plumbing.fixture",
    systemId: "plumbing",
    levelId,
    fixtureType: "shower",
    position,
    rotation: 0,
    dfu: 2,
    sfu: 2,
    hot: true,
    cold: true,
    heightMm: 2100,
    elevationMm: 0,
  };
}

describe("finish checks", () => {
  it("stays quiet on Hearth's picks and speaks up when a choice fights the room", () => {
    const bath = box("bathroom", "Bath");
    expect(validateFinishes(bath.model)).toEqual([]);

    const oak = reduce(bath.model, {
      type: "finishes.set",
      payload: { hostId: "room_1", surface: "floor", materialId: "wood-oak" },
    });
    const floorIssues = validateFinishes(oak);
    expect(floorIssues.map((issue) => issue.code).sort()).toEqual([
      "finishes.floor.not-waterproof",
      "finishes.floor.slippery",
    ]);
    expect(floorIssues.find((issue) => issue.severity === "error")?.suggestion).toMatch(/porcelain/i);

    const slippery = reduce(bath.model, {
      type: "finishes.set",
      payload: { hostId: "room_1", surface: "floor", materialId: "microcement" },
    });
    expect(validateFinishes(slippery).map((issue) => issue.code)).toEqual(["finishes.floor.slippery"]);

    let wet = put(bath.model, shower(bath.levelId, { x: 2000, y: 2600 }));
    wet = put(wet, finish("fin_face", "wall_s", "right", "paint-matte"));
    const zone = validateFinishes(wet).find((issue) => issue.code === "finishes.wall.wet-zone");
    expect(zone?.severity).toBe("error");
    expect(zone?.suggestion).toMatch(/wet/i);

    const tiled = put(wet, finish("fin_face", "wall_s", "right", "tile-subway", { upToMm: 2100 }));
    expect(validateFinishes(tiled).some((issue) => issue.code === "finishes.wall.wet-zone")).toBe(false);

    const outside = put(bath.model, finish("fin_out", "wall_n", "left", "paint-matte"));
    const outsideIssues = validateFinishes(outside);
    expect(outsideIssues.map((issue) => issue.code).sort()).toEqual(["finishes.placement", "finishes.wall.exterior"]);
    const fix = outsideIssues.find((issue) => issue.fix);
    expect(fix?.fixLabel).toBe("Clear it");
    const cleared = reduce(outside, fix!.fix!);
    expect(validateFinishes(cleared)).toEqual([]);
  });

  it("does not flag the sample or the starter house", () => {
    expect(validateFinishes(buildSampleHouse("2026-01-01T00:00:00.000Z")).filter((issue) => issue.severity === "error")).toEqual([]);
    expect(validateFinishes(buildDefaultHouse("2026-01-01T00:00:00.000Z")).filter((issue) => issue.severity !== "info")).toEqual([]);
  });
});

