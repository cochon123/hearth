import { wireRiser, wireTouches } from "./wiring";
import { doorRangesOnEdgeIn, roomEdgesIn, type RoomEdge } from "./analysis";
import { planOf } from "@/systems/services/plan";
import { addToGroup } from "@/systems/groups";
import { distance, type Point2 } from "@/core/geometry/points";
import { distanceToPolygonBoundary, poleOfInaccessibility, polygonCentroid, pointInPolygon } from "@/core/geometry/polygons";
import {
  pointAlongSegment,
  projectPointOnSegment,
} from "@/core/geometry/segments";
import { isDoor, isWall } from "@/core/model/guards";
import { roomsOnLevel, wallLengthOf } from "@/core/model/queries";
import type { HouseModel } from "@/core/model/types";
import { levelElevationMm, levelHeightMm } from "@/systems/levels";
import { closestWall as snapClosestWall, openingCentre } from "@/systems/wall-snap";
import type { DoorElement, RoomElement } from "@/core/model/elements";
import { isPlumbingFixture, type PlumbingFixtureElement } from "@/systems/plumbing/elements";
import { deviceWorldPosition, panelWorldPosition } from "./position";
import {
  isElectricalCircuit,
  isElectricalDevice,
  isElectricalPanel,
  isElectricalWireRun,
  type ElectricalCircuitElement,
  type ElectricalDeviceElement,
  type ElectricalPanelElement,
  type ElectricalWireRunElement,
} from "./elements";
import {
  CABLE_CEILING_OFFSET_MM,
  PANEL_MOUNT_HEIGHT_MM,
  WALL_SNAP_MM,
} from "./catalog";

export { deviceWorldPosition, panelWorldPosition } from "./position";

export function panelsIn(model: HouseModel): ElectricalPanelElement[] {
  return Object.values(model.elements).filter(isElectricalPanel);
}

function circuitsIn(model: HouseModel): ElectricalCircuitElement[] {
  return Object.values(model.elements).filter(isElectricalCircuit);
}

export function devicesIn(model: HouseModel): ElectricalDeviceElement[] {
  return Object.values(model.elements).filter(isElectricalDevice);
}

export function wireRunsIn(model: HouseModel): ElectricalWireRunElement[] {
  return Object.values(model.elements).filter(isElectricalWireRun);
}

export function devicesOnLevel(model: HouseModel, levelId: string): ElectricalDeviceElement[] {
  return devicesIn(model).filter((d) => d.levelId === levelId);
}

export function circuitsForPanel(model: HouseModel, panelId: string): ElectricalCircuitElement[] {
  return circuitsIn(model).filter((c) => c.panelId === panelId);
}

export function devicesOnCircuit(model: HouseModel, circuitId: string): ElectricalDeviceElement[] {
  return devicesIn(model).filter((d) => d.circuitId === circuitId);
}

export function circuitLoadVa(model: HouseModel, circuitId: string): number {
  return devicesOnCircuit(model, circuitId).reduce((s, d) => s + d.wattsOrVa, 0);
}

export function closestWall(
  model: HouseModel,
  levelId: string,
  point: Point2,
  maxDistMm = WALL_SNAP_MM,
) {
  const snap = snapClosestWall(model, levelId, point, maxDistMm);
  if (!snap) return null;
  return {
    wallId: snap.wallId,
    offsetMm: Math.min(wallLengthOf(snap.wall), snap.offsetMm),
    distanceMm: snap.distanceMm,
  };
}

export function roomNearPoint(
  rooms: readonly RoomElement[],
  point: Point2,
  slackMm: number,
): RoomElement | undefined {
  const inside = rooms.find((r) => pointInPolygon(point, r.polygon));
  if (inside) return inside;
  let best: RoomElement | undefined;
  let bestD = slackMm;
  for (const room of rooms) {
    const d = distanceToPolygonBoundary(point, room.polygon);
    if (d <= bestD) {
      bestD = d;
      best = room;
    }
  }
  return best;
}

export function roomContaining(
  model: HouseModel,
  levelId: string,
  point: Point2,
): RoomElement | undefined {
  return roomNearPoint(roomsOnLevel(model, levelId), point, 300);
}

/** Where a room's ceiling light goes: its centre, or for an L-shaped room the heart of its largest part. */
export function roomCentroid(room: RoomElement): Point2 {
  const c = polygonCentroid(room.polygon);
  if (pointInPolygon(c, room.polygon)) return c;
  return poleOfInaccessibility(room.polygon);
}

export type { RoomEdge } from "./analysis";

export function roomEdges(model: HouseModel, room: RoomElement): RoomEdge[] {
  return roomEdgesIn(planOf(model), room);
}

