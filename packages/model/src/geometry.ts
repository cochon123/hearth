/**
 * Exact integer geometry on the stored grid. Inputs are integer points within +-MAX_COORD.
 * Orientation, crossing and containment are exact; distances for tolerance tests are floating.
 */
import { MAX_COORD } from "./tolerances";

export interface P {
  x: number;
  y: number;
}

export const eq = (a: P, b: P): boolean => a.x === b.x && a.y === b.y;
export const sub = (a: P, b: P): P => ({ x: a.x - b.x, y: a.y - b.y });

/** Cross product of (a - o) and (b - o). Exact within the coordinate range. */
export function cross(o: P, a: P, b: P): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

export function dot(o: P, a: P, b: P): number {
  return (a.x - o.x) * (b.x - o.x) + (a.y - o.y) * (b.y - o.y);
}

export const sign = (n: number): -1 | 0 | 1 => (n > 0 ? 1 : n < 0 ? -1 : 0);

export function dist(a: P, b: P): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function inRange(p: P): boolean {
  return Number.isInteger(p.x) && Number.isInteger(p.y) && Math.abs(p.x) <= MAX_COORD && Math.abs(p.y) <= MAX_COORD;
}

/** Twice the signed area (positive when counter-clockwise). Exact. */
export function area2(poly: readonly P[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s;
}

/** Nearest integer, halves away from zero, for a rational n / d (d != 0). Exact. */
// BigInt values are built with BigInt(): the repo's root config targets ES2017, which has the type but not the literal syntax.
const ZERO = BigInt(0);
const TWO = BigInt(2);

export function roundDiv(n: bigint, d: bigint): number {
  if (d < ZERO) {
    n = -n;
    d = -d;
  }
  const neg = n < ZERO;
  const abs = neg ? -n : n;
  const q = (TWO * abs + d) / (TWO * d);
  return Number(neg ? -q : q);
}

/** Round a floating number to the grid the same way. */
export function roundHalfAway(x: number): number {
  return x < 0 ? -Math.round(-x) : Math.round(x);
}

/** Is p on segment a-b (closed, exact)? */
export function onSegmentExact(p: P, a: P, b: P): boolean {
  if (cross(a, b, p) !== 0) return false;
  return Math.min(a.x, b.x) <= p.x && p.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= p.y && p.y <= Math.max(a.y, b.y);
}

/** Distance from p to the infinite line through a and b (floating). */
export function distToLine(p: P, a: P, b: P): number {
  const len = dist(a, b);
  return len === 0 ? dist(p, a) : Math.abs(cross(a, b, p)) / len;
}

/** Distance from p to segment a-b, and the parameter in tenths along it (floating). */
export function projectOnSegment(p: P, a: P, b: P): { distance: number; along: number } {
  const len = dist(a, b);
  if (len === 0) return { distance: dist(p, a), along: 0 };
  const t = dot(a, b, p) / (len * len);
  const c = Math.max(0, Math.min(1, t));
  const q = { x: a.x + (b.x - a.x) * c, y: a.y + (b.y - a.y) * c };
  return { distance: dist(p, q), along: c * len };
}

/**
 * Do segments a-b and c-d cross at a point that is interior to both (not an end of either)?
 * Touching and overlapping are reported separately by the caller; this is the proper crossing. Exact.
 */
export function properCross(a: P, b: P, c: P, d: P): boolean {
  const d1 = sign(cross(a, b, c));
  const d2 = sign(cross(a, b, d));
  const d3 = sign(cross(c, d, a));
  const d4 = sign(cross(c, d, b));
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Do two collinear segments share more than a point? Exact. */
export function collinearOverlap(a: P, b: P, c: P, d: P): boolean {
  if (cross(a, b, c) !== 0 || cross(a, b, d) !== 0) return false;
  const useX = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
  const lo1 = Math.min(useX ? a.x : a.y, useX ? b.x : b.y);
  const hi1 = Math.max(useX ? a.x : a.y, useX ? b.x : b.y);
  const lo2 = Math.min(useX ? c.x : c.y, useX ? d.x : d.y);
  const hi2 = Math.max(useX ? c.x : c.y, useX ? d.x : d.y);
  return Math.min(hi1, hi2) - Math.max(lo1, lo2) > 0;
}

/**
 * The intersection of the infinite lines a-b and c-d, rounded once to the grid.
 * Returns null for parallel lines. The arithmetic is BigInt, so there is no float error before the rounding.
 */
export function intersectLines(a: P, b: P, c: P, d: P): P | null {
  const rx = BigInt(b.x - a.x);
  const ry = BigInt(b.y - a.y);
  const sx = BigInt(d.x - c.x);
  const sy = BigInt(d.y - c.y);
  const den = rx * sy - ry * sx;
  if (den === ZERO) return null;
  const qpx = BigInt(c.x - a.x);
  const qpy = BigInt(c.y - a.y);
  const tNum = qpx * sy - qpy * sx;
  const x = BigInt(a.x) * den + tNum * rx;
  const y = BigInt(a.y) * den + tNum * ry;
  return { x: roundDiv(x, den), y: roundDiv(y, den) };
}

/** Rotate p about c by `degrees` (floating), rounded once to the grid. Rotation is the one place floats make a stored number. */
export function rotateAbout(p: P, c: P, degrees: number): P {
  const t = (degrees * Math.PI) / 180;
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + roundHalfAway(dx * cos - dy * sin), y: c.y + roundHalfAway(dx * sin + dy * cos) };
}

export type Where = "inside" | "boundary" | "outside";

/** Point in polygon, exact. */
export function locate(p: P, poly: readonly P[]): Where {
  let winding = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if (onSegmentExact(p, a, b)) return "boundary";
    if (a.y <= p.y) {
      if (b.y > p.y && cross(a, b, p) > 0) winding++;
    } else if (b.y <= p.y && cross(a, b, p) < 0) winding--;
  }
  return winding !== 0 ? "inside" : "outside";
}

