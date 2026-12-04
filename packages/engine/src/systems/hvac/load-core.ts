/**
 * The room loads of a house as an algorithm on plain facts (rooms, windows, the envelope's heat loss, the storeys), with no house shape in it. The old house (`loads.ts`, which the editor's commands
 * still ask) and the compiled building (`@hearth/compiler`'s `hvac` product) both give it their facts, so there is one definition of a room's load.
 *
 * A simplified Manual-J: floor, infiltration and walls per square or linear metre and windows per square metre, set for a code-level timber frame, insulated loft and slab and scaled by how the
 * house's own envelope compares; windows by the way they face.
 */
import type { Point2 } from "../../core/geometry/points";
import { distanceToSegment, projectPointOnSegment, segmentDirection, segmentLength } from "../../core/geometry/segments";
import { pointInPolygon, polygonArea, polygonCentroid } from "../../core/geometry/polygons";
import { mm2ToM2 } from "../../core/geometry/units";
import { assemblyU, defaultGlazing, sizedPreset, windowU } from "../../core/envelope";
import type { ClimatePreset } from "../../core/model/settings";
import { OVERSIZE_CAP, ROUND_DUCT_TABLE, WATTS_PER_CFM, WATTS_PER_TON } from "./catalog";

export type Cardinal = "north" | "east" | "south" | "west";
export interface PolyEdge {
  a: Point2;
  b: Point2;
}

/** Simplified Manual-J baselines. Floor/infiltration in W/m², walls in W/m, windows in W/m². */
export interface ClimateCoeffs {
  floorHeatingWm2: number;
  floorCoolingWm2: number;
  infiltrationWm2: number;
  wallHeatingWm: number;
  wallCoolingWm: number;
  windowHeatingWm2: number;
  windowCoolingWm2: number;
}

export const CLIMATE_COEFFS: Record<ClimatePreset, ClimateCoeffs> = {
  cold: { floorHeatingWm2: 70, floorCoolingWm2: 32, infiltrationWm2: 10, wallHeatingWm: 28, wallCoolingWm: 10, windowHeatingWm2: 90, windowCoolingWm2: 130 },
  mixed: { floorHeatingWm2: 45, floorCoolingWm2: 50, infiltrationWm2: 6, wallHeatingWm: 18, wallCoolingWm: 16, windowHeatingWm2: 55, windowCoolingWm2: 160 },
  "hot-humid": { floorHeatingWm2: 18, floorCoolingWm2: 78, infiltrationWm2: 10, wallHeatingWm: 8, wallCoolingWm: 24, windowHeatingWm2: 28, windowCoolingWm2: 210 },
  "hot-dry": { floorHeatingWm2: 22, floorCoolingWm2: 68, infiltrationWm2: 5, wallHeatingWm: 10, wallCoolingWm: 20, windowHeatingWm2: 26, windowCoolingWm2: 195 },
};

const COOL_ORIENT: Record<Cardinal, number> = { north: 0.65, east: 1.15, south: 1.0, west: 1.25 };
const HEAT_ORIENT: Record<Cardinal, number> = { north: 1.12, east: 1.0, south: 0.92, west: 1.0 };

const UNCONDITIONED_ROOM_TYPES: ReadonlySet<string> = new Set(["garage", "closet", "stair", "elevator", "lobby", "pantry"]);

/** A room is heated and cooled unless it is a store, a stair, or open to the sky. What it is for and whether it is open to the sky are the room's; its name is nobody's business here. */
export function isConditionedFact(room: { roomType: string; tags?: readonly string[] }): boolean {
  if (room.tags?.includes("envelope:open-to-sky")) return false;
  return !UNCONDITIONED_ROOM_TYPES.has(room.roomType);
}

export function polygonEdges(polygon: readonly Point2[]): PolyEdge[] {
  const edges: PolyEdge[] = [];
  if (polygon.length < 2) return edges;
  for (let i = 0; i < polygon.length; i += 1) edges.push({ a: polygon[i]!, b: polygon[(i + 1) % polygon.length]! });
  return edges;
}

/** Overlap length of two nearly-parallel edges within `maxGapMm`. */
export function adjacentEdgeOverlap(e1: PolyEdge, e2: PolyEdge, maxGapMm = 450): number {
  const d1 = segmentDirection(e1.a, e1.b);
  const d2 = segmentDirection(e2.a, e2.b);
  const mag = Math.hypot(d1.x, d1.y) * Math.hypot(d2.x, d2.y);
  if (mag === 0) return 0;
  const parallel = Math.abs(d1.x * d2.x + d1.y * d2.y) > 0.92;
  if (!parallel) return 0;
  const gap = (projectPointOnSegment(e1.a, e2.a, e2.b).distanceMm + projectPointOnSegment(e1.b, e2.a, e2.b).distanceMm) / 2;
  if (gap > maxGapMm) return 0;
  const len2 = segmentLength(e2.a, e2.b);
  const o1 = projectPointOnSegment(e1.a, e2.a, e2.b).offsetMm;
  const o2 = projectPointOnSegment(e1.b, e2.a, e2.b).offsetMm;
  const lo = Math.max(0, Math.min(o1, o2));
  const hi = Math.min(len2, Math.max(o1, o2));
  return Math.max(0, hi - lo);
}