/** Doorway ranges along an edge, in edge-local millimetres, so they can be skipped. */
export function doorRangesOnEdge(model: HouseModel, edge: RoomEdge): { offsetMm: number; widthMm: number }[] {
  return doorRangesOnEdgeIn(planOf(model), edge);
}

/**
 * Place fittings so no point of a run is more than `maxFromEndMm` from one,
 * and any run ≥ `minLengthMm` gets at least one.
 */
export function spacingOffsets(
  lengthMm: number,
  options: { maxFromEndMm: number; minLengthMm: number; cornerMm?: number },
): number[] {
  const { maxFromEndMm, minLengthMm, cornerMm = 300 } = options;
  if (lengthMm < minLengthMm) return [];
  if (lengthMm <= maxFromEndMm * 2) return [lengthMm / 2];
  const maxBetween = maxFromEndMm * 2;
  const first = Math.min(cornerMm, maxFromEndMm);
  const last = Math.max(first, lengthMm - Math.min(cornerMm, maxFromEndMm));
  const positions = [first];
  let p = first;
  while (last - p > maxBetween + 0.5) {
    p += maxBetween;
    positions.push(p);
  }
  if (Math.abs(positions[positions.length - 1]! - last) > 0.5) positions.push(last);
  return positions.filter((x) => x >= 0 && x <= lengthMm);
}

export function pointOnEdge(edge: RoomEdge, offsetMm: number): Point2 {
  return pointAlongSegment(edge.a, edge.b, offsetMm);
}

export function wallOffsetForPoint(wall: { a: Point2; b: Point2 }, point: Point2): number {
  const proj = projectPointOnSegment(point, wall.a, wall.b);
  return Math.max(0, Math.min(Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y), proj.offsetMm));
}

export function doorsOfRoom(model: HouseModel, room: RoomElement): DoorElement[] {
  const out: DoorElement[] = [];
  for (const el of Object.values(model.elements)) {
    if (!isDoor(el) || el.levelId !== room.levelId) continue;
    const wall = model.elements[el.wallId];
    if (!wall || !isWall(wall)) continue;
    const mid = openingCentre(wall, el);
    if (distanceToPolygonBoundary(mid, room.polygon) <= 500) out.push(el);
  }
  return out;
}

export function doorMidpoint(model: HouseModel, door: DoorElement): Point2 | null {
  const wall = model.elements[door.wallId];
  if (!wall || !isWall(wall)) return null;
  return openingCentre(wall, door);
}

export function switchOffsetBesideDoor(
  model: HouseModel,
  door: DoorElement,
  room: RoomElement,
): { wallId: string; offsetMm: number; position: Point2 } | null {
  const wall = model.elements[door.wallId];
  if (!wall || !isWall(wall)) return null;
  const len = wallLengthOf(wall);
  const pad = 180;
  const candidates = [door.offsetMm - pad, door.offsetMm + door.widthMm + pad]
    .map((o) => Math.max(40, Math.min(len - 40, o)))
    .filter((o) => o < door.offsetMm - 40 || o > door.offsetMm + door.widthMm + 40);
  const unique = [...new Set(candidates.map((n) => Math.round(n)))];
  if (unique.length === 0) {
    const fallback = Math.max(40, door.offsetMm - pad);
    unique.push(Math.round(fallback));
  }
  const centroid = roomCentroid(room);
  let best: { wallId: string; offsetMm: number; position: Point2 } | null = null;
  let bestScore = Infinity;
  for (const offset of unique) {
    const position = pointAlongSegment(wall.a, wall.b, offset);
    const score = distance(position, centroid);
    const nearRoom = distanceToPolygonBoundary(position, room.polygon) < 600;
    if (!nearRoom) continue;
    if (score < bestScore) {
      bestScore = score;
      best = { wallId: wall.id, offsetMm: offset, position };
    }
  }
  return best;
}

export function plumbingFixtures(model: HouseModel): PlumbingFixtureElement[] {
  return Object.values(model.elements).filter(isPlumbingFixture);
}

export function nearestDevice(
  model: HouseModel,
  levelId: string,
  point: Point2,
  maxDistMm: number,
): ElectricalDeviceElement | null {
  let best: ElectricalDeviceElement | null = null;
  let bestD = maxDistMm;
  for (const d of devicesOnLevel(model, levelId)) {
    const dist = distance(point, deviceWorldPosition(d, model));
    if (dist <= bestD) {
      bestD = dist;
      best = d;
    }
  }
  return best;
}

export function nearestNeighbourOrder(
  start: Point2,
  nodes: { id: string; position: Point2 }[],
): string[] {
  const remaining = [...nodes];
  const order: string[] = [];
  let cur = start;
  while (remaining.length) {
    let bi = 0;
    let bd = Infinity;
    for (let i = 0; i < remaining.length; i += 1) {
      const d = distance(cur, remaining[i]!.position);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    }
    const next = remaining.splice(bi, 1)[0]!;
    order.push(next.id);
    cur = next.position;
  }
  return order;
}

