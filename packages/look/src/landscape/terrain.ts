import type { Point2 } from "./points";
import { distanceToPolygonBoundary, pointInPolygon } from "./polygons";
import { distanceToSegment } from "./segments";
import type { Quality } from "./contracts";
import type { V3 } from "./mesh";
import type { TriSink } from "./soup";
import { lerp, noise2, smoothstep } from "./noise";
import { subtractConvex } from "./clipping";

/** Every number that shapes the land. Metres unless a name says otherwise. */
export const LAND = {
  /** The ground reaches this far from the house. */
  radius: 2600,
  /** Dead flat this far beyond the lot lines, then the hills ease in over `onset`. */
  flat: 60,
  onset: 160,
  /** The street stays level this far to either side of its axis, then eases away. */
  corridor: 16,
  corridorEase: 90,
  /** Hill height near the house and at the edge of the world. */
  near: 5,
  far: 190,
  contrast: 2.4,
  /** Extra rise at the edge of the world, metres. */
  lift: 70,
  waves: [2400, 1100, 520, 240] as const,
  weights: [0.46, 0.32, 0.15, 0.07] as const,
  segments: { smooth: 64, beautiful: 96 } as Record<Quality, number>,
  /** Ring spacing: at least this, growing with distance so the far land stays cheap. */
  step: 10,
  stepGrowth: 0.12,
};

export interface TerrainInput {
  /** Lot corners, plan millimetres. */
  boundary: readonly Point2[];
  /** Plan millimetres. */
  center: Point2;
  /** The street axis, plan millimetres, long enough to run off into the distance. */
  street: { a: Point2; b: Point2 };
  /** Height of the level ground, world metres. */
  base: number;
  seed: number;
  quality: Quality;
  /** Convex excavations, plan millimetres. The land stays outside them. */
  holes?: readonly Point2[][];
}

export interface Terrain {
  /** The land's own height, world metres. */
  heightAt(x: number, z: number): number;
  /** Where the drawn mesh sits: use this to plant things so they stand on what is seen. */
  surfaceAt(x: number, z: number): number;
  /** Writes the upward-facing ground into `surf`. Returns the triangle count. */
  build(surf: TriSink): number;
  /** Distance from the lot lines, metres; 0 inside. */
  lotDistance(x: number, z: number): number;
  /** Highest point, for tests and framing. */
  maxHeight: number;
}

const MM = 0.001;

