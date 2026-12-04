import { IcosahedronGeometry } from "three";
import type { V3 } from "./mesh";
import type { TriSink } from "./soup";
import { fbm3 } from "./noise";

/** Unique-vertex icosphere so the lump noise runs once per vertex, not once per triangle corner. */
interface Sphere { verts: Float32Array; faces: Uint16Array }
const spheres = new Map<number, Sphere>();

function sphere(detail: number): Sphere {
  const cached = spheres.get(detail);
  if (cached) return cached;
  const geometry = new IcosahedronGeometry(1, detail);
  const p = geometry.getAttribute("position");
  const ids = new Map<string, number>();
  const verts: number[] = []; const faces: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const key = `${Math.round(p.getX(i) * 1e4)},${Math.round(p.getY(i) * 1e4)},${Math.round(p.getZ(i) * 1e4)}`;
    let id = ids.get(key);
    if (id === undefined) { id = verts.length / 3; ids.set(key, id); verts.push(p.getX(i), p.getY(i), p.getZ(i)); }
    faces.push(id);
  }
  geometry.dispose();
  const built = { verts: new Float32Array(verts), faces: new Uint16Array(faces) };
  spheres.set(detail, built);
  return built;
}

/** Triangles of an icosphere at a detail level, for budgeting. */
export const sphereTriangles = (detail: number) => sphere(detail).faces.length / 3;

export interface Lobe {
  center: V3;
  radii: V3;
  /** Lump height as a share of the radius. */
  lump: number;
  /** Lumps per unit sphere. */
  freq: number;
  seed: number;
  detail: number;
  /** Shading is pulled toward the way out of this point so a crown lights as one volume. */
  crown: V3;
  crownRadii: V3;
  /** 0 keeps each lump's own normals, 1 shades purely as one smooth crown. */
  blend: number;
  /** Triangles whose corners all sit below this height are the buried part and are dropped. */
  minY?: number;
  /** Skip the per-lump normal tilt: far and tiny lobes shade fine as one smooth volume, at a third of the cost. */
  smooth?: boolean;
  /** Keep every normal off the 'ground' test: for petals and other small things above the floor. */
  safe?: boolean;
}

const EPS = 0.08;

/** A displaced ellipsoid with analytic-ish normals: bumpy outline, soft shading. */
export function addLobe(surf: TriSink, o: Lobe): void {
  const { verts, faces } = sphere(o.detail);
  const n = verts.length / 3;
  const P: V3[] = new Array(n), N: V3[] = new Array(n);
  const [rx, ry, rz] = o.radii;
  const f = o.freq, seed = o.seed;
  const lump = (x: number, y: number, z: number) => (fbm3(x * f + seed, y * f, z * f, seed, 2) - 0.5) * 2 * o.lump;
  for (let i = 0; i < n; i++) {
    const ux = verts[i * 3]!, uy = verts[i * 3 + 1]!, uz = verts[i * 3 + 2]!;
    const d = lump(ux, uy, uz);
    const s = 1 + d;
    const px = o.center[0] + ux * rx * s, py = o.center[1] + uy * ry * s, pz = o.center[2] + uz * rz * s;
    // Ellipsoid normal, tilted away from rising lumps.
    let nx = ux / rx, ny = uy / ry, nz = uz / rz;
    let l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    if (!o.smooth) {
      let tx = -uz, tz = ux;
      const tl = Math.hypot(tx, tz);
      if (tl < 1e-4) { tx = 1; tz = 0; } else { tx /= tl; tz /= tl; }
      const bx = -uy * tz, by = uz * tx - ux * tz, bz = uy * tx;
      const g1 = (lump(ux + tx * EPS, uy, uz + tz * EPS) - d) / EPS, g2 = (lump(ux + bx * EPS, uy + by * EPS, uz + bz * EPS) - d) / EPS;
      nx -= (g1 * tx + g2 * bx) * 1.1; ny -= g2 * by * 1.1; nz -= (g1 * tz + g2 * bz) * 1.1;
      l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    }
    if (o.blend > 0) {
      let cx = (px - o.crown[0]) / o.crownRadii[0], cy = (py - o.crown[1]) / o.crownRadii[1], cz = (pz - o.crown[2]) / o.crownRadii[2];
      const cl = Math.hypot(cx, cy, cz) || 1; cx /= cl; cy /= cl; cz /= cl;
      nx += (cx - nx) * o.blend; ny += (cy - ny) * o.blend; nz += (cz - nz) * o.blend;
      l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    }
    P[i] = [px, py, pz];
    N[i] = o.safe ? walkSafe([nx, ny, nz]) : [nx, ny, nz];
  }
  const minY = o.minY ?? -Infinity;
  for (let t = 0; t < faces.length; t += 3) {
    const a = faces[t]!, b = faces[t + 1]!, c = faces[t + 2]!;
    if (P[a]![1] < minY && P[b]![1] < minY && P[c]![1] < minY) continue;
    if (faces3(P[a]!, P[b]!, P[c]!, N[a]!, N[b]!, N[c]!)) surf.smoothTri(P[a]!, P[b]!, P[c]!, N[a]!, N[b]!, N[c]!);
    else {
      const A = P[a]!, B = P[b]!, C = P[c]!;
      const x = (B[1] - A[1]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[1] - A[1]);
      const y = (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]);
      const z = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
      const length = Math.hypot(x, y, z);
      if (length < 1e-12) continue;
      const normal: V3 = [x / length, y / length, z / length];
      const n = o.safe ? walkSafe(normal) : normal;
      surf.smoothTri(A, B, C, n, n, n);
    }
  }
}