export function orthogonalDaisy(points: readonly Point2[]): Point2[] {
  if (points.length === 0) return [];
  const out: Point2[] = [{ ...points[0]! }];
  for (let i = 1; i < points.length; i += 1) {
    const a = out[out.length - 1]!;
    const b = points[i]!;
    if (Math.abs(a.x - b.x) < 8 || Math.abs(a.y - b.y) < 8) {
      out.push({ ...b });
      continue;
    }
    const preferH = i % 2 === 1;
    const mid = preferH ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
    out.push(mid, { ...b });
  }
  return out;
}

export function snapToRoomCentroid(
  model: HouseModel,
  levelId: string,
  point: Point2,
  altKey: boolean,
  maxDistMm: number,
): Point2 {
  const rooms = roomsOnLevel(model, levelId);
  let best: Point2 | null = null;
  let bestD = altKey ? Infinity : maxDistMm;
  for (const room of rooms) {
    const c = roomCentroid(room);
    const d = distance(point, c);
    if (d <= bestD) {
      bestD = d;
      best = c;
    }
  }
  if (altKey && best) return best;
  if (best && bestD <= maxDistMm) return best;
  return point;
}

/** Plan millimetres plus world elevation (storey floor + height on that storey). */
interface Point3 {
  x: number;
  y: number;
  z: number;
}

export interface WireSeg3 {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
}

export function cableRunHeightMm(storeyHeightMm: number): number {
  return Math.max(0, storeyHeightMm - CABLE_CEILING_OFFSET_MM);
}

function worldCeilingMm(model: HouseModel, levelId: string): number {
  return levelElevationMm(model, levelId) + cableRunHeightMm(levelHeightMm(model, levelId));
}

function addSeg(out: WireSeg3[], a: Point3, b: Point3) {
  if (Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) < 8) return;
  out.push({ ax: a.x, ay: a.y, az: a.z, bx: b.x, by: b.y, bz: b.z });
}

function panelForWire(model: HouseModel, wire: ElectricalWireRunElement): ElectricalPanelElement | null {
  const from = wire.fromId ? model.elements[wire.fromId] : undefined;
  if (from && isElectricalPanel(from)) return from;
  if (wire.circuitId) {
    const circuit = model.elements[wire.circuitId];
    if (circuit && isElectricalCircuit(circuit)) {
      const found = model.elements[circuit.panelId];
      if (found && isElectricalPanel(found)) return found;
    }
  }
  return null;
}

interface CableIndex {
  devicesByCircuit: Map<string, ElectricalDeviceElement[]>;
  wiresByCircuit: Map<string, ElectricalWireRunElement[]>;
  canonicalWireByCircuit: Map<string, string>;
}

interface CablePlan {
  segments: Map<string, WireSeg3[]>;
  zRange: Map<string, { min: number; max: number }>;
}

const cablePlanCache = new WeakMap<HouseModel, CablePlan>();

function buildCableIndex(model: HouseModel): CableIndex {
  const devicesByCircuit = new Map<string, ElectricalDeviceElement[]>();
  const wiresByCircuit = new Map<string, ElectricalWireRunElement[]>();
  const canonicalWireByCircuit = new Map<string, string>();
  for (const el of Object.values(model.elements)) {
    if (isElectricalDevice(el) && el.circuitId) {
      addToGroup(devicesByCircuit, el.circuitId, el);
    } else if (isElectricalWireRun(el) && el.circuitId) {
      addToGroup(wiresByCircuit, el.circuitId, el);
      const prev = canonicalWireByCircuit.get(el.circuitId);
      if (prev === undefined || el.id < prev) canonicalWireByCircuit.set(el.circuitId, el.id);
    }
  }
  return { devicesByCircuit, wiresByCircuit, canonicalWireByCircuit };
}

function devicesForWireIndexed(
  model: HouseModel,
  wire: ElectricalWireRunElement,
  index: CableIndex,
): ElectricalDeviceElement[] {
  if (wire.circuitId) return index.devicesByCircuit.get(wire.circuitId) ?? [];
  const out: ElectricalDeviceElement[] = [];
  for (const id of [wire.fromId, wire.toId]) {
    if (!id) continue;
    const el = model.elements[id];
    if (el && isElectricalDevice(el)) out.push(el);
  }
  return out;
}

/**
 * Cable plan for a model revision, computed once and shared by every level
 * renderer. The old path ran `wireRunSegments3D` per wire per level (11× on
 * an 11-storey house), each call re-scanning all devices and sibling wires.
 */
