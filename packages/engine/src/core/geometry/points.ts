/** Plan-space point. Units: millimetres. Origin top-left, +x right, +y down. */

export interface Point2 {
  x: number;
  y: number;
}

export function point(x: number, y: number): Point2 {
  return { x, y };
}

export function distance(a: Point2, b: Point2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function midpoint(a: Point2, b: Point2): Point2 {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function lerpPoint(a: Point2, b: Point2, t: number): Point2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function almostEqual(a: number, b: number, eps = 0.01): boolean {
  return Math.abs(a - b) <= eps;
}

export function pointsEqual(a: Point2, b: Point2, eps = 0.01): boolean {
  return almostEqual(a.x, b.x, eps) && almostEqual(a.y, b.y, eps);
}

export function translatePoint(p: Point2, dx: number, dy: number): Point2 {
  return { x: p.x + dx, y: p.y + dy };
}

export function polylineLength(points: readonly Point2[]): number {
  let sum = 0;
  for (let i = 1; i < points.length; i += 1) {
    sum += distance(points[i - 1]!, points[i]!);
  }
  return sum;
}
