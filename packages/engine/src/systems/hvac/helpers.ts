import { distance, type Point2 } from "@/core/geometry/points";
import { distanceToPolygonBoundary, pointInPolygon, polygonCentroid } from "@/core/geometry/polygons";
import {
  distanceToSegment,
  pointAlongSegment,
  projectPointOnSegment,
} from "@/core/geometry/segments";
import { isRoom, isWall, isWindow } from "@/core/model/guards";
import type { HouseElement, RoomElement, WallElement, WindowElement } from "@/core/model/elements";
import { roomAreaMm2 } from "@/core/model/queries";
import type { HouseModel } from "@/core/model/types";
import { mm2ToM2 } from "@/core/geometry/units";
import { openingCentre } from "@/systems/wall-snap";
import { levelHeightMm } from "@/systems/levels";
import { plantCoolingIn } from "./plant-core";
import { tagsOfRoomElement } from "@/systems/services/open-air";
import { adjacentEdgeOverlap, isConditionedFact, polygonEdges, type Cardinal, type PolyEdge } from "./load-core";
import {
  isHvacDuct,
  isHvacEquipment,
  isHvacRegister,
  isHvacThermostat,
  isHvacZone,
  type HvacDuctElement,
  type HvacEquipmentElement,
  type HvacRegisterElement,
  type HvacThermostatElement,
  type HvacZoneElement,
} from "./elements";

export type { Cardinal, PolyEdge };

export function isConditionedRoom(room: RoomElement): boolean {
  return isConditionedFact({ roomType: room.roomType, tags: tagsOfRoomElement(room) });
}

export function roomsOf(model: HouseModel, levelId?: string): RoomElement[] {
  return Object.values(model.elements).filter(
    (el): el is RoomElement => isRoom(el) && (levelId === undefined || el.levelId === levelId),
  );
}

export function hvacEquipmentOf(model: HouseModel, levelId?: string): HvacEquipmentElement[] {
  return Object.values(model.elements).filter(
    (el): el is HvacEquipmentElement =>
      isHvacEquipment(el) && (levelId === undefined || el.levelId === levelId),
  );
}

export function hvacRegistersOf(model: HouseModel, levelId?: string): HvacRegisterElement[] {
  return Object.values(model.elements).filter(
    (el): el is HvacRegisterElement =>
      isHvacRegister(el) && (levelId === undefined || el.levelId === levelId),
  );
}

export function hvacDuctsOf(model: HouseModel, levelId?: string): HvacDuctElement[] {
  return Object.values(model.elements).filter(
    (el): el is HvacDuctElement =>
      isHvacDuct(el) && (levelId === undefined || el.levelId === levelId),
  );
}

export function hvacThermostatsOf(model: HouseModel, levelId?: string): HvacThermostatElement[] {
  return Object.values(model.elements).filter(
    (el): el is HvacThermostatElement =>
      isHvacThermostat(el) && (levelId === undefined || el.levelId === levelId),
  );
}

export function hvacZonesOf(model: HouseModel): HvacZoneElement[] {
  return Object.values(model.elements).filter(isHvacZone);
}

export { polygonEdges, adjacentEdgeOverlap };

export function exteriorEdgesOf(
  model: HouseModel,
  room: RoomElement,
  peers: readonly RoomElement[] = roomsOf(model, room.levelId),
): PolyEdge[] {
  return polygonEdges(room.polygon).filter((edge) => {
    for (const other of peers) {
      if (other.id === room.id) continue;
      for (const otherEdge of polygonEdges(other.polygon)) {
        if (adjacentEdgeOverlap(edge, otherEdge) > 400) return false;
      }
    }
    return true;
  });
}

export { openingCentre };

export function windowsForRoom(
  model: HouseModel,
  room: RoomElement,
  candidates: readonly HouseElement[] = Object.values(model.elements),
): WindowElement[] {
  const out: WindowElement[] = [];
  for (const el of candidates) {
    if (!isWindow(el) || el.levelId !== room.levelId) continue;
    const wall = model.elements[el.wallId];
    if (!wall || !isWall(wall)) continue;
    const pos = openingCentre(wall, el);
    const n = {
      x: -(wall.b.y - wall.a.y),
      y: wall.b.x - wall.a.x,
    };
    const len = Math.hypot(n.x, n.y) || 1;
    const ux = n.x / len;
    const uy = n.y / len;
    const a = { x: pos.x + ux * 220, y: pos.y + uy * 220 };
    const b = { x: pos.x - ux * 220, y: pos.y - uy * 220 };
    if (pointInPolygon(a, room.polygon) || pointInPolygon(b, room.polygon) || pointInPolygon(pos, room.polygon)) {
      out.push(el);
    }
  }
  return out;
}