function cablePlanFor(model: HouseModel): CablePlan {
  let plan = cablePlanCache.get(model);
  if (plan) return plan;
  const index = buildCableIndex(model);
  const segments = new Map<string, WireSeg3[]>();
  const zRange = new Map<string, { min: number; max: number }>();
  for (const el of Object.values(model.elements)) {
    if (!isElectricalWireRun(el)) continue;
    const segs = computeWireSegments(el, model, index);
    segments.set(el.id, segs);
    let min = Infinity;
    let max = -Infinity;
    for (const s of segs) {
      min = Math.min(min, s.az, s.bz);
      max = Math.max(max, s.az, s.bz);
    }
    zRange.set(el.id, { min, max });
  }
  plan = { segments, zRange };
  cablePlanCache.set(model, plan);
  return plan;
}

/** True when any of the wire's segments touches the storey slab range. */
export function wireOverlapsLevel(
  model: HouseModel,
  wireId: string,
  elevationMm: number,
  heightMm: number,
): boolean {
  const range = cablePlanFor(model).zRange.get(wireId);
  if (!range) return false;
  return range.max >= elevationMm - 0.5 && range.min <= elevationMm + heightMm + 0.5;
}

/**
 * Straight cable pieces in world millimetres: each storey's cable as it is
 * drawn on the plan, in that storey's ceiling, with vertical drops to devices
 * and supported risers between recorded routes. Missing routes stay missing.
 */
export function wireRunSegments3D(wire: ElectricalWireRunElement, model: HouseModel): WireSeg3[] {
  return cablePlanFor(model).segments.get(wire.id) ?? [];
}

function computeWireSegments(
  wire: ElectricalWireRunElement,
  model: HouseModel,
  index: CableIndex,
): WireSeg3[] {
  if (wire.circuitId) {
    const canon = index.canonicalWireByCircuit.get(wire.circuitId);
    if (canon && canon !== wire.id) return [];
  }

  const segs: WireSeg3[] = [];
  const panel = panelForWire(model, wire);
  const devices = devicesForWireIndexed(model, wire, index);
  const panelPos = panel ? panelWorldPosition(panel, model) : null;
  const panelMountZ = panel
    ? levelElevationMm(model, panel.levelId) + PANEL_MOUNT_HEIGHT_MM
    : null;

  const drawPolyline = (pts: readonly Point2[], z: number) => {
    for (let i = 1; i < pts.length; i += 1) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      addSeg(segs, { x: a.x, y: a.y, z }, { x: b.x, y: b.y, z });
    }
  };

  const wires = wire.circuitId ? (index.wiresByCircuit.get(wire.circuitId) ?? [wire]) : [wire];
  for (const w of wires) drawPolyline(w.points, worldCeilingMm(model, w.levelId));
  for (let i = 0; i < wires.length; i++) {
    for (let j = i + 1; j < wires.length; j++) {
      const a = wires[i]!, b = wires[j]!, at = wireRiser(model, a, b);
      if (at) addSeg(segs, { ...at, z: worldCeilingMm(model, a.levelId) }, { ...at, z: worldCeilingMm(model, b.levelId) });
    }
  }
  for (const d of devices) {
    const p = deviceWorldPosition(d, model);
    if (!wires.some(w => w.levelId === d.levelId && wireTouches(w, p))) continue;
    addSeg(segs, { ...p, z: worldCeilingMm(model, d.levelId) }, { ...p, z: levelElevationMm(model, d.levelId) + d.mountHeightMm });
  }
  if (panelPos && panelMountZ != null && panel && wires.some(w => w.levelId === panel.levelId && wireTouches(w, panelPos))) {
    addSeg(segs, { ...panelPos, z: panelMountZ }, { ...panelPos, z: worldCeilingMm(model, panel.levelId) });
  }
  return segs;
}

/** Keep the part of a world-space segment that sits inside one storey. */
export function clipSegToLevel(seg: WireSeg3, elevationMm: number, heightMm: number): WireSeg3 | null {
  const z0 = elevationMm;
  const z1 = elevationMm + heightMm;
  const az = seg.az;
  const bz = seg.bz;
  const zmin = Math.min(az, bz);
  const zmax = Math.max(az, bz);
  if (zmax < z0 - 0.5 || zmin > z1 + 0.5) return null;
  if (Math.abs(az - bz) < 0.5) return seg;

  const span = bz - az;
  const atZ = (z: number): Point3 => {
    const t = (z - az) / span;
    return {
      x: seg.ax + (seg.bx - seg.ax) * t,
      y: seg.ay + (seg.by - seg.ay) * t,
      z,
    };
  };
  const lo = Math.max(zmin, z0);
  const hi = Math.min(zmax, z1);
  if (hi - lo < 8) return null;
  const a = az < bz ? atZ(lo) : atZ(hi);
  const b = az < bz ? atZ(hi) : atZ(lo);
  return { ax: a.x, ay: a.y, az: a.z, bx: b.x, by: b.y, bz: b.z };
}
