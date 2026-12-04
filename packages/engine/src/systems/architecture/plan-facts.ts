/**
 * Plan facts the rest of the engine and the readiness ledger still read off today's house shape: the entry-door and daylight numbers, which room an opening belongs to, the ceiling a room
 * owes, and whether two outlines overlap. The checks themselves are `packages/checks`, which reads the compiler's building; these are the measures that outlived the old architecture check.
 */
import { distanceToPolygonBoundary, pointInPolygon, signedDistanceToPolygon } from "@/core/geometry/polygons";
import type { Point2 } from "@/core/geometry/points";
import { isDoor, isRoom, isWall } from "@/core/model/guards";
import type { RoomElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import { openingCentre } from "@/systems/wall-snap";

export const MIN_ENTRY_DOOR_MM = 800;

/** Opening counts for a room when its centre is inside or just outside the wall. */
const ROOM_ASSOC_MM = 350;
/** Glass area as a share of the floor. The engine's own target; the Alberta code's dwelling-unit table is an openable area, not this ratio. */
export const DAYLIGHT_MIN_RATIO = 0.08;

/** An opening belongs to a room when its centre is inside the room or within 350 mm of the outline, on the same storey. */
export function roomAssoc(room: RoomElement, p: Point2, levelId: string): boolean {
  if (levelId !== room.levelId) return false;
  if (pointInPolygon(p, room.polygon)) return true;
  return distanceToPolygonBoundary(p, room.polygon) <= ROOM_ASSOC_MM;
}

/**
 * Minimum ceiling heights, after the National Building Code of Canada 2020
 * as adopted in the National Building Code – 2023 Alberta Edition,
 * Division B, Article 9.5.3.1 and its Table 9.5.3.1 (Ceiling Heights of
 * Rooms or Spaces):
 * - living room or space, dining room or space, kitchen or kitchen space:
 *   2.3 m over at least 75% of the required floor area, and 2.1 m at any
 *   point over that area;
 * - bedroom or bedroom space: 2.3 m over at least 50% of the required floor
 *   area, or 2.1 m over all of it;
 * - bathroom, water-closet room or laundry area above grade, passage, hall
 *   or main entrance vestibule, and finished rooms not mentioned above:
 *   2.1 m where a person would normally stand.
 * Garages, closets, pantries, stairs and lift shafts are not rooms the
 * table governs, so they are not checked here.
 */
export const CEILING_LIVING_MM = 2300;
export const CEILING_FINISHED_MM = 2100;
const LIVING_CEILING_ROOMS: ReadonlySet<string> = new Set(["living", "dining", "kitchen"]);
const UNGOVERNED_CEILING_ROOMS: ReadonlySet<string> = new Set(["garage", "closet", "pantry", "stair", "elevator"]);

export function requiredCeilingMm(room: RoomElement | null): number | null {
  if (!room) return CEILING_LIVING_MM;
  if (UNGOVERNED_CEILING_ROOMS.has(room.roomType)) return null;
  return LIVING_CEILING_ROOMS.has(room.roomType) ? CEILING_LIVING_MM : CEILING_FINISHED_MM;
}

function orientation(a: Point2, b: Point2, c: Point2): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}
function segmentsCross(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

/**
 * Two rooms on the same level must not overlap. Adjacent rooms sharing a wall edge are fine: only a vertex strictly inside the other polygon (100 mm margin) or a proper edge crossing
 * counts, so shared boundaries never flag.
 */
export function roomsOverlap2D(p: readonly Point2[], q: readonly Point2[]): boolean {
  if (p.some((v) => signedDistanceToPolygon(v, q) > 100)) return true;
  if (q.some((v) => signedDistanceToPolygon(v, p) > 100)) return true;
  for (let i = 0; i < p.length; i += 1) {
    for (let j = 0; j < q.length; j += 1) {
      if (segmentsCross(p[i]!, p[(i + 1) % p.length]!, q[j]!, q[(j + 1) % q.length]!)) return true;
    }
  }
  return false;
}

/** Lenient 2D footprint overlap: shared vertex area or crossing edges. */
export function polygonsOverlap(p: readonly Point2[], q: readonly Point2[]): boolean {
  if (p.some((v) => pointInPolygon(v, q))) return true;
  if (q.some((v) => pointInPolygon(v, p))) return true;
  for (let i = 0; i < p.length; i += 1) {
    for (let j = 0; j < q.length; j += 1) {
      if (segmentsCross(p[i]!, p[(i + 1) % p.length]!, q[j]!, q[(j + 1) % q.length]!)) return true;
    }
  }
  return false;
}

/** The rooms each door opens between: every room the door's centre belongs to. */
export function doorRoomLinks(model: HouseModel): Map<string, RoomElement[]> {
  const rooms = Object.values(model.elements).filter(isRoom);
  const links = new Map<string, RoomElement[]>();
  for (const d of Object.values(model.elements).filter(isDoor)) {
    const wall = model.elements[d.wallId];
    if (!wall || !isWall(wall)) continue;
    const c = openingCentre(wall, d);
    links.set(d.id, rooms.filter((r) => roomAssoc(r, c, d.levelId)));
  }
  return links;
}