/** Do two simple polygons' edges cross anywhere (proper crossing)? */
export function polygonSelfCrosses(poly: readonly P[]): boolean {
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      if (properCross(a, b, poly[j]!, poly[(j + 1) % n]!)) return true;
    }
  }
  return false;
}

/** Drop vertices that sit on a straight line between their neighbours. Exact. */
export function dropCollinear(poly: readonly P[]): P[] {
  const pts = [...poly];
  for (let changed = true; changed && pts.length > 3; ) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[(i + pts.length - 1) % pts.length]!;
      const here = pts[i]!;
      const next = pts[(i + 1) % pts.length]!;
      if (eq(prev, here) || cross(prev, here, next) === 0) {
        pts.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return pts;
}

/** The bounding box of points. */
export function bounds(poly: readonly P[]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of poly) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x0, y0, x1, y1 };
}

/** Point in a polygon with holes: inside the outer ring and outside every hole. A point on any ring is "boundary". Exact. */
export function locateRings(p: P, outer: readonly P[], holes: readonly (readonly P[])[] = []): Where {
  const w = locate(p, outer);
  if (w !== "inside") return w;
  for (const h of holes) {
    const lh = locate(p, h);
    if (lh === "boundary") return "boundary";
    if (lh === "inside") return "outside";
  }
  return "inside";
}

/**
 * Sample points strictly inside a simple polygon with holes, most generous first. Each is the middle of the widest
 * stretch of a horizontal line drawn through the middle of a band between two neighbouring vertex heights (of any ring),
 * so no vertex lies on the line and the crossings are never degenerate. Deterministic.
 */
export function interiorPoints(outer: readonly P[], holes: readonly (readonly P[])[] = [], max = 3): P[] {
  const rings = [outer, ...holes];
  const ys = [...new Set(rings.flatMap((r) => r.map((p) => p.y)))].sort((a, b) => a - b);
  const bands: { y: number; gap: number }[] = [];
  for (let i = 0; i + 1 < ys.length; i++) {
    const lo = ys[i]!;
    const hi = ys[i + 1]!;
    if (hi - lo < 2) continue;
    bands.push({ y: Math.floor((lo + hi) / 2), gap: hi - lo });
  }
  bands.sort((a, b) => b.gap - a.gap || a.y - b.y);
  const out: P[] = [];
  for (const band of bands) {
    const xs: number[] = [];
    for (const poly of rings) {
      const n = poly.length;
      for (let i = 0; i < n; i++) {
        const a = poly[i]!;
        const b = poly[(i + 1) % n]!;
        if ((a.y <= band.y && b.y > band.y) || (b.y <= band.y && a.y > band.y)) {
          xs.push(roundDiv(BigInt(a.x) * BigInt(b.y - a.y) + BigInt(band.y - a.y) * BigInt(b.x - a.x), BigInt(b.y - a.y)));
        }
      }
    }
    xs.sort((p, q) => p - q);
    // Pairs of crossings are the stretches inside: across all rings, the holes' edges end and begin them.
    let best: { x: number; w: number } | null = null;
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const w = xs[i + 1]! - xs[i]!;
      if (w >= 2 && (!best || w > best.w)) best = { x: Math.floor((xs[i]! + xs[i + 1]!) / 2), w };
    }
    if (!best) continue;
    const p = { x: best.x, y: band.y };
    if (locateRings(p, outer, holes) === "inside") out.push(p);
    if (out.length >= max) break;
  }
  return out;
}
