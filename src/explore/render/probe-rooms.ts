import type { Point2 } from "@/core/geometry/points";
import { distanceToPolygonBoundary, pointInPolygon, polygonBounds, polygonCentroid } from "@/core/geometry/polygons";
import { type VisitBuilding } from "@hearth/scene";
import { LOOK } from "./look";

/** Where a room's light is sampled, and the box its reflections are projected onto (metres, world space). */
export interface ProbeRoom {
  id: string;
  levelId: string;
  position: [number, number, number];
  min: [number, number, number];
  max: [number, number, number];
}

/** The open spot farthest from the walls, so L-shaped rooms sample their own light. */
export function roomProbePoint(polygon: readonly Point2[]): Point2 {
  const centre = polygonCentroid(polygon);
  const bounds = polygonBounds(polygon);
  if (!bounds) return centre;
  let best = pointInPolygon(centre, polygon) ? centre : null;
  let bestDistance = best ? distanceToPolygonBoundary(best, polygon) : -1;
  const steps = 9;
  for (let i = 1; i < steps; i++) for (let j = 1; j < steps; j++) {
    const p = { x: bounds.min.x + (bounds.max.x - bounds.min.x) * i / steps, y: bounds.min.y + (bounds.max.y - bounds.min.y) * j / steps };
    if (!pointInPolygon(p, polygon)) continue;
    // Prefer the centre unless it sits much closer to a wall than the best open spot.
    const distance = distanceToPolygonBoundary(p, polygon) * 0.85;
    if (distance > bestDistance) { best = p; bestDistance = distance; }
  }
  return best ?? centre;
}

export function probeRooms(visit: VisitBuilding): ProbeRoom[] {
  const rooms: ProbeRoom[] = [];
  for (const room of visit.rooms) {
    if (room.polygon.length < 3) continue;
    const level = visit.levels.find(level => level.id === room.levelId);
    const bounds = polygonBounds(room.polygon);
    if (!level || !bounds) continue;
    const at = roomProbePoint(room.polygon);
    const floor = level.elevationMm / 1000;
    const ceiling = Math.max(floor + 2, room.ceilingMm / 1000);
    rooms.push({
      id: room.id, levelId: room.levelId,
      position: [at.x / 1000, floor + Math.min(LOOK.probe.height, (ceiling - floor) * 0.6), at.y / 1000],
      min: [bounds.min.x / 1000, floor, bounds.min.y / 1000],
      max: [bounds.max.x / 1000, ceiling, bounds.max.y / 1000],
    });
  }
  return rooms;
}
