/**
 * Plain plan geometry, millimetres, x right and y down: the few functions the
 * dressing rules need, so the package stands on its own.
 */
export interface Pt {
  x: number;
  y: number;
}

export function signedArea(points: readonly Pt[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!, b = points[(i + 1) % points.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

export function centroid(points: readonly Pt[]): Pt {
  if (points.length === 0) return { x: 0, y: 0 };
  const area = signedArea(points);
  if (points.length < 3 || area === 0) {
    return { x: points.reduce((s, p) => s + p.x, 0) / points.length, y: points.reduce((s, p) => s + p.y, 0) / points.length };
  }
  let cx = 0, cy = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!, b = points[(i + 1) % points.length]!;
    const cross = a.x * b.y - b.x * a.y;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  return { x: cx / (6 * area), y: cy / (6 * area) };
}

export function pointInPolygon(p: Pt, polygon: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i]!, b = polygon[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y || Number.EPSILON) + a.x) inside = !inside;
  }
  return inside;
}

export function distanceToSegment(p: Pt, a: Pt, b: Pt): number {
  const abx = b.x - a.x, aby = b.y - a.y, len2 = abx * abx + aby * aby;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2));
  return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t));
}

export function distanceToBoundary(p: Pt, polygon: readonly Pt[]): number {
  let min = Infinity;
  for (let i = 0; i < polygon.length; i += 1) min = Math.min(min, distanceToSegment(p, polygon[i]!, polygon[(i + 1) % polygon.length]!));
  return min;
}

export const segmentLength = (a: Pt, b: Pt): number => Math.hypot(b.x - a.x, b.y - a.y);

/** The point `offsetMm` from `a` towards `b`. */
export function along(a: Pt, b: Pt, offsetMm: number): Pt {
  const len = segmentLength(a, b);
  return len === 0 ? { x: a.x, y: a.y } : { x: a.x + ((b.x - a.x) * offsetMm) / len, y: a.y + ((b.y - a.y) * offsetMm) / len };
}

/** Distance along `a`→`b` of the foot of `p` on it (may fall outside the segment), and how far `p` is from the line. */
export function project(p: Pt, a: Pt, b: Pt): { offsetMm: number; distanceMm: number; point: Pt } {
  const len = segmentLength(a, b);
  if (len === 0) return { offsetMm: 0, distanceMm: Math.hypot(p.x - a.x, p.y - a.y), point: { ...a } };
  const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
  const offsetMm = (p.x - a.x) * ux + (p.y - a.y) * uy;
  const point = { x: a.x + ux * offsetMm, y: a.y + uy * offsetMm };
  return { offsetMm, distanceMm: Math.hypot(p.x - point.x, p.y - point.y), point };
}
