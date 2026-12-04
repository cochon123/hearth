import { distanceToPolygonBoundary, pointInPolygon, poleOfInaccessibility, polygonCentroid } from "@/core/geometry/polygons";
import type { Point2 } from "@/core/geometry/points";
import { canStandAt, slideBody } from "./collision";
import { LOOK } from "../look";
import type { WalkWorld } from "./world";

const CLEARANCE = 0.01;

/** Choose a clear landing before a glide starts, keeping room arrivals on their floor. */
export function findWalkLanding(
  desired: { x: number; z: number },
  world: WalkWorld,
  levelId: string | null,
  polygon?: readonly Point2[],
): { x: number; z: number } | null {
  // Destination searches must neither consume an exit allowance nor use it to
  // deliberately land inside a piece that is visible again.
  const colliders = world.colliders.passThroughFurniture ? { ...world.colliders, passThroughFurniture: undefined } : world.colliders;
  const options = { levelId, outdoors: levelId === null, bodyRadius: LOOK.walk.radius };
  const plates = levelId ? world.floors.filter((floor) => floor.levelId === levelId) : [];
  const level = levelId ? world.levels.find((item) => item.id === levelId) : undefined;
  const marginMm = (LOOK.walk.radius + CLEARANCE) * 1000;
  const reachMm = LOOK.walk.storeyReach * 1000;
  // The asked-for spot can sit in a stairwell. Stand on this storey's floor, clear of the opening, or on the stair where it reaches that storey.
  const supported = (at: { x: number; z: number }) => {
    if (!levelId || plates.length === 0) return true;
    const plan = { x: at.x * 1000, y: at.z * 1000 };
    for (const floor of plates) {
      if (!pointInPolygon(plan, floor.outer) || floor.holes.some((hole) => pointInPolygon(plan, hole))) continue;
      if (floor.holes.some((hole) => distanceToPolygonBoundary(plan, hole) < marginMm)) continue;
      return true;
    }
    return level != null && world.stairs.some((flight) => {
      const height = flight.heightAt(plan);
      return height != null && Math.abs(height - level.elevationMm) <= reachMm;
    });
  };
  const fits = (at: { x: number; z: number }) => {
    if (polygon) {
      const plan = { x: at.x * 1000, y: at.z * 1000 };
      if (!pointInPolygon(plan, polygon) || distanceToPolygonBoundary(plan, polygon) < marginMm) return false;
    }
    return supported(at) && canStandAt(at, colliders, options, CLEARANCE);
  };
  if (fits(desired)) return desired;

  // Prefer a small adjustment to the intended spot, with a little breathing room.
  const padded = { ...colliders, walls: colliders.walls.map(wall => ({ ...wall, radius: wall.radius + CLEARANCE })) };
  let projected = { ...desired };
  for (let i = 0; i < 8; i++) {
    projected = slideBody(projected, { x: 0, z: 0 }, padded, { ...options, bodyRadius: options.bodyRadius + CLEARANCE });
    if (fits(projected)) return projected;
  }
  if (!polygon || polygon.length < 3) return null;

  // Crowded corners can defeat push-out. Search the room rather than arriving
  // inside an obstacle or across a wall. Work is bounded to 64 × 64 samples.
  let best: { x: number; z: number } | null = null;
  let distance = Infinity;
  const consider = (point: Point2) => {
    const at = { x: point.x / 1000, z: point.y / 1000 };
    const d = Math.hypot(at.x - desired.x, at.z - desired.z);
    if (d < distance && fits(at)) { best = at; distance = d; }
  };
  consider(polygonCentroid(polygon));
  consider(poleOfInaccessibility(polygon));
  const xs = polygon.map(p => p.x), ys = polygon.map(p => p.y);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  const width = Math.max(...xs) - minX, depth = Math.max(...ys) - minY;
  const cols = Math.min(64, Math.max(1, Math.ceil(width / 125)));
  const rows = Math.min(64, Math.max(1, Math.ceil(depth / 125)));
  for (let x = 0; x < cols; x++) for (let y = 0; y < rows; y++) {
    consider({ x: minX + (x + 0.5) * width / cols, y: minY + (y + 0.5) * depth / rows });
  }
  return best;
}
