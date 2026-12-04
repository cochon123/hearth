import { reduceCore } from "@/core/commands/reducer";
import type { Command } from "@/core/commands/types";
import type { HouseModel } from "@/core/model/types";
import type { Point2 } from "@/core/geometry/points";
import { pointInPolygon } from "@/core/geometry/polygons";
import { distanceToSegment } from "@/core/geometry/segments";
import { isRoom, isWall } from "@/core/model/guards";
import { isFurnishing } from "@/systems/furnishings/elements";
import { isPlumbingFixture } from "@/systems/plumbing/elements";

/**
 * What moving a room moves. A room is the space its walls enclose (on the history it is derived from them and has no position of its own: moving its outline alone changes nothing), so moving a
 * room is moving its walls, with the doors and windows they carry, and the furniture and fixtures standing in it. A wall belongs to a room when it runs along one of its edges: parallel to it, and
 * the middle of the edge within the wall's thickness of the wall's line and between its ends. (A wall may run on past the room: an outside wall serves the rooms along it.) A partition that only
 * meets the outline at a point is not the room's.
 */
export function roomMoveIds(model: HouseModel, roomId: string): string[] {
  const room = model.elements[roomId];
  if (!room || !isRoom(room)) return [roomId];
  const ring = room.polygon;
  const alongEdge = (a: Point2, b: Point2, thickness: number): boolean =>
    ring.some((p, i) => {
      const q = ring[(i + 1) % ring.length]!;
      const el = Math.hypot(q.x - p.x, q.y - p.y);
      const wl = Math.hypot(b.x - a.x, b.y - a.y);
      if (el < 300 || wl < 1) return false;
      const sin = Math.abs((q.x - p.x) * (b.y - a.y) - (q.y - p.y) * (b.x - a.x)) / (el * wl);
      if (sin > 0.02) return false;
      return distanceToSegment({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, a, b) <= thickness + 60;
    });
  const ids = [roomId];
  for (const el of Object.values(model.elements)) {
    if (el.levelId !== room.levelId) continue;
    if (isWall(el)) {
      if (alongEdge(el.a, el.b, el.thicknessMm)) ids.push(el.id);
    } else if (isFurnishing(el) || isPlumbingFixture(el)) {
      const at = (el as { position?: Point2 }).position;
      if (at && pointInPolygon(at, ring)) ids.push(el.id);
    }
  }
  return ids;
}

/**
 * Commands that match a canvas drag: one move for the whole selection, so the
 * reducer can carry joined walls and rooms along without moving a shared
 * corner twice, and skips openings that already travel with their wall.
 */
export function moveCommandsForSelection(
  model: HouseModel,
  ids: readonly string[],
  dx: number,
  dy: number,
): Command[] {
  // a room is moved by its walls (and what is in it): see `roomMoveIds`
  const present = [...new Set(ids.filter((id) => model.elements[id]).flatMap((id) => (isRoom(model.elements[id]!) ? roomMoveIds(model, id) : [id])))];
  if (present.length === 0 || (dx === 0 && dy === 0)) return [];
  return [{ type: "elements.move", payload: { ids: present, dx, dy } }];
}

/** Non-destructive preview model used while dragging a selection. */
export function previewMovedModel(
  model: HouseModel,
  ids: readonly string[],
  dx: number,
  dy: number,
): HouseModel {
  const commands = moveCommandsForSelection(model, ids, dx, dy);
  let next = model;
  for (const command of commands) next = reduceCore(next, command);
  return next;
}
