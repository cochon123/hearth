import { describe, expect, it } from "vitest";
import type { Point2 } from "@hearth/engine/src/core/geometry/points";
import { polygonBounds } from "@hearth/engine/src/core/geometry/polygons";
import { polygonHasUncoveredArea } from "./spatial";

/** The rule as it was before only nearby pieces were looked at: every edge against every edge. The answers must not change. */
function before(room: readonly Point2[], covers: readonly (readonly Point2[])[]): boolean {
  const bounds = polygonBounds(room);
  if (!bounds || room.length < 3) return false;
  const polygons = [room, ...covers.filter((poly) => poly.length >= 3)];
  const edges = polygons.flatMap((polygon) => polygon.map((a, i) => [a, polygon[(i + 1) % polygon.length]!] as const));
  const events = new Set<number>([bounds.min.x, bounds.max.x]);
  for (const polygon of polygons) for (const point of polygon) if (point.x > bounds.min.x && point.x < bounds.max.x) events.add(point.x);
  const cross = (a: Point2, b: Point2, c: Point2, d: Point2) => {
    const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y;
    const den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-9) return undefined;
    const qx = c.x - a.x, qy = c.y - a.y;
    const t = (qx * sy - qy * sx) / den, u = (qx * ry - qy * rx) / den;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? a.x + t * rx : undefined;
  };
  for (let i = 0; i < edges.length; i += 1) for (let j = i + 1; j < edges.length; j += 1) {
    const x = cross(...edges[i]!, ...edges[j]!);
    if (x !== undefined && x > bounds.min.x && x < bounds.max.x) events.add(x);
  }
  const at = (polygon: readonly Point2[], x: number) => {
    const ys: number[] = [];
    for (let i = 0; i < polygon.length; i += 1) {
      const a = polygon[i]!, b = polygon[(i + 1) % polygon.length]!;
      if ((a.x <= x && x < b.x) || (b.x <= x && x < a.x)) ys.push(a.y + ((x - a.x) * (b.y - a.y)) / (b.x - a.x));
    }
    ys.sort((p, q) => p - q);
    const out: [number, number][] = [];
    for (let i = 0; i + 1 < ys.length; i += 2) if (ys[i + 1]! > ys[i]!) out.push([ys[i]!, ys[i + 1]!]);
    return out;
  };
  const xs = [...events].sort((a, b) => a - b);
  for (let i = 0; i + 1 < xs.length; i += 1) {
    if (xs[i + 1]! - xs[i]! < 1e-7) continue;
    const x = (xs[i]! + xs[i + 1]!) / 2;
    const cover = covers.flatMap((p) => at(p, x)).sort((a, b) => a[0] - b[0]);
    for (const [start, end] of at(room, x)) {
      let cursor = start;
      for (const [s, e] of cover) {
        if (e <= cursor + 1e-7) continue;
        if (s > cursor + 1e-7) break;
        cursor = Math.max(cursor, e);
        if (cursor >= end - 1e-7) break;
      }
      if (cursor < end - 1e-7) return true;
    }
  }
  return false;
}

/** A small seeded generator, so a failure can be replayed. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const rect = (x: number, y: number, w: number, h: number): Point2[] => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

describe("uncovered floor", () => {
  it("finds a gap and a full cover", () => {
    const room = rect(0, 0, 4000, 3000);
    expect(polygonHasUncoveredArea(room, [rect(0, 0, 4000, 3000)])).toBe(false);
    expect(polygonHasUncoveredArea(room, [rect(0, 0, 2000, 3000), rect(2000, 0, 2000, 3000)])).toBe(false);
    expect(polygonHasUncoveredArea(room, [rect(0, 0, 2000, 3000), rect(2100, 0, 1900, 3000)])).toBe(true);
    // a cover far away changes nothing
    expect(polygonHasUncoveredArea(room, [rect(0, 0, 4000, 3000), rect(90000, 90000, 10, 10)])).toBe(false);
  });

  it("answers as the whole-house version did, on rooms, walls and slanted roofs scattered over and around the room", () => {
    const next = random(2026_11_28);
    const grid = (n: number) => Math.round(n / 50) * 50;
    for (let trial = 0; trial < 600; trial += 1) {
      const room = rect(grid(next() * 6000), grid(next() * 6000), grid(1000 + next() * 5000), grid(1000 + next() * 5000));
      const covers: Point2[][] = [];
      const n = 1 + Math.floor(next() * 14);
      for (let k = 0; k < n; k += 1) {
        const kind = next();
        const x = grid(-4000 + next() * 18000), y = grid(-4000 + next() * 18000);
        if (kind < 0.5) covers.push(rect(x, y, grid(200 + next() * 7000), grid(200 + next() * 7000)));
        else if (kind < 0.8) covers.push(rect(x, y, grid(100 + next() * 6000), 150));
        else covers.push([{ x, y }, { x: x + grid(2000 + next() * 6000), y: y + grid(next() * 1500) }, { x: x + grid(1000 + next() * 5000), y: y + grid(2000 + next() * 5000) }]);
      }
      // half the time, cover the room exactly so the "no gap" answer is exercised as much as the other
      if (trial % 2 === 0) covers.push(rect(room[0]!.x, room[0]!.y, room[1]!.x - room[0]!.x, room[2]!.y - room[0]!.y));
      expect(polygonHasUncoveredArea(room, covers), `trial ${trial}`).toBe(before(room, covers));
    }
  });
});
