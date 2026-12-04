import type { ExploreBuildContext, Point2, PropFacts, PropRoom, WallMountedPlacement } from "./contracts";
import { placedMatrix } from "./place";
import { pointAlongSegment, pointInPolygon, projectPointOnSegment, segmentLength } from "./geometry";

export function finishedCeilingM(ctx: ExploreBuildContext, point: Point2): number {
  return (ctx.ceilingAtMm?.(point) ?? ctx.level.ceilingMm - 8) / 1000;
}

/** Choose a solid wall patch; openings and wall ends cannot support a fitting. */
export function wallSurfaceFor(facts: PropFacts, levelId: string, el: WallMountedPlacement, heightMm: number, widthMm = 95, bodyHeightMm = 90) {
  const walls = facts.walls.filter(wall => wall.levelId === levelId &&
    (!el.wallId || wall.id === el.wallId) && (!el.segmentId || wall.segmentId === el.segmentId));
  const bottom = heightMm - bodyHeightMm / 2;
  const top = heightMm + bodyHeightMm / 2;
  return walls.map(wall => {
    const projection = projectPointOnSegment(el.position, wall.a, wall.b);
    const offsetMm = el.wallId && el.offsetMm !== undefined ? el.offsetMm : projection.offsetMm;
    return { wall, offsetMm, distance: projection.distanceMm, point: pointAlongSegment(wall.a, wall.b, offsetMm) };
  }).filter(({ wall, offsetMm, distance }) => {
    const start = offsetMm - widthMm / 2;
    const end = offsetMm + widthMm / 2;
    const reachable = el.wallId || distance <= wall.thicknessMm / 2 + 180;
    return reachable && start >= 0 && end <= segmentLength(wall.a, wall.b) && bottom >= 0 && top <= wall.heightMm &&
      !wall.openings.some(o => end > o.offsetMm && start < o.offsetMm + o.widthMm &&
        top > o.sillHeightMm && bottom < o.sillHeightMm + o.heightMm);
  }).sort((a, b) => a.distance - b.distance)[0];
}

export function wallMount(ctx: ExploreBuildContext, el: WallMountedPlacement, heightMm: number, outside = false, widthMm = 95, bodyHeightMm = 90) {
  const hit = wallSurfaceFor(ctx.facts, ctx.level.id, el, heightMm, widthMm, bodyHeightMm);
  let at = el.position;
  let yaw = 0;
  if (hit) {
    const { wall, point } = hit;
    const dx = wall.b.x - wall.a.x, dy = wall.b.y - wall.a.y, length = Math.hypot(dx, dy) || 1;
    const nx = -dy / length, ny = dx / length, reach = wall.thicknessMm / 2 + 60;
    const plus = { x: point.x + nx * reach, y: point.y + ny * reach };
    const minus = { x: point.x - nx * reach, y: point.y - ny * reach };
    const rooms = ctx.facts.rooms.filter(r => r.levelId === ctx.level.id);
    const inside = (p: Point2, r: PropRoom) => pointInPolygon(p, r.polygon) && !r.holes.some(hole => pointInPolygon(p, hole));
    const room = rooms.find(r => r.id === el.roomId);
    const roomSide = room && (inside(plus, room) ? 1 : inside(minus, room) ? -1 : undefined);
    const signed = (el.position.x - point.x) * nx + (el.position.y - point.y) * ny;
    const facing = el.rotation === undefined ? undefined : el.rotation * Math.PI / 180;
    const turnedSide = facing === undefined ? undefined : Math.cos(facing) * nx + Math.sin(facing) * ny >= 0 ? 1 : -1;
    const face = el.wallSide ?? turnedSide;
    let side = roomSide ?? (Math.abs(signed) > 1 ? Math.sign(signed) : face ?? 1);
    if (outside || Math.abs(signed) <= 1 && !roomSide && face === undefined) {
      const left = rooms.some(r => inside(plus, r));
      const right = rooms.some(r => inside(minus, r));
      if (left !== right) side = (left ? 1 : -1) * (outside ? -1 : 1);
    }
    at = { x: point.x + side * nx * wall.thicknessMm / 2, y: point.y + side * ny * wall.thicknessMm / 2 };
    yaw = Math.atan2(side * nx, side * ny);
  }
  return placedMatrix([at.x / 1000, (ctx.level.elevationMm + heightMm) / 1000, at.y / 1000], yaw);
}
