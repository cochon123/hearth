/** What stands at a point of a storey, read off the building: a wall, a room, a stair or lift opening, or open air. The way a trade sees a plan, for the checks that ask where a pipe, a stack or a fixture is. */
import { distance, type Point2 } from "@hearth/engine/src/core/geometry/points";
import { distanceToPolygonBoundary, pointInPolygon } from "@hearth/engine/src/core/geometry/polygons";
import { distanceToSegment, projectPointOnSegment } from "@hearth/engine/src/core/geometry/segments";
import type { CheckContext, OpeningFact, RoomFact, WallFact } from "./context";

/** A drawn room is often a finger short of the wall face; that sliver is still the room. */
const ROOM_GAP_MM = 150;

export type Zone =
  | { kind: "wall"; wall: WallFact; external: boolean; beside?: RoomFact }
  | { kind: "room"; room: RoomFact }
  | { kind: "opening"; room: RoomFact }
  | { kind: "outside"; room?: RoomFact };

const isOpenToSky = (room: RoomFact): boolean => room.intent === "open-to-sky";

export const hasLevelBelow = (c: CheckContext, levelId: string): boolean => {
  const level = c.levels.find((l) => l.id === levelId);
  return !!level && c.levels.some((l) => l.elevationMm < level.elevationMm);
};
export const hasLevelAbove = (c: CheckContext, levelId: string): boolean => {
  const level = c.levels.find((l) => l.id === levelId);
  return !!level && c.levels.some((l) => l.elevationMm > level.elevationMm);
};

/** Without rooms there is no inside to check against yet. */
export const modelled = (c: CheckContext, levelId: string): boolean => c.rooms.some((r) => r.levelId === levelId && r.polygon.length >= 3);

export function wallAt(c: CheckContext, levelId: string, p: Point2): WallFact | undefined {
  let best: WallFact | undefined;
  let bestD = Infinity;
  for (const wall of c.walls) {
    if (wall.levelId !== levelId || distance(wall.a, wall.b) <= 1) continue;
    const d = distanceToSegment(p, wall.a, wall.b);
    if (d <= wall.thicknessMm / 2 + 0.5 && d < bestD) {
      best = wall;
      bestD = d;
    }
  }
  return best;
}

export function roomAt(c: CheckContext, levelId: string, p: Point2): RoomFact | undefined {
  const rooms = c.rooms.filter((r) => r.levelId === levelId && r.polygon.length >= 3);
  let best: RoomFact | undefined;
  for (const room of rooms) {
    if (!pointInPolygon(p, room.polygon)) continue;
    if (isOpeningRoom(c, room)) return room;
    best ??= room;
  }
  if (best) return best;
  let bestD = ROOM_GAP_MM;
  for (const room of rooms) {
    const d = distanceToPolygonBoundary(p, room.polygon);
    if (d <= bestD) {
      best = room;
      bestD = d;
    }
  }
  return best;
}

function isOpeningRoom(c: CheckContext, room: RoomFact): boolean {
  if (room.roomType === "elevator") return true;
  // A stair is an opening through the floor where there is a storey below it to look down on.
  return room.roomType === "stair" && hasLevelBelow(c, room.levelId);
}

/** Walls, rooms, openings and open air, as the "floor" plane sees them. */
export function classifyShell(c: CheckContext, levelId: string, p: Point2): Zone {
  const wall = wallAt(c, levelId, p);
  if (wall) return { kind: "wall", wall, external: wall.wallRole === "external", beside: roomAt(c, levelId, p) };
  const room = roomAt(c, levelId, p);
  if (!room) return { kind: "outside" };
  if (isOpenToSky(room)) return { kind: "outside", room };
  if (isOpeningRoom(c, room)) return { kind: "opening", room };
  return { kind: "room", room };
}

export interface WallSnap {
  wall: WallFact;
  offsetMm: number;
  distanceMm: number;
}

/** The nearest wall of a storey to a point within a reach (the one satisfying `predicate`, if given). */
export function closestWall(c: CheckContext, levelId: string, point: Point2, maxDistMm: number, predicate?: (wall: WallFact) => boolean): WallSnap | null {
  let best: WallSnap | null = null;
  for (const wall of c.walls) {
    if (wall.levelId !== levelId) continue;
    if (predicate && !predicate(wall)) continue;
    const proj = projectPointOnSegment(point, wall.a, wall.b);
    const d = proj.onSegment ? proj.distanceMm : Math.min(distance(point, wall.a), distance(point, wall.b));
    if (d > maxDistMm) continue;
    if (best && d > best.distanceMm) continue;
    best = { wall, offsetMm: Math.max(0, proj.offsetMm), distanceMm: d };
  }
  return best;
}

export const openingsOnWall = (c: CheckContext, wallId: string): OpeningFact[] => c.openings.filter((o) => o.wallId === wallId);
