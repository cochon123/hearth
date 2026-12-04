import { type Point2, pointsEqual } from "./points";
import { distanceToSegment } from "./segments";

/** Signed area via shoelace. Positive = winding matches +x then +y (CW in y-down). */
export function signedPolygonArea(points: readonly Point2[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

/** Floor area in mm². Always non-negative. */
export function polygonArea(points: readonly Point2[]): number {
  return Math.abs(signedPolygonArea(points));
}

export function polygonCentroid(points: readonly Point2[]): Point2 {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length < 3) {
    const x = points.reduce((s, p) => s + p.x, 0) / points.length;
    const y = points.reduce((s, p) => s + p.y, 0) / points.length;
    return { x, y };
  }
  const area = signedPolygonArea(points);
  if (area === 0) {
    const x = points.reduce((s, p) => s + p.x, 0) / points.length;
    const y = points.reduce((s, p) => s + p.y, 0) / points.length;
    return { x, y };
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const cross = a.x * b.y - b.x * a.y;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  const f = 1 / (6 * area);
  return { x: cx * f, y: cy * f };
}

export function pointInPolygon(p: Point2, polygon: readonly Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    const intersect =
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y || Number.EPSILON) + a.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function closePolygon(points: readonly Point2[]): Point2[] {
  if (points.length === 0) return [];
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (pointsEqual(first, last, 1)) return points.slice(0, -1);
  return [...points];
}

export function polygonBounds(points: readonly Point2[]): {
  min: Point2;
  max: Point2;
} | null {
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } };
}

/** Shortest distance from a point to any edge of the polygon. */
export function distanceToPolygonBoundary(p: Point2, polygon: readonly Point2[]): number {
  const poly = closePolygon(polygon);
  if (poly.length < 2) return Infinity;
  let min = Infinity;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    min = Math.min(min, distanceToSegment(p, a, b));
  }
  return min;
}

/** Positive inside, negative outside, magnitude = distance to the boundary. */
export function signedDistanceToPolygon(p: Point2, polygon: readonly Point2[]): number {
  const d = distanceToPolygonBoundary(p, polygon);
  return pointInPolygon(p, polygon) ? d : -d;
}

interface DiscObstacle {
  x: number;
  y: number;
  r: number;
}

function clearance(p: Point2, polygon: readonly Point2[], obstacles: readonly DiscObstacle[]): number {
  let d = signedDistanceToPolygon(p, polygon);
  for (const o of obstacles) {
    d = Math.min(d, Math.hypot(p.x - o.x, p.y - o.y) - o.r);
  }
  return d;
}

/**
 * Approximate pole of inaccessibility — the interior point farthest from the
 * boundary. Coarse grid search plus a local refinement pass (polylabel-like).
 * `cellSizeMm` is the coarse cell size; smaller is more accurate and slower.
 * Optional discs (door swings, etc.) are treated as extra obstacles.
 */
export function poleOfInaccessibility(
  polygon: readonly Point2[],
  cellSizeMm = 200,
  obstacles: readonly DiscObstacle[] = [],
): Point2 {
  const poly = closePolygon(polygon);
  const centroid = polygonCentroid(poly);
  if (poly.length < 3) return centroid;
  const b = polygonBounds(poly);
  if (!b) return centroid;

  const width = b.max.x - b.min.x;
  const height = b.max.y - b.min.y;
  if (width <= 0 || height <= 0) return centroid;

  let best = centroid;
  let bestD = clearance(centroid, poly, obstacles);

  const coarse = Math.max(cellSizeMm, Math.min(width, height) / 12);
  const nx = Math.max(3, Math.ceil(width / coarse));
  const ny = Math.max(3, Math.ceil(height / coarse));
  const dx = width / nx;
  const dy = height / ny;

  for (let i = 0; i < nx; i += 1) {
    for (let j = 0; j < ny; j += 1) {
      const p = { x: b.min.x + (i + 0.5) * dx, y: b.min.y + (j + 0.5) * dy };
      const d = clearance(p, poly, obstacles);
      if (d > bestD) {
        bestD = d;
        best = p;
      }
    }
  }

  let spanX = dx;
  let spanY = dy;
  for (let pass = 0; pass < 4; pass += 1) {
    spanX /= 3;
    spanY /= 3;
    let local = best;
    let localD = bestD;
    for (let i = -3; i <= 3; i += 1) {
      for (let j = -3; j <= 3; j += 1) {
        const p = { x: best.x + i * spanX, y: best.y + j * spanY };
        const d = clearance(p, poly, obstacles);
        if (d > localD) {
          localD = d;
          local = p;
        }
      }
    }
    best = local;
    bestD = localD;
  }

  return best;
}

function aabbSampleInside(
  polygon: readonly Point2[],
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
): boolean {
  if (halfW <= 0 || halfH <= 0) return true;
  const pts: Point2[] = [
    { x: cx - halfW, y: cy - halfH },
    { x: cx + halfW, y: cy - halfH },
    { x: cx + halfW, y: cy + halfH },
    { x: cx - halfW, y: cy + halfH },
    { x: cx, y: cy - halfH },
    { x: cx, y: cy + halfH },
    { x: cx - halfW, y: cy },
    { x: cx + halfW, y: cy },
  ];
  return pts.every((p) => pointInPolygon(p, polygon));
}

/**
 * Largest axis-aligned rectangle that fits inside `polygon`, searched around
 * `center` (defaults to the pole of inaccessibility). Used to size room labels.
 */
export function largestInscribedAabb(
  polygon: readonly Point2[],
  center?: Point2,
): { x: number; y: number; width: number; height: number } {
  const poly = closePolygon(polygon);
  const c = center ?? poleOfInaccessibility(poly);
  const b = polygonBounds(poly);
  if (!b || poly.length < 3) return { x: c.x, y: c.y, width: 0, height: 0 };

  const maxHalfW = Math.max(0, Math.min(c.x - b.min.x, b.max.x - c.x));
  const maxHalfH = Math.max(0, Math.min(c.y - b.min.y, b.max.y - c.y));
  let bestW = 0;
  let bestH = 0;
  const steps = 16;
  for (let i = 1; i <= steps; i += 1) {
    const hw = (maxHalfW * i) / steps;
    let lo = 0;
    let hi = maxHalfH;
    for (let k = 0; k < 14; k += 1) {
      const mid = (lo + hi) / 2;
      if (aabbSampleInside(poly, c.x, c.y, hw, mid)) lo = mid;
      else hi = mid;
    }
    const w = hw * 2;
    const h = lo * 2;
    if (w * h > bestW * bestH) {
      bestW = w;
      bestH = h;
    }
  }
  return { x: c.x, y: c.y, width: bestW, height: bestH };
}