export function windowOnExterior(
  model: HouseModel,
  room: RoomElement,
  win: WindowElement,
): boolean {
  const wall = model.elements[win.wallId];
  if (!wall || !isWall(wall)) return false;
  const pos = openingCentre(wall, win);
  return exteriorEdgesOf(model, room).some((e) => distanceToSegment(pos, e.a, e.b) < 500);
}

export function containingRoom(
  model: HouseModel,
  point: Point2,
  levelId: string,
): RoomElement | undefined {
  let best: RoomElement | undefined;
  let bestArea = Infinity;
  for (const room of roomsOf(model, levelId)) {
    if (!pointInPolygon(point, room.polygon)) continue;
    const area = roomAreaMm2(room);
    if (area < bestArea) {
      best = room;
      bestArea = area;
    }
  }
  return best;
}

export function inwardFrom(room: RoomElement, point: Point2, distMm: number): Point2 {
  const c = polygonCentroid(room.polygon);
  const vx = c.x - point.x;
  const vy = c.y - point.y;
  const len = Math.hypot(vx, vy) || 1;
  const p = { x: point.x + (vx / len) * distMm, y: point.y + (vy / len) * distMm };
  if (pointInPolygon(p, room.polygon)) return p;
  return { x: point.x + (vx / len) * Math.min(distMm, len * 0.4), y: point.y + (vy / len) * Math.min(distMm, len * 0.4) };
}

export function ceilingMm(model: HouseModel, levelId: string): number {
  return levelHeightMm(model, levelId);
}

export function ductElevationMm(model: HouseModel, levelId: string): number {
  return Math.max(0, ceilingMm(model, levelId) - 300);
}

export function closestWall(
  model: HouseModel,
  levelId: string,
  point: Point2,
  maxDistMm = 450,
): { wall: WallElement; offsetMm: number; distanceMm: number } | null {
  let best: { wall: WallElement; offsetMm: number; distanceMm: number } | null = null;
  for (const el of Object.values(model.elements)) {
    if (el.levelId !== levelId || !isWall(el)) continue;
    const proj = projectPointOnSegment(point, el.a, el.b);
    const d = proj.onSegment ? proj.distanceMm : Math.min(distance(point, el.a), distance(point, el.b));
    if (d <= maxDistMm && (!best || d < best.distanceMm)) {
      best = { wall: el, offsetMm: Math.max(0, proj.offsetMm), distanceMm: d };
    }
  }
  return best;
}

export function wallPoint(wall: WallElement, offsetMm: number): Point2 {
  return pointAlongSegment(wall.a, wall.b, offsetMm);
}

export function wallAngleDeg(wall: WallElement): number {
  return (Math.atan2(wall.b.y - wall.a.y, wall.b.x - wall.a.x) * 180) / Math.PI;
}

export function devicePosition(
  el: { position: Point2; wallId?: string; offsetMm?: number },
  model: HouseModel,
): Point2 {
  if (el.wallId) {
    const wall = model.elements[el.wallId];
    if (wall && isWall(wall) && typeof el.offsetMm === "number") {
      return wallPoint(wall, el.offsetMm);
    }
  }
  return el.position;
}

export function findUtilityRoom(model: HouseModel): RoomElement | undefined {
  const ranked = roomsOf(model).filter((r) => r.roomType === "garage" || r.roomType === "laundry");
  ranked.sort((a, b) => {
    const score = (r: RoomElement) => (r.roomType === "garage" ? 0 : 1);
    return score(a) - score(b) || roomAreaMm2(b) - roomAreaMm2(a);
  });
  return ranked[0];
}