export function createTerrain(input: TerrainInput): Terrain {
  const { boundary, base, seed } = input;
  const cx = input.center.x * MM, cz = input.center.y * MM;
  const N = LAND.segments[input.quality];
  const lotDistance = (x: number, z: number): number => {
    const p = { x: x / MM, y: z / MM };
    return pointInPolygon(p, boundary) ? 0 : distanceToPolygonBoundary(p, boundary) * MM;
  };
  const streetDistance = (x: number, z: number) => distanceToSegment({ x: x / MM, y: z / MM }, input.street.a, input.street.b) * MM;
  const spacingAt = (r: number) => Math.max(LAND.step, r * LAND.stepGrowth);
  const ox = (seed % 997) * 13.7, oz = (seed % 991) * 7.3;

  /** Fractal in 0..1. Waves shorter than the mesh can show fade out so the far hills stay smooth. */
  const shape = (x: number, z: number, spacing: number): number => {
    let sum = 0, weight = 0;
    for (let i = 0; i < LAND.waves.length; i++) {
      const wave = LAND.waves[i]!;
      const w = LAND.weights[i]! * smoothstep(spacing * 2.5, spacing * 7, wave);
      if (w <= 0) continue;
      sum += w * noise2((x + ox) / wave, (z + oz) / wave, seed + i * 31);
      weight += LAND.weights[i]!;
    }
    return weight > 0 ? sum / weight : 0.5;
  };
  // Averaged noise hugs 0.5, so stretch it before shaping or most of the land would stay flat.
  const relief = (u: number) => 0.05 + 0.95 * smoothstep(0.1, 0.95, 0.5 + (u - 0.5) * LAND.contrast);
  /** Metres above the lawn. Zero in the flat zone and along the street, easing in beyond. */
  const rise = (x: number, z: number, spacing: number): number => {
    const d = lotDistance(x, z);
    if (d <= LAND.flat) return 0;
    const r = Math.hypot(x - cx, z - cz);
    const mask = smoothstep(LAND.flat, LAND.flat + LAND.onset, d) * smoothstep(LAND.corridor, LAND.corridor + LAND.corridorEase + r * 0.35, streetDistance(x, z));
    if (mask === 0) return 0;
    const amp = lerp(LAND.near, LAND.far, Math.pow(smoothstep(80, LAND.radius * 0.95, r), 1.3));
    // The land also lifts a little everywhere with distance, so the horizon is never a ruler line whatever the seed.
    return mask * (amp * relief(shape(x, z, spacing)) + LAND.lift * smoothstep(500, LAND.radius, r) ** 2);
  };
  const heightAt = (x: number, z: number): number => base + rise(x, z, spacingAt(Math.hypot(x - cx, z - cz)));

  // Rings: fine near the house, widening outward. Every ring has the same segment count so rows stitch.
  const radii = [0];
  while (radii[radii.length - 1]! < LAND.radius) radii.push(Math.min(LAND.radius, radii[radii.length - 1]! + spacingAt(radii[radii.length - 1]!)));
  const rows = radii.length;
  const heights = new Float32Array(rows * N);
  let maxHeight = base;
  for (let k = 0; k < rows; k++) {
    const r = radii[k]!, spacing = spacingAt(r);
    for (let j = 0; j < N; j++) {
      const a = (j / N) * Math.PI * 2;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      const h = rise(x, z, spacing);
      heights[k * N + j] = base + h; maxHeight = Math.max(maxHeight, base + h);
    }
  }
  // Normals from the neighbouring vertices, so no extra noise is needed.
  const normals = new Float32Array(rows * N * 3);
  for (let k = 0; k < rows; k++) for (let j = 0; j < N; j++) {
    const k0 = Math.max(0, k - 1), k1 = Math.min(rows - 1, k + 1);
    const a0 = (((j + N - 1) % N) / N) * Math.PI * 2, a1 = (((j + 1) % N) / N) * Math.PI * 2;
    const r = radii[k]!;
    const ax = Math.cos(a1) * r - Math.cos(a0) * r, az = Math.sin(a1) * r - Math.sin(a0) * r, ay = heights[k * N + (j + 1) % N]! - heights[k * N + (j + N - 1) % N]!;
    const a = (j / N) * Math.PI * 2;
    const rx = Math.cos(a) * (radii[k1]! - radii[k0]!), rz = Math.sin(a) * (radii[k1]! - radii[k0]!), ry = heights[k1 * N + j]! - heights[k0 * N + j]!;
    // Tangent x radial: points up for a ring that grows outward.
    let nx = ay * rz - az * ry, ny = az * rx - ax * rz, nz = ax * ry - ay * rx;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const l = Math.hypot(nx, ny, nz);
    const i = (k * N + j) * 3;
    if (l < 1e-9) normals[i + 1] = 1; else { normals[i] = nx / l; normals[i + 1] = ny / l; normals[i + 2] = nz / l; }
  }
  const vertex = (k: number, j: number): V3 => {
    const a = ((j % N) / N) * Math.PI * 2, r = radii[k]!;
    return [cx + Math.cos(a) * r, heights[k * N + (j % N)]!, cz + Math.sin(a) * r];
  };
  const normal = (k: number, j: number): V3 => { const i = (k * N + (j % N)) * 3; return [normals[i]!, normals[i + 1]!, normals[i + 2]!]; };

  const surfaceAt = (x: number, z: number): number => {
    const dx = x - cx, dz = z - cz, r = Math.hypot(dx, dz);
    if (r >= radii[rows - 1]!) return heights[(rows - 1) * N]!;
    let lo = 0, hi = rows - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (radii[mid]! <= r) lo = mid; else hi = mid; }
    let a = Math.atan2(dz, dx); if (a < 0) a += Math.PI * 2;
    const s = (a / (Math.PI * 2)) * N, j = Math.min(N - 1, Math.floor(s));
    // The cell is split along its inner-j to outer-j+1 diagonal, as drawn below.
    const A = vertex(lo, j), B = vertex(lo, j + 1), C = vertex(hi, j + 1), D = vertex(hi, j);
    const inTri = (p: V3, q: V3, w: V3): number | null => {
      const det = (q[2] - w[2]) * (p[0] - w[0]) + (w[0] - q[0]) * (p[2] - w[2]);
      if (Math.abs(det) < 1e-9) return null;
      const l1 = ((q[2] - w[2]) * (x - w[0]) + (w[0] - q[0]) * (z - w[2])) / det;
      const l2 = ((w[2] - p[2]) * (x - w[0]) + (p[0] - w[0]) * (z - w[2])) / det;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) return null;
      return l1 * p[1] + l2 * q[1] + l3 * w[1];
    };
    return inTri(A, C, D) ?? inTri(A, B, C) ?? heights[lo * N + j]!;
  };

  const build = (surf: TriSink): number => {
    let count = 0;
    const holes = input.holes?.map(ring => ({ ring, bounds: { x0: Math.min(...ring.map(p => p.x)), x1: Math.max(...ring.map(p => p.x)), y0: Math.min(...ring.map(p => p.y)), y1: Math.max(...ring.map(p => p.y)) } })) ?? [];
    const emit = (a: V3, b: V3, c: V3, na: V3, nb: V3, nc: V3) => {
      if (!holes.length) { surf.smoothTri(a, b, c, na, nb, nc); count++; return; }
      const x0 = Math.min(a[0], b[0], c[0]) / MM, x1 = Math.max(a[0], b[0], c[0]) / MM;
      const y0 = Math.min(a[2], b[2], c[2]) / MM, y1 = Math.max(a[2], b[2], c[2]) / MM;
      const cuts = holes.filter(({ bounds: b }) => b.x0 < x1 && b.x1 > x0 && b.y0 < y1 && b.y1 > y0);
      if (!cuts.length) { surf.smoothTri(a, b, c, na, nb, nc); count++; return; }
      const triangle = [a, b, c].map(p => ({ x: p[0] / MM, y: p[2] / MM }));
      let fragments = [triangle];
      for (const { ring } of cuts) fragments = fragments.flatMap(fragment => subtractConvex(fragment, ring));
      if (fragments.length === 1 && fragments[0]!.every((p, i) => p === triangle[i])) { surf.smoothTri(a, b, c, na, nb, nc); count++; return; }
      const det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      const vertexAt = (p: Point2): { p: V3; n: V3 } => {
        const x = p.x * MM, z = p.y * MM;
        const wa = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / det;
        const wb = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / det;
        const wc = 1 - wa - wb;
        const n: V3 = [0, 1, 2].map(i => wa * na[i]! + wb * nb[i]! + wc * nc[i]!) as V3;
        const length = Math.hypot(...n) || 1;
        return { p: [x, wa * a[1] + wb * b[1] + wc * c[1], z], n: n.map(v => v / length) as V3 };
      };
      for (const fragment of fragments) for (let i = 1; i + 1 < fragment.length; i++) {
        const p = vertexAt(fragment[0]!), q = vertexAt(fragment[i]!), r = vertexAt(fragment[i + 1]!);
        surf.smoothTri(p.p, q.p, r.p, p.n, q.n, r.n); count++;
      }
    };
    for (let k = 0; k + 1 < rows; k++) for (let j = 0; j < N; j++) {
      const A = vertex(k, j), B = vertex(k, j + 1), C = vertex(k + 1, j + 1), D = vertex(k + 1, j);
      emit(A, C, D, normal(k, j), normal(k + 1, j + 1), normal(k + 1, j));
      if (k > 0) emit(A, B, C, normal(k, j), normal(k, j + 1), normal(k + 1, j + 1));
    }
    return count;
  };

  return { heightAt, surfaceAt, build, lotDistance, maxHeight };
}
