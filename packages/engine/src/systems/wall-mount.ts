import type { Point2 } from "@/core/geometry/points";
import { pointInPolygon } from "@/core/geometry/polygons";
import { isRoom } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";
import { roomsOnLevel } from "@/core/model/queries";
import { wallSurfaceFor } from "./placement-surfaces";

export interface WallMountedPlacement {
  position: Point2;
  wallId?: string;
  offsetMm?: number;
  roomId?: string;
  wallSide?: -1 | 1;
}

/** One wall face for Architect and Explore, independent of rendering libraries. */
export function wallMountPose(model: HouseModel, levelId: string, element: WallMountedPlacement,
  heightMm: number, outside = false, widthMm = 95, bodyHeightMm = 90) {
  const surface = wallSurfaceFor(model, levelId, element, heightMm, widthMm, bodyHeightMm);
  if (!surface) return { position: element.position, yaw: 0 };
  const { wall, point } = surface;
  const dx = wall.b.x - wall.a.x, dy = wall.b.y - wall.a.y, length = Math.hypot(dx, dy);
  if (length < 1) return { position: element.position, yaw: 0 };
  const nx = -dy / length, ny = dx / length, inset = wall.thicknessMm / 2 + 60;
  const plus = { x: point.x + nx * inset, y: point.y + ny * inset };
  const minus = { x: point.x - nx * inset, y: point.y - ny * inset };
  const signed = (element.position.x - point.x) * nx + (element.position.y - point.y) * ny;
  const room = element.roomId ? model.elements[element.roomId] : undefined;
  const roomSide = room && isRoom(room) && room.levelId === levelId
    ? pointInPolygon(plus, room.polygon) ? 1 : pointInPolygon(minus, room.polygon) ? -1 : undefined
    : undefined;
  let side = roomSide ?? (Math.abs(signed) > 1 ? signed < 0 ? -1 : 1 : element.wallSide ?? 1);
  if ((Math.abs(signed) <= 1 && !roomSide && element.wallSide === undefined) || outside) {
    const rooms = roomsOnLevel(model, levelId);
    const hasPlus = rooms.some(r => pointInPolygon(plus, r.polygon));
    const hasMinus = rooms.some(r => pointInPolygon(minus, r.polygon));
    if (hasPlus !== hasMinus) side = outside ? hasPlus ? -1 : 1 : hasPlus ? 1 : -1;
  }
  return { position: { x: point.x + side * nx * wall.thicknessMm / 2, y: point.y + side * ny * wall.thicknessMm / 2 },
    yaw: Math.atan2(side * nx, side * ny) };
}