export function findPlantEquipment(model: HouseModel, levelId?: string): HvacEquipmentElement | undefined {
  const all = hvacEquipmentOf(model);
  const plant = all.filter(
    (e) =>
      e.equipmentType === "air-handler" ||
      e.equipmentType === "furnace" ||
      e.equipmentType === "heat-pump-outdoor",
  );
  const same = levelId ? plant.filter((e) => e.levelId === levelId) : plant;
  return (
    same.find((e) => e.equipmentType === "air-handler") ??
    same.find((e) => e.equipmentType === "furnace") ??
    same[0] ??
    plant.find((e) => e.equipmentType === "air-handler") ??
    plant[0]
  );
}

export function lShape(from: Point2, to: Point2, horizontalFirst = true): Point2[] {
  if (Math.abs(from.x - to.x) < 40 || Math.abs(from.y - to.y) < 40) {
    return [from, to];
  }
  return horizontalFirst
    ? [from, { x: to.x, y: from.y }, to]
    : [from, { x: from.x, y: to.y }, to];
}

export function closestOnPolyline(points: readonly Point2[], p: Point2): Point2 {
  let best = points[0] ?? p;
  let bestD = Infinity;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const proj = projectPointOnSegment(p, a, b);
    const pt = proj.onSegment ? proj.point : distance(p, a) < distance(p, b) ? a : b;
    const d = distance(p, pt);
    if (d < bestD) {
      bestD = d;
      best = pt;
    }
  }
  return best;
}

export function roomAreaM2(room: RoomElement): number {
  return mm2ToM2(roomAreaMm2(room));
}

export function kwToW(kw: number): number {
  return kw * 1000;
}

export function btuhToW(btuh: number): number {
  return btuh * 0.29307107;
}

export function snapToHvacDevice(
  model: HouseModel,
  levelId: string,
  point: Point2,
  maxDistMm = 280,
): { id: string; point: Point2; distanceMm: number } | null {
  let best: { id: string; point: Point2; distanceMm: number } | null = null;
  const consider = (id: string, pos: Point2) => {
    const d = distance(point, pos);
    if (d <= maxDistMm && (!best || d < best.distanceMm)) best = { id, point: pos, distanceMm: d };
  };
  for (const el of hvacEquipmentOf(model, levelId)) consider(el.id, devicePosition(el, model));
  for (const el of hvacRegistersOf(model, levelId)) consider(el.id, el.position);
  return best;
}

/** True when `position` is in the room or on its perimeter (within 500 mm of a corner); with a storey, the room has to be on it. */
export function inOrNearRoom(model: HouseModel, roomId: string, position: { x: number; y: number }, levelId?: string): boolean {
  const room = model.elements[roomId];
  if (!room || !isRoom(room)) return false;
  // Storeys stack: a fan upstairs sits over the room below in plan.
  if (levelId !== undefined && levelId !== room.levelId) return false;
  if (pointInPolygon(position, room.polygon)) return true;
  // Allow wall-mounted gear sitting on the room's perimeter.
  return room.polygon.some((p) => distance(p, position) < 500);
}

/**
 * Wall-snapped registers sit on wall faces just outside the room polygon. Grant the same 350 mm association rooms already use for openings so a register drawn on its room's wall still counts, but
 * only when the label agrees, so a register near room B labelled A still mismatches.
 */
const REGISTER_ROOM_SNAP_MM = 350;

export function registerRoomFor(
  model: HouseModel,
  rooms: ReturnType<typeof roomsOf>,
  reg: { levelId: string; position: { x: number; y: number }; roomId?: string },
): ReturnType<typeof roomsOf>[number] | undefined {
  const inside = rooms.find((r) => r.levelId === reg.levelId && pointInPolygon(reg.position, r.polygon));
  if (inside) return inside;
  if (!reg.roomId) return undefined;
  const claimed = model.elements[reg.roomId];
  if (!claimed || !isRoom(claimed) || claimed.levelId !== reg.levelId) return undefined;
  if (distanceToPolygonBoundary(reg.position, claimed.polygon) > REGISTER_ROOM_SNAP_MM) return undefined;
  return claimed;
}

/** What the plant of the house cools, watts. */
export function plantCoolingW(model: HouseModel): number {
  return plantCoolingIn(
    hvacEquipmentOf(model).map((e) => ({
      kind: e.equipmentType,
      capacityW: e.capacityKw === undefined ? undefined : kwToW(e.capacityKw),
      capacityBtuh: e.capacityBtuh,
      cfm: e.cfm,
    })),
  );
}
