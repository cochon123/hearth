import type { Point2 } from "@/core/geometry/points";
import type { RoomType } from "@/core/model/defaults";
import type {
  BeamElement,
  DoorElement,
  HouseElement,
  Lintel,
  PostElement,
  RoofElement,
  RoomElement,
  WallElement,
  WindowElement,
} from "@/core/model/elements";
import type { ClimatePreset } from "@/core/model/settings";
import type { HouseModel } from "@/core/model/types";

/** Small builders for hand-made houses in structure tests. Millimetres. */

export const GROUND = "lvl_g";
export const UPPER = "lvl_u";
const STOREY_MM = 2700;

export function wall(
  id: string,
  levelId: string,
  a: Point2,
  b: Point2,
  wallRole: WallElement["wallRole"],
  isLoadBearing: boolean,
  thicknessMm = wallRole === "external" ? 200 : 100,
): WallElement {
  return {
    id, kind: "wall", systemId: "architecture", levelId, a, b, thicknessMm, heightMm: STOREY_MM, isLoadBearing, wallRole,
  };
}

export function room(id: string, levelId: string, roomType: RoomType, x0: number, y0: number, x1: number, y1: number): RoomElement {
  return {
    id, kind: "room", systemId: "architecture", levelId, name: id, roomType,
    polygon: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }],
  };
}

export function windowOn(id: string, w: WallElement, offsetMm: number, widthMm: number, lintel?: Lintel): WindowElement {
  return {
    id, kind: "window", systemId: "architecture", levelId: w.levelId, hostId: w.id, wallId: w.id,
    offsetMm, widthMm, heightMm: 1200, sillHeightMm: 900, ...(lintel ? { lintel } : {}),
  };
}

export function doorOn(id: string, w: WallElement, offsetMm: number, widthMm: number, lintel?: Lintel): DoorElement {
  return {
    id, kind: "door", systemId: "architecture", levelId: w.levelId, hostId: w.id, wallId: w.id,
    offsetMm, widthMm, heightMm: 2100, swing: "left", doorType: "single", ...(lintel ? { lintel } : {}),
  };
}

export function beam(id: string, levelId: string, a: Point2, b: Point2, depthMm = 300, widthMm = 90, material: BeamElement["material"] = "lvl"): BeamElement {
  return { id, kind: "beam", systemId: "structure", levelId, a, b, widthMm, depthMm, material };
}

export function post(id: string, levelId: string, position: Point2, sizeMm = 140, heightMm = STOREY_MM, material: PostElement["material"] = "timber"): PostElement {
  return { id, kind: "post", systemId: "structure", levelId, position, sizeMm, heightMm, material };
}

export function roof(id: string, levelId: string, polygon: Point2[], roofType: RoofElement["roofType"] = "hip"): RoofElement {
  return { id, kind: "roof", systemId: "architecture", levelId, polygon, pitchDeg: roofType === "flat" ? 0 : 25, roofType };
}

export function rectPoly(x0: number, y0: number, x1: number, y1: number): Point2[] {
  return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
}

export function houseOf(elements: HouseElement[], levels: 1 | 2 = 2, climate: ClimatePreset = "mixed"): HouseModel {
  const record: Record<string, HouseElement> = {};
  for (const el of elements) record[el.id] = el;
  return {
    schemaVersion: 1,
    id: "h_test",
    name: "Test house",
    levels: [
      { id: GROUND, name: "Ground", elevationMm: 0, heightMm: STOREY_MM, order: 0 },
      ...(levels === 2 ? [{ id: UPPER, name: "Upper", elevationMm: STOREY_MM, heightMm: STOREY_MM, order: 1 }] : []),
    ],
    elements: record,
    settings: { climate },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

/** Outside walls of a rectangle from (0,0) to (w,d), all four marked as given. */
export function shell(levelId: string, prefix: string, w: number, d: number, bearing = true): WallElement[] {
  return [
    wall(`${prefix}_n`, levelId, { x: 0, y: 0 }, { x: w, y: 0 }, "external", bearing),
    wall(`${prefix}_e`, levelId, { x: w, y: 0 }, { x: w, y: d }, "external", bearing),
    wall(`${prefix}_s`, levelId, { x: w, y: d }, { x: 0, y: d }, "external", bearing),
    wall(`${prefix}_w`, levelId, { x: 0, y: d }, { x: 0, y: 0 }, "external", bearing),
  ];
}

/**
 * A two-storey 8 m x 6 m house framed correctly: bearing outside walls on
 * both floors, a bearing spine at y = 3 m on both floors (so no span passes
 * 3 m), a hip roof, and modest openings. Every structure rule passes.
 */
export function framedHouse(): HouseModel {
  const w = 8000;
  const d = 6000;
  const south = wall("g_s", GROUND, { x: w, y: d }, { x: 0, y: d }, "external", true);
  const northUp = wall("u_n", UPPER, { x: 0, y: 0 }, { x: w, y: 0 }, "external", true);
  const southUp = wall("u_s", UPPER, { x: w, y: d }, { x: 0, y: d }, "external", true);
  return houseOf([
    ...shell(GROUND, "g", w, d).map((el) => (el.id === "g_s" ? south : el)),
    wall("g_spine", GROUND, { x: 0, y: 3000 }, { x: w, y: 3000 }, "internal", true),
    room("g_room_a", GROUND, "living", 100, 100, w - 100, 2950),
    room("g_room_b", GROUND, "kitchen", 100, 3050, w - 100, d - 100),
    windowOn("g_win_1", south, 1000, 1200),
    windowOn("g_win_2", south, 5000, 1200),
    ...shell(UPPER, "u", w, d).map((el) => (el.id === "u_n" ? northUp : el.id === "u_s" ? southUp : el)),
    wall("u_spine", UPPER, { x: 0, y: 3000 }, { x: w, y: 3000 }, "internal", true),
    room("u_room_a", UPPER, "bedroom", 100, 100, w - 100, 2950),
    room("u_room_b", UPPER, "bedroom", 100, 3050, w - 100, d - 100),
    windowOn("u_win_1", southUp, 1500, 1200),
    windowOn("u_win_2", southUp, 5000, 1200),
    windowOn("u_win_3", northUp, 1500, 1200),
    windowOn("u_win_4", northUp, 5000, 1200),
    roof("roof", UPPER, rectPoly(0, 0, w, d)),
  ]);
}

/** Same house with every bearing flag cleared and every header dropped. */
export function withoutBearingFlags(model: HouseModel): HouseModel {
  const elements: Record<string, HouseElement> = {};
  for (const [id, el] of Object.entries(model.elements)) {
    if (el.kind === "wall") elements[id] = { ...el, isLoadBearing: false };
    else if (el.kind === "door" || el.kind === "window") {
      const { lintel: _drop, ...rest } = el;
      void _drop;
      elements[id] = rest as HouseElement;
    } else elements[id] = el;
  }
  return { ...model, elements };
}

export function withElements(model: HouseModel, ...extra: HouseElement[]): HouseModel {
  const elements = { ...model.elements };
  for (const el of extra) elements[el.id] = el;
  return { ...model, elements };
}

export function withoutElements(model: HouseModel, ...ids: string[]): HouseModel {
  const elements = { ...model.elements };
  for (const id of ids) delete elements[id];
  return { ...model, elements };
}
