import type { Point2 } from "../geometry/points";
import { distanceToPolygonBoundary, polygonArea } from "../geometry/polygons";
import { pointAlongSegment, segmentLength } from "../geometry/segments";
import { planStair, type StairPlan } from "../geometry/stairs";
import type {
  DoorElement,
  HouseElement,
  RoomElement,
  WallElement,
  WindowElement,
} from "./elements";
import { isDoor, isRoom, isWall, isWindow } from "./guards";
import { forEachGeometryPoint } from "./geometry-fields";
import { sortedLevels, type HouseModel, type Level } from "./types";

export function elementsOnLevel(model: HouseModel, levelId: string): HouseElement[] {
  return Object.values(model.elements).filter((el) => el.levelId === levelId);
}

export function hostedOn(model: HouseModel, hostId: string): HouseElement[] {
  return Object.values(model.elements).filter(
    (el) => el.hostId === hostId || ("wallId" in el && el.wallId === hostId),
  );
}

export function wallsOnLevel(model: HouseModel, levelId: string): WallElement[] {
  return elementsOnLevel(model, levelId).filter(isWall);
}

export function roomsOnLevel(model: HouseModel, levelId: string): RoomElement[] {
  return elementsOnLevel(model, levelId).filter(isRoom);
}

export function wallLengthOf(wall: WallElement): number {
  return segmentLength(wall.a, wall.b);
}

export function roomAreaMm2(room: RoomElement): number {
  return polygonArea(room.polygon);
}

export function openingsOnWall(
  model: HouseModel,
  wallId: string,
): (DoorElement | WindowElement)[] {
  return Object.values(model.elements).filter(
    (el): el is DoorElement | WindowElement =>
      (isDoor(el) || isWindow(el)) && el.wallId === wallId,
  );
}

export function modelBounds(
  model: HouseModel,
  levelId?: string,
): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;
  const consider = (x: number, y: number) => {
    any = true;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  for (const el of Object.values(model.elements)) {
    if (levelId && el.levelId !== levelId) continue;
    forEachGeometryPoint(el, model, consider);
  }
  if (!any) return null;
  return { minX, minY, maxX, maxY };
}

/** Door centres on `levelId` that sit on the edge of `polygon`. */
function doorCentersOnPolygon(
  model: HouseModel,
  polygon: readonly Point2[],
  levelId: string,
  reachMm = 350,
): Point2[] {
  const out: Point2[] = [];
  for (const el of Object.values(model.elements)) {
    if (!isDoor(el) || el.levelId !== levelId) continue;
    const wall = model.elements[el.wallId];
    if (!wall || !isWall(wall)) continue;
    const c = pointAlongSegment(wall.a, wall.b, el.offsetMm + el.widthMm / 2);
    if (distanceToPolygonBoundary(c, polygon) <= reachMm) out.push(c);
  }
  return out;
}

/**
 * The flight climbing from `lower` to `upper` through a stair footprint.
 * Doors on both floors steer its layout so each opens onto a landing.
 */
export function stairPlanBetween(
  model: HouseModel,
  polygon: readonly Point2[],
  lower: Level,
  upper: Level | undefined,
): StairPlan | null {
  return planStair(polygon, lower.heightMm, {
    lower: doorCentersOnPolygon(model, polygon, lower.id),
    upper: upper ? doorCentersOnPolygon(model, polygon, upper.id) : [],
  });
}

/**
 * The flight a stair room shows: the one leaving its floor, or on the top
 * floor the one arriving from below.
 */
export function stairPlanForRoom(model: HouseModel, room: RoomElement): StairPlan | null {
  const levels = sortedLevels(model);
  const i = levels.findIndex((l) => l.id === room.levelId);
  if (i < 0) return null;
  const above = levels[i + 1];
  const below = levels[i - 1];
  if (above || !below) return stairPlanBetween(model, room.polygon, levels[i]!, above);
  return stairPlanBetween(model, room.polygon, below, levels[i]);
}
