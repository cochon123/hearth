import { describe, expect, it } from "vitest";
import { applyCommand, createHistory, undo } from "@/core/commands/history";
import { createReduce } from "@/core/commands/reducer";
import type { RoomType } from "@/core/model/defaults";
import type { DoorElement, HouseElement, RoofElement, RoomElement, WallElement, WindowElement } from "@/core/model/elements";
import { safeParseElement } from "@/core/model/schema";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import { buildSampleHouse } from "@/systems/sample";
import type { FurnishingElement } from "@/systems/furnishings/elements";
import type { PlumbingFixtureElement } from "@/systems/plumbing/elements";
import { finishMaterial } from "./catalog";
import { finishesCommands } from "./commands";
import { describeFinishes, describeSurface } from "./describe";
import "./elements";
import { furnishingFinishRoles } from "./defaults";
import { createFinishResolver, resolveWallFaceRoom, wallFaceLabel } from "./resolve";

import type { FinishElement } from "./types";

const reduce = createReduce(finishesCommands);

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

describe("finish schema", () => {
  const base = {
    id: "finish_1",
    kind: "finishes.finish",
    systemId: "finishes",
    levelId: "lvl_1",
    hostId: "room_1",
    surface: "floor",
    materialId: "wood-oak",
    rotationDeg: 90,
  };

  it("round-trips and normalises colour", () => {
    const parsed = safeParseElement({ ...base, color: "#AABBCC", upToMm: 1200, surface: "walls" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data).toMatchObject({ color: "#aabbcc", upToMm: 1200, materialId: "wood-oak", hostId: "room_1" });
    const again = safeParseElement(JSON.parse(JSON.stringify(parsed.data)));
    expect(again.ok).toBe(true);
  });

  it("rejects a missing host, a bad colour, and a zero height", () => {
    expect(safeParseElement({ ...base, hostId: undefined }).ok).toBe(false);
    expect(safeParseElement({ ...base, color: "#abc" }).ok).toBe(false);
    expect(safeParseElement({ ...base, upToMm: 0, surface: "walls" }).ok).toBe(false);
    expect(safeParseElement({ ...base, materialId: "not-a-finish" }).ok).toBe(false);
    expect(safeParseElement({ ...base, surface: "ceiling-rose" }).ok).toBe(false);
  });
});

describe("finish resolver", () => {
  it("finds the room on the inside face and calls the outside face outside", () => {
    const { model } = box();
    expect(resolveWallFaceRoom(model, "wall_n", "right")).toBe("room_1");
    expect(resolveWallFaceRoom(model, "wall_n", "left")).toBeNull();
    expect(wallFaceLabel(model, "wall_n", "right")).toBe("faces the Bedroom");
    expect(wallFaceLabel(model, "wall_n", "left")).toBe("outside");
  });

  it("prefers a chosen face, then the room's walls, then the envelope, then a default", () => {
    let { model } = box();
    model = put(model, finish("fin_room", "room_1", "walls", "wallpaper-linen"));
    const viaRoom = createFinishResolver(model);
    expect(viaRoom.surface("wall_n", "right")[0]).toMatchObject({ materialId: "wallpaper-linen", source: "room" });
    expect(viaRoom.surface("wall_n", "left")[0]).toMatchObject({ materialId: "render-smooth", source: "envelope" });
    expect(viaRoom.surface("room_1", "floor")[0]).toMatchObject({ materialId: "wood-oak", source: "default" });

    model = put(model, finish("fin_face", "wall_n", "right", "paint-matte", { color: "#87ceeb" }));
    const viaFace = createFinishResolver(model);
    expect(viaFace.surface("wall_n", "right")).toEqual([
      expect.objectContaining({ materialId: "paint-matte", color: "#87ceeb", source: "chosen", finishId: "fin_face" }),
    ]);
  });

  it("maps cladding, and masonry with no cladding, to an outside finish", () => {
    const { model } = box();
    const timber = {
      ...model,
      settings: {
        ...model.settings,
        envelope: { wall: { layers: [{ material: "timber-cladding" as const, thicknessMm: 20 }] } },
      },
    };
    expect(createFinishResolver(timber).surface("wall_n", "left")[0]).toMatchObject({
      materialId: "timber-horizontal",
      source: "envelope",
    });
    const masonry = {
      ...model,
      settings: {
        ...model.settings,
        envelope: { wall: { layers: [{ material: "concrete-block" as const, thicknessMm: 190 }] } },
      },
    };
    expect(createFinishResolver(masonry).surface("wall_n", "left")[0]?.materialId).toBe("brick-buff");
  });

  it("tiles wet rooms to 1200 and a shower face to 2100", () => {
    const bathBox = box("bathroom", "Bath");
    let model = bathBox.model;
    const { levelId } = bathBox;
    const plain = createFinishResolver(model).surface("wall_n", "right");
    expect(plain[0]).toMatchObject({ materialId: "tile-subway", upToMm: 1200, source: "default" });
    expect(plain[1]).toMatchObject({ materialId: "paint-satin", source: "default" });
    expect(plain[1]?.upToMm).toBeUndefined();

    model = put(model, shower(levelId, { x: 2000, y: 2600 }));
    const wet = createFinishResolver(model);
    expect(wet.surface("wall_s", "right")[0]).toMatchObject({ materialId: "tile-subway", upToMm: 2100 });
    expect(wet.surface("wall_n", "right")[0]).toMatchObject({ upToMm: 1200 });
    expect(wet.surface("room_1", "floor")[0]?.materialId).toBe("tile-porcelain-large");
    expect(wet.surface("room_1", "ceiling")[0]).toMatchObject({ materialId: "paint-satin", color: "#f6f5f2" });
  });

  it("gives a kitchen work wall a paint, tile, paint backsplash", () => {
    const kitchenBox = box("kitchen", "Kitchen");
    let model = kitchenBox.model;
    const { levelId } = kitchenBox;
    model = put(model, cabinet(levelId, { x: 2000, y: 400 }));
    const resolver = createFinishResolver(model);
    const splash = resolver.surface("wall_n", "right");
    expect(splash.map((band) => band.materialId)).toEqual(["paint-eggshell", "tile-subway", "paint-eggshell"]);
    expect(splash.map((band) => band.upToMm ?? null)).toEqual([900, 1500, null]);
    expect(resolver.surface("wall_s", "right")).toEqual([
      expect.objectContaining({ materialId: "paint-eggshell", source: "default" }),
    ]);
  });

  it("clips a chosen band and lets the rest of the chain show above it", () => {
    let { model } = box();
    model = put(model, finish("fin_room", "room_1", "walls", "wallpaper-linen", { upToMm: 1500 }));
    model = put(model, finish("fin_face", "wall_n", "right", "tile-subway", { upToMm: 600 }));
    const stack = createFinishResolver(model).surface("wall_n", "right");
    expect(stack.map((band) => [band.materialId, band.upToMm ?? null, band.source])).toEqual([
      ["tile-subway", 600, "chosen"],
      ["wallpaper-linen", 1500, "room"],
      ["paint-matte", null, "default"],
    ]);
  });

  it("preserves the extent and provenance of a short chosen tile band", () => {
    let { model } = box("bathroom", "Bath");
    model = put(model, finish("fin_face", "wall_n", "right", "tile-subway", { upToMm: 400 }));
    const stack = createFinishResolver(model).surface("wall_n", "right");
    expect(stack.map((band) => [band.materialId, band.upToMm ?? null, band.source])).toEqual([
      ["tile-subway", 400, "chosen"],
      ["tile-subway", 1200, "default"],
      ["paint-satin", null, "default"],
    ]);
  });

  it("keeps different room finishes along a continuous wall and counts their actual areas", () => {
    const { model } = box("bathroom");
    const wall = { ...(model.elements.wall_n as WallElement), b: { x: 8000, y: 0 } };
    const bath = { ...(model.elements.room_1 as RoomElement), polygon: [{ x: 100, y: 100 }, { x: 3900, y: 100 }, { x: 3900, y: 2900 }, { x: 100, y: 2900 }] };
    const bedroom: RoomElement = { ...bath, id: "bedroom", roomType: "bedroom", polygon: [{ x: 4100, y: 100 }, { x: 7900, y: 100 }, { x: 7900, y: 2900 }, { x: 4100, y: 2900 }] };
    model.elements = { [wall.id]: wall, [bath.id]: bath, [bedroom.id]: bedroom };
    const resolver = createFinishResolver(model);
    expect(resolver.surface(wall.id, "right", { x: 2000, y: 0 })[0]?.materialId).toBe("tile-subway");
    expect(resolver.surface(wall.id, "right", { x: 6000, y: 0 })[0]?.materialId).toBe("paint-matte");
    // (how much of each is laid is the material list's: packages/checks/src/quantity-lines.test.ts)
    const painted = reduce(model, { type: "finishes.set", payload: { hostId: bedroom.id, surface: "walls", materialId: "paint-matte", color: "#112233" } });
    expect(createFinishResolver(painted).surface(wall.id, "right", { x: 6000, y: 0 })[0]?.color).toBe("#112233");
    expect(createFinishResolver(painted).surface(wall.id, "right", { x: 2000, y: 0 })[0]?.materialId).toBe("tile-subway");
  });

  it("keeps a rotated chosen band separate from the same unrotated material", () => {
    let { model } = box("bathroom");
    model = put(model, finish("fin_face", "wall_n", "right", "tile-subway", { upToMm: 400, rotationDeg: 90 }));
    const stack = createFinishResolver(model).surface("wall_n", "right");
    expect(stack[0]).toMatchObject({ upToMm: 400, rotationDeg: 90, source: "chosen" });
    expect(stack[1]).toMatchObject({ upToMm: 1200, source: "default" });
    expect(stack[1]?.rotationDeg).toBeUndefined();
  });

  it("picks floors, doors, windows, roofs, and furnishing roles", () => {
    const garageBox = box("garage", "Garage");
    let model = garageBox.model;
    const { levelId } = garageBox;
    expect(createFinishResolver(model).surface("room_1", "floor")[0]?.materialId).toBe("concrete-polished");
    const lobby = box("lobby", "Lobby");
    expect(createFinishResolver(lobby.model).surface("room_1", "floor")[0]?.materialId).toBe("tile-porcelain-large");

    model = put(model, door("door_ext", levelId, "wall_n"));
    model = put(model, {
      id: "wall_part",
      kind: "wall",
      systemId: "architecture",
      levelId,
      a: { x: 2000, y: 0 },
      b: { x: 2000, y: 3000 },
      thicknessMm: 100,
      heightMm: 2700,
      isLoadBearing: false,
      wallRole: "internal",
    });
    model = put(model, door("door_in", levelId, "wall_part"));
    model = put(model, windowEl("win_1", levelId, "wall_n"));
    model = put(model, roof(levelId));
    model = put(model, sofa(levelId));
    const resolver = createFinishResolver(model);
    expect(resolver.surface("door_ext", "leaf")[0]?.materialId).toBe("wood-oak");
    expect(resolver.surface("door_ext", "frame")[0]?.materialId).toBe("frame-aluminium");
    expect(resolver.surface("door_in", "leaf")[0]?.materialId).toBe("paint-eggshell");
    expect(resolver.surface("door_in", "frame")[0]?.materialId).toBe("paint-eggshell");
    expect(resolver.surface("win_1", "frame")[0]?.materialId).toBe("frame-aluminium");
    expect(resolver.surface("roof_1", "covering")[0]).toMatchObject({ materialId: "roof-shingle", source: "default" });
    expect(resolver.surface("sofa_1", "body")[0]).toMatchObject({ materialId: "fabric-linen", color: "#ddd4c6", source: "default" });
    expect(resolver.surface("sofa_1", "accent")[0]?.materialId).toBe("wood-oak");
    expect(furnishingFinishRoles("sofa-3")).toEqual({ body: "upholstery", accent: "legs" });
    expect(furnishingFinishRoles("base-cabinet")).toEqual({ body: "cabinets", accent: "worktop" });
    expect(furnishingFinishRoles("nope")).toEqual({ body: "the main finish", accent: "the trim" });

    const cold = { ...model, settings: { ...model.settings, climate: "cold" as const } };
    expect(createFinishResolver(cold).surface("roof_1", "covering")[0]?.materialId).toBe("roof-standing-seam");
    const hot = {
      ...model,
      settings: { ...model.settings, climate: "hot-dry" as const },
      elements: { ...model.elements, roof_1: { ...roof(levelId), roofType: "hip" as const } },
    };
    expect(createFinishResolver(hot).surface("roof_1", "covering")[0]?.materialId).toBe("roof-clay-tile");
    const flat = {
      ...model,
      elements: { ...model.elements, roof_1: { ...roof(levelId), roofType: "flat" as const, pitchDeg: 0 } },
    };
    expect(createFinishResolver(flat).surface("roof_1", "covering")[0]).toMatchObject({
      materialId: "roof-gravel",
      source: "default",
    });
  });
});

describe("finish commands", () => {
  it("upserts, resolves a room to a side, and rejects impossible finishes", () => {
    const sided = box();
    let model = sided.model;
    const { roomId } = sided;
    model = reduce(model, {
      type: "finishes.set",
      payload: { hostId: "wall_n", towardRoomId: roomId, materialId: "paint-matte", color: "#87CEEB" },
    });
    const applied = Object.values(model.elements).filter((el) => el.kind === "finishes.finish") as FinishElement[];
    expect(applied).toHaveLength(1);
    expect(applied[0]).toMatchObject({ hostId: "wall_n", surface: "right", color: "#87ceeb", levelId: model.levels[0]!.id });

    model = reduce(model, {
      type: "finishes.set",
      payload: { hostId: "wall_n", surface: "right", materialId: "paint-eggshell", color: "#ffffff" },
    });
    expect(Object.values(model.elements).filter((el) => el.kind === "finishes.finish")).toHaveLength(1);
    expect(createFinishResolver(model).surface("wall_n", "right")[0]).toMatchObject({
      materialId: "paint-eggshell",
      color: "#ffffff",
    });

    expect(() =>
      reduce(model, {
        type: "finishes.set",
        payload: { hostId: "room_1", surface: "floor", materialId: "wood-oak", color: "#ff0000" },
      }),
    ).toThrow(/natural colour/);
    expect(() =>
      reduce(model, {
        type: "finishes.set",
        payload: { hostId: "wall_n", surface: "left", materialId: "paint-matte" },
      }),
    ).toThrow(/does not belong/);
    expect(() =>
      reduce(model, {
        type: "finishes.set",
        payload: { hostId: "wall_n", surface: "walls", materialId: "paint-matte" },
      }),
    ).toThrow(/room/);
    expect(() =>
      reduce(model, {
        type: "finishes.set",
        payload: { hostId: "room_1", surface: "floor", materialId: "wood-oak", upToMm: 1000 },
      }),
    ).toThrow(/height/i);
    expect(() =>
      reduce(model, {
        type: "finishes.set",
        payload: { hostId: "wall_n", towardRoomId: "room_missing", materialId: "paint-matte" },
      }),
    ).toThrow(/not there|does not face/);
    expect(() =>
      reduce(model, { type: "finishes.set", payload: { hostId: "missing", surface: "floor", materialId: "wood-oak" } }),
    ).toThrow(/not there/);
  });

  it("copies, clears, deletes with the host, and undoes", () => {
    const copiedBox = box();
    let model = copiedBox.model;
    const { levelId } = copiedBox;
    const other: RoomElement = {
      id: "room_2",
      kind: "room",
      systemId: "architecture",
      levelId,
      name: "Other bedroom",
      roomType: "bedroom",
      polygon: [
        { x: 100, y: 100 },
        { x: 3900, y: 100 },
        { x: 3900, y: 2900 },
        { x: 100, y: 2900 },
      ],
    };
    model = put(model, other);
    model = reduce(model, {
      type: "finishes.set",
      payload: { hostId: "room_1", surface: "floor", materialId: "wood-herringbone" },
    });
    model = reduce(model, {
      type: "finishes.copy",
      payload: { fromHostId: "room_1", fromSurface: "floor", toHostIds: ["room_2"] },
    });
    expect(createFinishResolver(model).surface("room_2", "floor")[0]).toMatchObject({
      materialId: "wood-herringbone",
      source: "chosen",
    });

    const copied = model;
    const removed = reduce(copied, { type: "element.remove", payload: { id: "room_2" } });
    expect(
      Object.values(removed.elements).some((el) => el.kind === "finishes.finish" && (el as FinishElement).hostId === "room_2"),
    ).toBe(false);

    const cleared = reduce(copied, { type: "finishes.clear", payload: { hostId: "room_1", surface: "floor" } });
    expect(createFinishResolver(cleared).surface("room_1", "floor")[0]?.source).toBe("default");

    let history = createHistory(box().model);
    history = applyCommand(
      history,
      { type: "finishes.set", payload: { hostId: "room_1", surface: "ceiling", materialId: "paint-matte", color: "#87ceeb" } },
      reduce,
    );
    expect(createFinishResolver(history.present).surface("room_1", "ceiling")[0]?.color).toBe("#87ceeb");
    history = undo(history);
    expect(createFinishResolver(history.present).surface("room_1", "ceiling")[0]?.source).toBe("default");
  });
});

describe("finish schedule", () => {
  it("describes a room, a chosen colour, and a wet-room band", () => {
    let { model } = box("bathroom", "Bath");
    expect(describeSurface(model, "room_1", "floor")).toBe("Large porcelain tile, Hearth's pick");
    expect(describeSurface(model, "wall_n", "right")).toBe(
      "Satin bathroom paint over subway tile to 1200 mm, Hearth's pick",
    );
    model = reduce(model, {
      type: "finishes.set",
      payload: { hostId: "room_1", surface: "walls", materialId: "paint-matte", color: "#87ceeb" },
    });
    expect(describeSurface(model, "room_1", "walls")).toBe("Matte paint #87ceeb, chosen");
    const text = describeFinishes(model);
    expect(text.startsWith("Bath walls — Matte paint #87ceeb, chosen")).toBe(true);
    expect(text).toContain("Bath — floor: Large porcelain tile; walls: Matte paint #87ceeb (chosen); ceiling: Satin bathroom paint");
    expect(describeFinishes(model, { maxLines: 1 })).toBe("Bath walls — Matte paint #87ceeb, chosen");
    expect(describeFinishes(buildSampleHouse("2026-01-01T00:00:00.000Z"))).toContain("Kitchen");
  });
});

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

function cabinet(levelId: string, position: { x: number; y: number }): FurnishingElement {
  return {
    id: "furn_cab",
    kind: "furnishings.object",
    systemId: "furnishings",
    levelId,
    objectType: "base-cabinet",
    position,
    rotation: 0,
    widthMm: 800,
    depthMm: 600,
    heightMm: 900,
    elevationMm: 0,
  };
}

function door(id: string, levelId: string, wallId: string): DoorElement {
  return {
    id,
    kind: "door",
    systemId: "architecture",
    levelId,
    hostId: wallId,
    wallId,
    offsetMm: 500,
    widthMm: 910,
    heightMm: 2100,
    swing: "left",
    doorType: "single",
  };
}

function windowEl(id: string, levelId: string, wallId: string): WindowElement {
  return {
    id,
    kind: "window",
    systemId: "architecture",
    levelId,
    hostId: wallId,
    wallId,
    offsetMm: 1000,
    widthMm: 1200,
    heightMm: 1200,
    sillHeightMm: 900,
  };
}

function roof(levelId: string): RoofElement {
  return {
    id: "roof_1",
    kind: "roof",
    systemId: "architecture",
    levelId,
    polygon: [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
      { x: 4000, y: 3000 },
      { x: 0, y: 3000 },
    ],
    pitchDeg: 30,
    roofType: "gable",
  };
}

function sofa(levelId: string): FurnishingElement {
  return {
    id: "sofa_1",
    kind: "furnishings.object",
    systemId: "furnishings",
    levelId,
    objectType: "sofa-3",
    position: { x: 2000, y: 1500 },
    rotation: 0,
    widthMm: 2200,
    depthMm: 900,
    heightMm: 850,
    elevationMm: 0,
  };
}
