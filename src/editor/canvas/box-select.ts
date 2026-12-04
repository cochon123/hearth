import { distance, type Point2 } from "@/core/geometry/points";
import { isBeam, isDoor, isPost, isRoof, isRoom, isWall, isWindow } from "@/core/model/guards";
import type { HouseElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import { pointAlongSegment } from "@/core/geometry/segments";

interface WorldRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function normalizeRect(a: Point2, b: Point2): WorldRect {
  return {
    minX: Math.min(a.x, b.x),
    minY: Math.min(a.y, b.y),
    maxX: Math.max(a.x, b.x),
    maxY: Math.max(a.y, b.y),
  };
}

function pointInRect(p: Point2, r: WorldRect): boolean {
  return p.x >= r.minX && p.x <= r.maxX && p.y >= r.minY && p.y <= r.maxY;
}

function segmentHitsRect(a: Point2, b: Point2, r: WorldRect): boolean {
  if (pointInRect(a, r) || pointInRect(b, r)) return true;
  const edges: [Point2, Point2][] = [
    [
      { x: r.minX, y: r.minY },
      { x: r.maxX, y: r.minY },
    ],
    [
      { x: r.maxX, y: r.minY },
      { x: r.maxX, y: r.maxY },
    ],
    [
      { x: r.maxX, y: r.maxY },
      { x: r.minX, y: r.maxY },
    ],
    [
      { x: r.minX, y: r.maxY },
      { x: r.minX, y: r.minY },
    ],
  ];
  return edges.some(([p, q]) => segmentsIntersect(a, b, p, q));
}

function segmentsIntersect(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
  const d1 = cross(sub(b, a), sub(c, a));
  const d2 = cross(sub(b, a), sub(d, a));
  const d3 = cross(sub(d, c), sub(a, c));
  const d4 = cross(sub(d, c), sub(b, c));
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  return false;
}

function sub(a: Point2, b: Point2): Point2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

function cross(a: Point2, b: Point2): number {
  return a.x * b.y - a.y * b.x;
}

function bag(el: HouseElement): Record<string, unknown> {
  return el as unknown as Record<string, unknown>;
}

function asPoint(value: unknown): Point2 | null {
  if (!value || typeof value !== "object") return null;
  const o = value as Record<string, unknown>;
  if (typeof o.x === "number" && typeof o.y === "number") return { x: o.x, y: o.y };
  return null;
}

function elementHitsRect(el: HouseElement, model: HouseModel, rect: WorldRect): boolean {
  if (isWall(el) || isBeam(el)) return segmentHitsRect(el.a, el.b, rect);
  if (isPost(el)) return pointInRect(el.position, rect);
  if (isRoom(el) || isRoof(el)) {
    return el.polygon.some((p) => pointInRect(p, rect));
  }
  if (isDoor(el) || isWindow(el)) {
    const wall = model.elements[el.wallId];
    if (!wall || !isWall(wall)) return false;
    const p = pointAlongSegment(wall.a, wall.b, el.offsetMm + el.widthMm / 2);
    return pointInRect(p, rect);
  }
  const rec = bag(el);
  const pos = asPoint(rec.position);
  if (pos && pointInRect(pos, rect)) return true;
  const pts = rec.points;
  if (Array.isArray(pts)) {
    for (const p of pts) {
      const pt = asPoint(p);
      if (pt && pointInRect(pt, rect)) return true;
    }
  }
  const a = asPoint(rec.a);
  const b = asPoint(rec.b);
  if (a && b) return segmentHitsRect(a, b, rect);
  if (a) return pointInRect(a, rect);
  return false;
}

export function boxSelectIds(
  model: HouseModel,
  levelId: string,
  a: Point2,
  b: Point2,
  hiddenIds?: ReadonlySet<string>,
): string[] {
  if (distance(a, b) < 40) return [];
  const rect = normalizeRect(a, b);
  const ids: string[] = [];
  for (const el of Object.values(model.elements)) {
    if (el.levelId !== levelId) continue;
    if (hiddenIds?.has(el.id)) continue;
    if (elementHitsRect(el, model, rect)) ids.push(el.id);
  }
  return ids;
}