export interface LoadRoomFact {
  id: string;
  name?: string;
  roomType: string;
  levelId: string;
  polygon: readonly Point2[];
  tags?: readonly string[];
}
/** A window as the load sees it: the wall it is in (its two ends), where its middle is, and how big it is. */
export interface LoadWindowFact {
  levelId: string;
  wallA: Point2;
  wallB: Point2;
  centre: Point2;
  widthMm: number;
  heightMm: number;
}
export interface LoadFacts {
  climate: ClimatePreset;
  /** What the house's envelope loses, W/m²K. */
  u: { wall: number; window: number; roof: number; floor: number };
  northDeg: number;
  /** The storeys, lowest first. */
  levels: readonly { id: string; heightMm: number }[];
  rooms: readonly LoadRoomFact[];
  windows: readonly LoadWindowFact[];
}

/** The edges of a room that no other room of its storey adjoins: the ones that face outside. */
export function exteriorEdgesIn(room: LoadRoomFact, peers: readonly LoadRoomFact[]): PolyEdge[] {
  return polygonEdges(room.polygon).filter((edge) => {
    for (const other of peers) {
      if (other.id === room.id) continue;
      for (const otherEdge of polygonEdges(other.polygon)) if (adjacentEdgeOverlap(edge, otherEdge) > 400) return false;
    }
    return true;
  });
}

/** The windows whose wall passes through a room: a point 220 mm either side of the window, or its middle, inside the outline. */
export function windowsOfRoom(room: LoadRoomFact, windows: readonly LoadWindowFact[]): LoadWindowFact[] {
  const out: LoadWindowFact[] = [];
  for (const win of windows) {
    if (win.levelId !== room.levelId) continue;
    const n = { x: -(win.wallB.y - win.wallA.y), y: win.wallB.x - win.wallA.x };
    const len = Math.hypot(n.x, n.y) || 1;
    const ux = n.x / len;
    const uy = n.y / len;
    const a = { x: win.centre.x + ux * 220, y: win.centre.y + uy * 220 };
    const b = { x: win.centre.x - ux * 220, y: win.centre.y - uy * 220 };
    if (pointInPolygon(a, room.polygon) || pointInPolygon(b, room.polygon) || pointInPolygon(win.centre, room.polygon)) out.push(win);
  }
  return out;
}

/**
 * How the house's envelope compares with the build-up the climate coefficients were set for (a code-level timber frame, insulated loft and slab): 1 means the same, 0.5 loses half as much heat.
 */
interface EnvelopeFactors {
  wall: number;
  window: number;
  roof: number;
  floor: number;
  northDeg: number;
  topLevelId?: string;
  lowestLevelId?: string;
}

function envelopeFactorsIn(facts: LoadFacts): EnvelopeFactors {
  const { climate, u } = facts;
  return {
    wall: u.wall / assemblyU(sizedPreset("timber-frame", climate), "wall"),
    window: u.window / windowU(defaultGlazing(climate)),
    roof: u.roof / assemblyU(sizedPreset("attic", climate), "roof"),
    floor: u.floor / assemblyU(sizedPreset("slab", climate), "floor"),
    northDeg: facts.northDeg,
    topLevelId: facts.levels[facts.levels.length - 1]?.id,
    lowestLevelId: facts.levels[0]?.id,
  };
}

/** Floor-area heating term scale: the roof over the top storey, the ground under the lowest. */
function exposureFactor(room: LoadRoomFact, f: EnvelopeFactors, heating: boolean): number {
  const parts: number[] = [];
  if (room.levelId === f.topLevelId) parts.push(f.roof);
  if (heating && room.levelId === f.lowestLevelId) parts.push(f.floor);
  if (!parts.length) return 1;
  return 0.5 + (0.5 * parts.reduce((a, b) => a + b, 0)) / parts.length;
}

/** Which way an outside edge of a room faces, true north taken from the site. */
function facing(room: LoadRoomFact, edge: PolyEdge, northDeg: number): Cardinal {
  const c = polygonCentroid(room.polygon as Point2[]);
  const dx = (edge.a.x + edge.b.x) / 2 - c.x;
  const dy = (edge.a.y + edge.b.y) / 2 - c.y;
  // Plan y grows down the screen; bearings run clockwise from the top of the plan.
  const planBearing = (Math.atan2(dx, -dy) * 180) / Math.PI;
  const bearing = (((planBearing - northDeg) % 360) + 360) % 360;
  if (bearing >= 315 || bearing < 45) return "north";
  if (bearing < 135) return "east";
  if (bearing < 225) return "south";
  return "west";
}

export interface RoomLoad {
  roomId: string;
  name: string;
  roomType: string;
  conditioned: boolean;
  areaM2: number;
  exteriorWallM: number;
  windowM2: number;
  heatingW: number;
  coolingW: number;
  cfm: number;
}

