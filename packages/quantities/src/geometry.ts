/**
 * The little geometry the measures need, on the building's own numbers (tenths of a millimetre, plan x to the right and y down the page, heights up). Everything here reads rings and
 * heights; nothing is estimated.
 */
import type { Pt, Pt3, Ring } from "@hearth/compiler";

/** Tenths of a millimetre to metres, square metres, cubic metres. */
export const M = 1e-4;
export const M2 = 1e-8;
export const M3 = 1e-12;

/** Twice the signed area of a ring (counter-clockwise positive), tenths squared. */
export function area2(r: readonly Pt[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!, q = r[(i + 1) % r.length]!;
    s += p.x * q.y - q.x * p.y;
  }
  return s;
}

export const areaOf = (r: readonly Pt[]): number => Math.abs(area2(r)) / 2;

export function perimeter(r: readonly Pt[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!, q = r[(i + 1) % r.length]!;
    s += Math.hypot(q.x - p.x, q.y - p.y);
  }
  return s;
}

/** The area of a polygon in space (a roof plane), by the vector area: right for any planar ring however it is tilted. */
export function area3(r: readonly Pt3[]): number {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!, q = r[(i + 1) % r.length]!;
    x += p.y * q.z - p.z * q.y;
    y += p.z * q.x - p.x * q.z;
    z += p.x * q.y - p.y * q.x;
  }
  return Math.hypot(x, y, z) / 2;
}

/** Whether a point is inside a ring (crossing number; a point on the edge may go either way). */
export function inside(p: Pt, r: readonly Pt[]): boolean {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, b = r[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** The height of a line (piecewise straight, from the start) at `s`; past an end it goes on along its last stretch. */
export function lineAt(top: readonly { s: number; z: number }[], s: number): number {
  if (top.length === 1) return top[0]!.z;
  const first = top[0]!, second = top[1]!, last = top[top.length - 1]!, before = top[top.length - 2]!;
  if (s <= first.s) return first.z + ((second.z - first.z) * (s - first.s)) / (second.s - first.s || 1);
  if (s >= last.s) return last.z + ((last.z - before.z) * (s - last.s)) / (last.s - before.s || 1);
  for (let i = 0; i + 1 < top.length; i++) {
    const a = top[i]!, b = top[i + 1]!;
    if (s <= b.s) return b.s === a.s ? b.z : a.z + ((b.z - a.z) * (s - a.s)) / (b.s - a.s);
  }
  return last.z;
}

/** The area under a line (above `base`, never below it) between 0 and `len`: the stretches between the places the line bends, each a trapezoid. */
export function areaUnder(top: readonly { s: number; z: number }[], base: number, len: number): number {
  const cuts = [...new Set([0, len, ...top.map((p) => p.s).filter((s) => s > 0 && s < len)])].sort((a, b) => a - b);
  let sum = 0;
  for (let i = 0; i + 1 < cuts.length; i++) {
    const h0 = Math.max(0, lineAt(top, cuts[i]!) - base);
    const h1 = Math.max(0, lineAt(top, cuts[i + 1]!) - base);
    sum += ((h0 + h1) / 2) * (cuts[i + 1]! - cuts[i]!);
  }
  return sum;
}

export type { Ring };
