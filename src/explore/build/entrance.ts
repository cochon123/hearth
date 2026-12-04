import type { Point2 } from "@/core/geometry/points";
import { midpoint } from "@/core/geometry/points";
import { distanceToPolygonBoundary } from "@/core/geometry/polygons";
import { distanceToSegment, pointAlongSegment } from "@/core/geometry/segments";
import type { DoorElement } from "@/core/model/elements";
import { isDoor, isRoom, isWall } from "@/core/model/guards";
import { modelBounds } from "@/core/model/queries";
import { sortedLevels, type HouseModel, type Level } from "@/core/model/types";
import { hasLot, lotEdges } from "@/core/site/site";
import type { HouseSite } from "@/core/site/site";
import type { VisitBuilding } from "@hearth/scene";

/**
 * What the entrance logic needs of a house, as plain facts: the storeys by height, the doors with where each stands and what wall it is in, the rooms that could be a hall, and the bounds. Two
 * readers make them: the old house (`entranceFactsOf`, for the builders that still read it) and the compiler's building (`entranceFactsOfVisit`, for the readers that have moved), so that the
 * choice of the front door is made in one place.
 */
export interface EntranceFacts {
  levels: readonly { id: string; elevationMm: number }[];
  doors: readonly { id: string; levelId: string; doorType: string; centre: Point2; widthMm: number; wallExternal: boolean; wallThicknessMm: number }[];
  rooms: readonly { levelId: string; roomType: string; polygon: readonly Point2[] }[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
  site: HouseSite | undefined;
}

export function entranceFactsOf(model: HouseModel): EntranceFacts {
  const doors: EntranceFacts["doors"][number][] = [];
  for (const el of Object.values(model.elements)) {
    if (!isDoor(el)) continue;
    const wall = model.elements[el.wallId];
    if (!wall || !isWall(wall)) continue;
    doors.push({ id: el.id, levelId: el.levelId, doorType: el.doorType, centre: pointAlongSegment(wall.a, wall.b, el.offsetMm + el.widthMm / 2), widthMm: el.widthMm, wallExternal: wall.wallRole === "external", wallThicknessMm: wall.thicknessMm });
  }
  return {
    levels: sortedLevels(model).map((level) => ({ id: level.id, elevationMm: level.elevationMm })),
    doors,
    rooms: Object.values(model.elements).filter(isRoom).map((room) => ({ levelId: room.levelId, roomType: room.roomType, polygon: room.polygon })),
    bounds: modelBounds(model),
    site: model.settings?.site,
  };
}

/** The same facts from the compiler's building (`site`: the house's site settings, which the building does not hold). */
export function entranceFactsOfVisit(visit: VisitBuilding, site: HouseSite | undefined): EntranceFacts {
  return {
    levels: visit.levels.map((level) => ({ id: level.id, elevationMm: level.elevationMm })),
    doors: visit.walls.flatMap((wall) => wall.openings.filter((o) => o.kind === "door").map((o) => ({ id: o.id, levelId: o.levelId, doorType: o.doorType, centre: { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 }, widthMm: o.widthMm, wallExternal: wall.wallRole === "external", wallThicknessMm: wall.thicknessMm }))),
    rooms: visit.rooms.map((room) => ({ levelId: room.levelId, roomType: room.roomType, polygon: room.polygon })),
    bounds: visit.bounds(),
    site,
  };
}

/**
 * The ground-floor door a visitor arrives at. The garden lays the entrance
 * path to it and the walkthrough starts in front of it, so both must agree.
 */
export function frontEntrance(facts: EntranceFacts): EntranceFacts["doors"][number] | null {
  const site = facts.site;
  const street = hasLot(site) ? lotEdges(site).find((edge) => edge.side === "front") : null;
  const aim = street ? midpoint(street.a, street.b) : fallbackAim(facts);
  const ground = entryLevelOf(facts)?.id;
  const basement = facts.levels[0]?.id !== ground;
  const halls = facts.rooms.filter((room) => room.levelId === ground && (room.roomType === "hall" || basement && room.roomType === "lobby"));
  let best: { door: EntranceFacts["doors"][number]; score: number } | null = null;
  for (const door of facts.doors) {
    if (door.levelId !== ground || door.doorType === "opening" || !door.wallExternal) continue;
    const centre = door.centre;
    const score = street ? distanceToSegment(centre, street.a, street.b) ** 2 : aim ? (centre.x - aim.x) ** 2 + (centre.y - aim.y) ** 2 : 0;
    // With no surveyed street, a doorway into the entrance hall is the best
    // evidence of the front entrance; a terrace door must not displace it.
    const hallBias = !street && halls.some((room) => distanceToPolygonBoundary(centre, room.polygon) < door.wallThicknessMm + 300) ? -1e12 : 0;
    const ranked = score + hallBias;
    if (!best || ranked < best.score) best = { door, score: ranked };
  }
  return best?.door ?? null;
}

export function frontEntranceDoor(model: HouseModel): DoorElement | null {
  const id = frontEntrance(entranceFactsOf(model))?.id;
  const door = id ? model.elements[id] : undefined;
  return door && isDoor(door) ? door : null;
}

/** Negative storeys are underground; a basement exit is not the visitor's entrance. */
export function entryLevelOf(facts: EntranceFacts): { id: string; elevationMm: number } | undefined {
  const levels = facts.levels;
  const lowest = levels[0];
  if (!lowest || lowest.elevationMm >= 0) return lowest;
  let above = levels.filter(level => level.elevationMm >= 0).sort((a, b) => a.elevationMm - b.elevationMm);
  // A shifted datum can leave the entrance negative too; the foundation disambiguates it.
  if (!above.length && facts.site?.foundation === "basement") above = levels.filter(level => level.elevationMm > lowest.elevationMm).sort((a, b) => a.elevationMm - b.elevationMm);
  if (!above.length) return lowest;
  const hasDoor = (level: { id: string }) => facts.doors.some(door => door.levelId === level.id && door.doorType !== "opening" && door.wallExternal);
  return above.find(hasDoor) ?? above[0];
}

export function entryLevel(model: HouseModel): Level | undefined {
  const id = entryLevelOf(entranceFactsOf(model))?.id;
  return model.levels.find((level) => level.id === id);
}

/**
 * Short storey names, the way a lift panel reads: B2, B1 below the entrance
 * storey, G for it, then 1, 2, 3 going up.
 */
export function storeyTagsOf(facts: EntranceFacts): Map<string, string> {
  const levels = facts.levels;
  const ground = Math.max(0, levels.findIndex(level => level.id === entryLevelOf(facts)?.id));
  return new Map(levels.map((level, index) => [level.id, index < ground ? `B${ground - index}` : index === ground ? "G" : String(index - ground)]));
}

export const storeyTags = (model: HouseModel): Map<string, string> => storeyTagsOf(entranceFactsOf(model));

/** Outside grade, in metres. Preserve the existing 300 mm reveal for slab houses. */
export function siteGrade(model: HouseModel): { level: Level | undefined; y: number; basement: boolean } {
  const level = entryLevel(model);
  const basement = model.levels.some(storey => storey.elevationMm < (level?.elevationMm ?? 0));
  return { level, y: (level?.elevationMm ?? 0) * .001 - (basement ? .2 : .3), basement };
}

function fallbackAim(facts: EntranceFacts): Point2 | null {
  const bounds = facts.bounds;
  if (!bounds) return null;
  return { x: (bounds.minX + bounds.maxX) / 2, y: bounds.maxY + 4000 };
}