export interface HouseLoad {
  climate: ClimatePreset;
  rooms: RoomLoad[];
  heatingW: number;
  coolingW: number;
  cfm: number;
  suggestedCoolingW: number;
  suggestedTons: number;
  suggestedKw: number;
  trunkDiameterMm: number;
  branchDiameterMm: number;
}

export function roundDuctDiameterMm(cfm: number): number {
  const need = Math.max(0, cfm);
  for (const row of ROUND_DUCT_TABLE) if (need <= row.cfm) return row.diameterMm;
  return 400;
}

export function coolingWToCfm(coolingW: number): number {
  return coolingW / WATTS_PER_CFM;
}

function heightFactor(heightMm: number): number {
  return Math.min(1.4, Math.max(0.8, heightMm / 2700));
}

function windowLoad(room: LoadRoomFact, coeffs: ClimateCoeffs, f: EnvelopeFactors, exteriorEdges: readonly PolyEdge[], windows: readonly LoadWindowFact[]) {
  let heatingW = 0;
  let coolingW = 0;
  let windowM2 = 0;
  for (const win of windows) {
    if (!exteriorEdges.some((edge) => distanceToSegment(win.centre, edge.a, edge.b) < 500)) continue;
    const area = mm2ToM2(win.widthMm * win.heightMm);
    windowM2 += area;
    let orient: Cardinal = "south";
    const nearest = exteriorEdges
      .map((edge) => ({ edge, distance: Math.abs((edge.a.y + edge.b.y) / 2 - (win.wallA.y + win.wallB.y) / 2) }))
      .sort((a, b) => a.distance - b.distance)[0];
    if (nearest) orient = facing(room, nearest.edge, f.northDeg);
    heatingW += area * coeffs.windowHeatingWm2 * f.window * HEAT_ORIENT[orient];
    coolingW += area * coeffs.windowCoolingWm2 * COOL_ORIENT[orient];
  }
  return { heatingW, coolingW, windowM2 };
}

/** One room's load, from the edges that face outside and the windows in them. */
export function roomLoadIn(facts: LoadFacts, room: LoadRoomFact, peers: readonly LoadRoomFact[], windows: readonly LoadWindowFact[]): RoomLoad {
  const f = envelopeFactorsIn(facts);
  const coeffs = CLIMATE_COEFFS[facts.climate];
  const exteriorEdges = exteriorEdgesIn(room, peers);
  const conditioned = isConditionedFact(room);
  const areaM2 = mm2ToM2(polygonArea(room.polygon as Point2[]));
  const exteriorWallM = exteriorEdges.reduce((sum, edge) => sum + Math.hypot(edge.b.x - edge.a.x, edge.b.y - edge.a.y), 0) / 1000;
  const hf = heightFactor(facts.levels.find((l) => l.id === room.levelId)?.heightMm ?? 2700);
  const window = windowLoad(room, coeffs, f, exteriorEdges, windowsOfRoom(room, windows));
  let heatingW = 0;
  let coolingW = 0;
  if (conditioned) {
    heatingW = areaM2 * (coeffs.floorHeatingWm2 * exposureFactor(room, f, true) + coeffs.infiltrationWm2) * hf + exteriorWallM * coeffs.wallHeatingWm * f.wall + window.heatingW;
    coolingW = areaM2 * coeffs.floorCoolingWm2 * exposureFactor(room, f, false) * hf + exteriorWallM * coeffs.wallCoolingWm * f.wall + window.coolingW;
  }
  return { roomId: room.id, name: room.name ?? "Room", roomType: room.roomType, conditioned, areaM2, exteriorWallM, windowM2: window.windowM2, heatingW, coolingW, cfm: coolingWToCfm(coolingW) };
}

/** Every room's load and the house's total. */
export function houseLoadIn(facts: LoadFacts): HouseLoad {
  const byLevel = new Map<string, LoadRoomFact[]>();
  for (const room of facts.rooms) (byLevel.get(room.levelId) ?? byLevel.set(room.levelId, []).get(room.levelId)!).push(room);
  const rooms = facts.rooms.map((room) => roomLoadIn(facts, room, byLevel.get(room.levelId) ?? [], facts.windows));
  return houseLoadOf(facts.climate, rooms);
}

/** The house's total from its rooms' loads. */
export function houseLoadOf(climate: ClimatePreset, rooms: RoomLoad[]): HouseLoad {
  const heatingW = rooms.reduce((s, r) => s + r.heatingW, 0);
  const coolingW = rooms.reduce((s, r) => s + r.coolingW, 0);
  const cfm = coolingWToCfm(coolingW);
  const suggestedCoolingW = coolingW * OVERSIZE_CAP;
  const typicalRoomCfm = rooms.filter((r) => r.conditioned).reduce((s, r, _, arr) => s + r.cfm / (arr.length || 1), 0) || 100;
  return {
    climate,
    rooms,
    heatingW,
    coolingW,
    cfm,
    suggestedCoolingW,
    suggestedTons: suggestedCoolingW / WATTS_PER_TON,
    suggestedKw: suggestedCoolingW / 1000,
    trunkDiameterMm: roundDuctDiameterMm(cfm),
    branchDiameterMm: roundDuctDiameterMm(typicalRoomCfm),
  };
}
