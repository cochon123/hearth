import type { Point2 } from "@/core/geometry/points";
import { polygonCentroid, pointInPolygon } from "@/core/geometry/polygons";
import { midpoint } from "@/core/geometry/points";
import { segmentLength } from "@/core/geometry/segments";
import type { DoorElement, RoofElement, RoomElement, WallElement, WindowElement } from "@/core/model/elements";
import { isDoor, isRoof, isWindow } from "@/core/model/guards";
import { roomsOnLevel, wallsOnLevel } from "@/core/model/queries";
import { sortedLevels, type HouseModel, type Level } from "@/core/model/types";
import { wallLeftNormal, wallSideToward, type WallSide } from "@/systems/finishes/types";

/** Which way the outside of this wall faces, in the wall's local frame. */
export interface WallSides {
  /** +1 when local +Z (the right-hand face) is outside. */
  exteriorZ: 1 | -1;
  leftIsExterior: boolean;
  rightIsExterior: boolean;
  leftLooksIntoRoom: boolean;
  rightLooksIntoRoom: boolean;
}

export function levelWalls(model: HouseModel, levelId: string): WallElement[] {
  return wallsOnLevel(model, levelId);
}

export function levelRooms(model: HouseModel, levelId: string): RoomElement[] {
  return roomsOnLevel(model, levelId);
}

export function levelDoors(model: HouseModel, levelId: string): DoorElement[] {
  return Object.values(model.elements).filter((el): el is DoorElement => isDoor(el) && el.levelId === levelId);
}

export function levelWindows(model: HouseModel, levelId: string): WindowElement[] {
  return Object.values(model.elements).filter((el): el is WindowElement => isWindow(el) && el.levelId === levelId);
}

export function levelRoofs(model: HouseModel, levelId: string) {
  return Object.values(model.elements).filter((el): el is RoofElement => isRoof(el) && el.levelId === levelId);
}

export function lowestLevel(model: HouseModel): Level | undefined {
  return sortedLevels(model)[0];
}

function sideHasRoom(rooms: readonly RoomElement[], wall: WallElement, side: WallSide): boolean {
  const mid = midpoint(wall.a, wall.b);
  const n = wallLeftNormal(wall.a, wall.b);
  const sign = side === "left" ? 1 : -1;
  const dist = wall.thicknessMm / 2 + 120;
  const p = { x: mid.x + n.x * dist * sign, y: mid.y + n.y * dist * sign };
  return rooms.some((room) => pointInPolygon(p, room.polygon));
}

/** Exterior is the face that does not look into a room. */
export function classifyWall(wall: WallElement, rooms: readonly RoomElement[], houseCenter: Point2): WallSides {
  const leftLooksIntoRoom = sideHasRoom(rooms, wall, "left");
  const rightLooksIntoRoom = sideHasRoom(rooms, wall, "right");
  let leftIsExterior = false;
  let rightIsExterior = false;
  if (leftLooksIntoRoom && !rightLooksIntoRoom) rightIsExterior = true;
  else if (rightLooksIntoRoom && !leftLooksIntoRoom) leftIsExterior = true;
  else if (!leftLooksIntoRoom && !rightLooksIntoRoom && wall.wallRole === "external") {
    const toward = wallSideToward(wall.a, wall.b, houseCenter);
    if (toward === "left") rightIsExterior = true;
    else leftIsExterior = true;
  }
  // Local +Z is the right-hand face (opposite wallLeftNormal).
  const exteriorZ: 1 | -1 = rightIsExterior ? 1 : -1;
  return { exteriorZ, leftIsExterior, rightIsExterior, leftLooksIntoRoom, rightLooksIntoRoom };
}

export function houseCenter(rooms: readonly RoomElement[], walls: readonly WallElement[]): Point2 {
  const pts: Point2[] = [];
  for (const room of rooms) pts.push(...room.polygon);
  if (pts.length === 0) {
    for (const wall of walls) pts.push(wall.a, wall.b);
  }
  if (pts.length === 0) return { x: 0, y: 0 };
  return polygonCentroid(pts);
}

export function wallLengthMm(wall: WallElement): number {
  return segmentLength(wall.a, wall.b);
}
