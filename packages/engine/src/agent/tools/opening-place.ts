import type { HouseModel } from "@/core/model/types";

/** A room edge this close to a wall's centreline counts as bounded by it. */
const ROOM_EDGE_TOLERANCE_MM = 400;

/**
 * Offset along a wall (from its point a) that centres an opening of
 * `widthMm` on the stretch of that wall bounding `roomId`. Placing by room
 * spares the caller from working out which way the wall runs.
 */
export function offsetForRoom(
  model: HouseModel,
  wallId: string,
  roomId: string,
  widthMm: number,
  toRoomId?: string,
): { offsetMm: number } | { error: string } {
  const own = stretchesOnWall(model, wallId, roomId);
  if ("error" in own) return own;
  const room = model.elements[roomId]!;
  const wall = model.elements[wallId]!;
  let spans = own;
  if (toRoomId) {
    // A door between two rooms belongs where both rooms meet the wall.
    const other = stretchesOnWall(model, wallId, toRoomId);
    if ("error" in other) return other;
    spans = own.flatMap((a) =>
      other
        .map((b) => ({ from: Math.max(a.from, b.from), to: Math.min(a.to, b.to) }))
        .filter((span) => span.to > span.from),
    );
    if (!spans.length) {
      return { error: `${room.name ?? roomId} and ${model.elements[toRoomId]!.name ?? toRoomId} do not meet along ${wall.name ?? wallId}. Pick the wall they share.` };
    }
  }
  // The longest stretch that fits; a room can meet a wall in separate pieces.
  const fitting = spans.filter((span) => span.to - span.from >= widthMm).sort((a, b) => (b.to - b.from) - (a.to - a.from));
  const best = fitting[0];
  if (!best) {
    const longest = Math.max(...spans.map((span) => span.to - span.from));
    return { error: `${room.name ?? roomId} has at most ${Math.round(longest)} mm of ${wall.name ?? wallId}${toRoomId ? " shared with the other room" : ""}; the opening is ${Math.round(widthMm)} mm wide.` };
  }
  return { offsetMm: Math.round((best.from + best.to) / 2 - widthMm / 2) };
}

/** The separate stretches of a wall (distances from its point a) that a room's edges run along. */
function stretchesOnWall(
  model: HouseModel,
  wallId: string,
  roomId: string,
): { from: number; to: number }[] | { error: string } {
  const wall = model.elements[wallId];
  const room = model.elements[roomId];
  if (!wall || wall.kind !== "wall") return { error: `${wallId} is not a wall on the plan.` };
  if (!room || room.kind !== "room") return { error: `${roomId} is not a room on the plan.` };
  const dx = wall.b.x - wall.a.x;
  const dy = wall.b.y - wall.a.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return { error: `${wall.name ?? wallId} has no length.` };
  const ux = dx / length;
  const uy = dy / length;
  const across = (pt: { x: number; y: number }) => Math.abs((pt.x - wall.a.x) * -uy + (pt.y - wall.a.y) * ux);
  const along = (pt: { x: number; y: number }) => (pt.x - wall.a.x) * ux + (pt.y - wall.a.y) * uy;
  const spans: { from: number; to: number }[] = [];
  const points = room.polygon;
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    if (across(p) > ROOM_EDGE_TOLERANCE_MM || across(q) > ROOM_EDGE_TOLERANCE_MM) continue;
    const from = Math.max(0, Math.min(along(p), along(q)));
    const to = Math.min(length, Math.max(along(p), along(q)));
    if (to > from) spans.push({ from, to });
  }
  // Edges that meet end to end are one stretch.
  spans.sort((a, b) => a.from - b.from);
  const merged: { from: number; to: number }[] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && span.from <= last.to + 1) last.to = Math.max(last.to, span.to);
    else merged.push({ ...span });
  }
  if (!merged.length) {
    return { error: `${room.name ?? roomId} does not border ${wall.name ?? wallId}. Pick a wall on that room's edge.` };
  }
  return merged;
}