function faces3(a: V3, b: V3, c: V3, na: V3, nb: V3, nc: V3): boolean {
  const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2], e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
  const x = e1y * e2z - e1z * e2y, y = e1z * e2x - e1x * e2z, z = e1x * e2y - e1y * e2x;
  const l = Math.hypot(x, y, z);
  if (l < 1e-12) return false;
  const floor = 0.02 * l;
  return x * na[0] + y * na[1] + z * na[2] > floor && x * nb[0] + y * nb[1] + z * nb[2] > floor && x * nc[0] + y * nc[1] + z * nc[2] > floor;
}

/** A triangle of smooth normals, wound to face the way they point. Degenerate ones are skipped. */
export function smoothTriFacing(surf: TriSink, a: V3, b: V3, c: V3, n: V3): void {
  const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2], e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
  const x = e1y * e2z - e1z * e2y, y = e1z * e2x - e1x * e2z, z = e1x * e2y - e1y * e2x;
  const d = x * n[0] + y * n[1] + z * n[2];
  if (Math.hypot(x, y, z) < 1e-9 || Math.abs(d) < 1e-9) return;
  if (d > 0) surf.smoothTri(a, b, c, n, n, n); else surf.smoothTri(a, c, b, n, n, n);
}

/**
 * Normals the walking code can ignore: it treats every upward-facing site
 * triangle as ground, so bark and petals must not read as a floor.
 */
export function walkSafe(n: V3): V3 {
  if (n[1] <= 0.5) return n;
  const h = Math.hypot(n[0], n[2]);
  const k = h > 1e-4 ? 0.8660254 / h : 0;
  return h > 1e-4 ? [n[0] * k, 0.5, n[2] * k] : [0.8660254, 0.5, 0];
}

export interface TubeOptions { sides?: number; safe?: boolean; capEnd?: boolean }

/** Closed tapered tube along a polyline: trunks, branches, stems. */
export function addTube(surf: TriSink, path: readonly V3[], radii: readonly number[], options: TubeOptions = {}): void {
  const sides = options.sides ?? 6;
  if (path.length < 2) return;
  const rings: { p: V3[]; n: V3[] }[] = [];
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < path.length; i++) {
    const a = path[Math.max(0, i - 1)]!, b = path[Math.min(path.length - 1, i + 1)]!;
    let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
    const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
    if (i === 0) {
      // Any vector not parallel to the tangent.
      const hx = Math.abs(ty) < 0.9 ? 0 : 1, hy = Math.abs(ty) < 0.9 ? 1 : 0;
      nx = ty * 0 - tz * hy; ny = tz * hx - tx * 0; nz = tx * hy - ty * hx;
    } else {
      // Parallel transport: remove the tangent component of the previous frame.
      const dot = nx * tx + ny * ty + nz * tz;
      nx -= tx * dot; ny -= ty * dot; nz -= tz * dot;
    }
    const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    const bx = ty * nz - tz * ny, by = tz * nx - tx * nz, bz = tx * ny - ty * nx;
    const r = radii[Math.min(i, radii.length - 1)]!;
    const p: V3[] = []; const n: V3[] = [];
    for (let k = 0; k < sides; k++) {
      const t = (k / sides) * Math.PI * 2;
      const c = Math.cos(t), s = Math.sin(t);
      const ox = nx * c + bx * s, oy = ny * c + by * s, oz = nz * c + bz * s;
      p.push([path[i]![0] + ox * r, path[i]![1] + oy * r, path[i]![2] + oz * r]);
      const out: V3 = [ox, oy, oz];
      n.push(options.safe ? walkSafe(out) : out);
    }
    rings.push({ p, n });
  }
  for (let i = 0; i + 1 < rings.length; i++) {
    const A = rings[i]!, B = rings[i + 1]!;
    for (let k = 0; k < sides; k++) {
      const k2 = (k + 1) % sides;
      smoothQuad(surf, A.p[k]!, A.p[k2]!, B.p[k2]!, B.p[k]!, A.n[k]!, A.n[k2]!, B.n[k2]!, B.n[k]!);
    }
  }
  for (const end of [0, path.length - 1]) {
    if (end > 0 && options.capEnd === false) continue;
    const a = path[end === 0 ? 0 : end - 1]!, b = path[end === 0 ? 1 : end]!;
    const sign = end === 0 ? -1 : 1;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const normal: V3 = [(b[0] - a[0]) * sign / length, (b[1] - a[1]) * sign / length, (b[2] - a[2]) * sign / length];
    const n = options.safe ? walkSafe(normal) : normal;
    for (let k = 0; k < sides; k++) smoothTriFacing(surf, path[end]!, rings[end]!.p[k]!, rings[end]!.p[(k + 1) % sides]!, n);
  }
}

/** A quad of smooth normals, wound to face the way its first normal points. */
export function smoothQuad(surf: TriSink, a: V3, b: V3, c: V3, d: V3, na: V3, nb: V3, nc: V3, nd: V3): void {
  const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
  const e2x = d[0] - a[0], e2y = d[1] - a[1], e2z = d[2] - a[2];
  const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
  if (cx * na[0] + cy * na[1] + cz * na[2] >= 0) { surf.smoothTri(a, b, c, na, nb, nc); surf.smoothTri(a, c, d, na, nc, nd); }
  else { surf.smoothTri(a, c, b, na, nc, nb); surf.smoothTri(a, d, c, na, nd, nc); }
}
