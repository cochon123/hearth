import { pointInPolygon } from "@/core/geometry/polygons";
import type { Point2 } from "@/core/geometry/points";
import type { ExploreStairFlight } from "../../contracts";
import { LOOK } from "../look";
import { sampleGroundHeight } from "@hearth/scene";

export interface WalkLevel {
  id: string;
  elevationMm: number;
  order: number;
}

export interface WalkRoom {
  id: string;
  levelId: string;
  polygon: readonly Point2[];
  holes?: readonly (readonly Point2[])[];
}

export interface WalkFloor {
  levelId: string;
  outer: readonly Point2[];
  holes: readonly (readonly Point2[])[];
}

export interface HeightQuery {
  /** Plan millimetres. */
  xMm: number;
  yMm: number;
  /** Previous feet height, millimetres above the ground. */
  feetMm: number;
  /** Undefined when dropping from flight. Walking always supplies a storey or null for outdoors. */
  levelId?: string | null;
  levels: readonly WalkLevel[];
  rooms: readonly WalkRoom[];
  floors?: readonly WalkFloor[];
  stairs: readonly ExploreStairFlight[];
  groundY?: number;
  groundTriangles?: Float32Array;
}

export interface HeightSample {
  /** Feet, world metres. */
  feetY: number;
  levelId: string | null;
  roomId: string | null;
  stair: boolean;
  /** No reachable surface: walking must not climb through the ground above. */
  blocked: boolean;
}

/**
 * Walking height at a plan point.
 * A stair flight wins when the point is on it. Otherwise the highest storey
 * within stepping distance wins. Only dropping from flight can land far below.
 */
const planPoint = { x: 0, y: 0 };

export function sampleWalkHeight(query: HeightQuery, reachM = LOOK.walk.storeyReach, out: HeightSample = { feetY: 0, levelId: null, roomId: null, stair: false, blocked: false }): HeightSample {
  out.blocked = false;
  planPoint.x = query.xMm;
  planPoint.y = query.yMm;
  let stairHit: ExploreStairFlight | null = null;
  let stairHeight = 0;
  let stairDist = Infinity;
  for (const flight of query.stairs) {
    const height = flight.heightAt(planPoint);
    if (height == null) continue;
    const dist = Math.abs(height - query.feetMm);
    if (dist < stairDist) { stairDist = dist; stairHeight = height; stairHit = flight; }
  }
  if (stairHit && stairDist <= Math.max(600, reachM * 1000)) {
    out.feetY = stairHeight / 1000;
    out.levelId = chooseStairLevel(stairHeight, query.levels, stairHit.fromLevelId, stairHit.toLevelId);
    out.roomId = stairHit.roomId;
    out.stair = true;
    return out;
  }
  const reachMm = reachM * 1000;
  const minHeight = query.levelId === undefined ? -Infinity : query.feetMm - reachMm;
  let bestHeight = -Infinity;
  out.levelId = null; out.roomId = null; out.stair = false;
  for (const floor of query.floors ?? []) {
    const level = query.levels.find(level => level.id === floor.levelId);
    if (!level || level.elevationMm > query.feetMm + reachMm || level.elevationMm < Math.max(minHeight, bestHeight)) continue;
    if (!pointInPolygon(planPoint, floor.outer) || floor.holes.some(hole => pointInPolygon(planPoint, hole))) continue;
    bestHeight = level.elevationMm;
    out.feetY = bestHeight / 1000; out.levelId = level.id;
  }
  for (const room of query.rooms) {
    if (room.polygon.length < 3 || (!pointInPolygon(planPoint, room.polygon) || room.holes?.some(h => pointInPolygon(planPoint, h)))) continue;
    if (query.floors && room.levelId !== out.levelId) continue;
    for (const level of query.levels) {
      if (level.id !== room.levelId || level.elevationMm > query.feetMm + reachMm || level.elevationMm < Math.max(minHeight, bestHeight)) continue;
      bestHeight = level.elevationMm;
      out.feetY = bestHeight / 1000; out.levelId = level.id; out.roomId = room.id;
    }
  }
  if (out.levelId) return out;
  const feetY = query.feetMm / 1000;
  const ground = sampleGroundHeight(query.xMm / 1000, query.yMm / 1000, query.groundTriangles, query.groundY ?? ((query.levels[0]?.elevationMm ?? 0) / 1000 - 0.3), feetY + reachM);
  out.blocked = ground > feetY + reachM || ground < minHeight / 1000;
  out.feetY = out.blocked ? feetY : ground;
  if (out.blocked) out.levelId = query.levelId ?? null;
  return out;
}

function chooseStairLevel(feetMm: number, levels: readonly WalkLevel[], fromId: string, toId: string): string {
  const from = levels.find((level) => level.id === fromId);
  const to = levels.find((level) => level.id === toId);
  if (!from) return to?.id ?? fromId;
  if (!to) return from.id;
  const lower = from.elevationMm <= to.elevationMm ? from : to;
  const upper = lower === from ? to : from;
  return feetMm >= upper.elevationMm - LOOK.walk.storeyReach * 1000 ? upper.id : lower.id;
}

/** Ease the feet toward a new floor so a step does not pop. */
export function lerpFeet(current: number, target: number, dt: number, lambda = LOOK.walk.heightLambda): number {
  if (dt <= 0) return current;
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}
