import * as THREE from "three";
import type { Point2 } from "./contracts";
import type { FinishSurface } from "./contracts";
import type { ExploreMaterialKey, ExplorePiece, ExplorePieceLayer } from "./contracts";
import { materialKeyString } from "./contracts";
import { applyWorldUVs, keepMergeAttributes } from "./uv";

/** World-space point, metres. */
export type V3 = [number, number, number];

const MM = 0.001;

export function vadd(a: V3, b: V3): V3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function vscale(a: V3, s: number): V3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function vsub(a: V3, b: V3): V3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function vdot(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function vcross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function vlen(a: V3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function vnorm(a: V3): V3 {
  const l = vlen(a);
  if (l < 1e-12) return [0, 1, 0];
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** Plan millimetres + a world height → world metres. */
export function planAt(p: Point2, y: number): V3 {
  return [p.x * MM, y, p.y * MM];
}

/**
 * Triangle soup in world metres. Normals are flat per triangle so finishes
 * read as real planes (a shared vertex normal would blur corners).
 */
export class Surf {
  private pos: number[] = [];
  private nrm: number[] = [];

  get triangles(): number {
    return this.pos.length / 9;
  }

  tri(a: V3, b: V3, c: V3): void {
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const acx = c[0] - a[0];
    const acy = c[1] - a[1];
    const acz = c[2] - a[2];
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-12) return;
    nx /= len;
    ny /= len;
    nz /= len;
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.nrm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  }

  /** Curved surfaces keep their analytic normals when joining a flat assembly. */
  smoothTri(a: V3, b: V3, c: V3, na: V3, nb: V3, nc: V3): void {
    this.pos.push(...a, ...b, ...c);
    this.nrm.push(...na, ...nb, ...nc);
  }

  /** CCW quad, split into two triangles. */
  quad(a: V3, b: V3, c: V3, d: V3): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /** Quad that faces `out`, whichever way the corners were listed. */
  oriented(a: V3, b: V3, c: V3, d: V3, out: V3): void {
    const n = vcross(vsub(b, a), vsub(d, a));
    if (vdot(n, out) < 0) this.quad(a, d, c, b);
    else this.quad(a, b, c, d);
  }

  append(other: Surf): void {
    for (let i = 0; i < other.pos.length; i += 1) this.pos.push(other.pos[i]!);
    for (let i = 0; i < other.nrm.length; i += 1) this.nrm.push(other.nrm[i]!);
  }

  /**
   * Bake metres-scale UVs. `rotationRad` turns horizontal faces (plank
   * direction). Empty surfaces return null.
   */
  geometry(rotationRad?: number): THREE.BufferGeometry | null {
    if (this.pos.length < 9) return null;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    geom.setAttribute("normal", new THREE.Float32BufferAttribute(this.nrm, 3));
    const uv = applyWorldUVs(geom, rotationRad ? { rotationRad } : {});
    return keepMergeAttributes(uv);
  }
}

export interface PieceSpec {
  elementId: string;
  surface?: FinishSurface;
  levelId: string | null;
  layer: ExplorePieceLayer;
  material: ExploreMaterialKey;
  castShadow: boolean;
  receiveShadow: boolean;
  /** Horizontal UV rotation, radians. Floors use the finish lay direction. */
  rotationRad?: number;
}

/**
 * Groups triangles that share an element, surface and material into one
 * piece so the renderer can merge without mixing finishes.
 */
export class Pieces {
  private groups = new Map<string, { spec: PieceSpec; surf: Surf }>();

  private ready: ExplorePiece[] = [];

  surf(spec: PieceSpec): Surf {
    const key = [
      spec.elementId,
      spec.surface ?? "",
      spec.levelId ?? "",
      spec.layer,
      materialKeyString(spec.material),
      spec.castShadow ? "1" : "0",
      spec.rotationRad?.toFixed(5) ?? "",
    ].join("|");
    let group = this.groups.get(key);
    if (!group) {
      group = { spec, surf: new Surf() };
      this.groups.set(key, group);
    }
    return group.surf;
  }

  /**
   * A piece whose texture coordinates are already the ones it should keep.
   * World-scaled UVs would tile a painting across the wall.
   */
  addGeometry(spec: PieceSpec, geometry: THREE.BufferGeometry): void {
    const piece: ExplorePiece = {
      elementId: spec.elementId,
      levelId: spec.levelId,
      layer: spec.layer,
      geometry: keepMergeAttributes(geometry),
      material: spec.material,
      castShadow: spec.castShadow,
      receiveShadow: spec.receiveShadow,
    };
    if (spec.surface) piece.surface = spec.surface;
    this.ready.push(piece);
  }

  toPieces(): ExplorePiece[] {
    const out: ExplorePiece[] = [];
    for (const { spec, surf } of this.groups.values()) {
      const geometry = surf.geometry(spec.rotationRad);
      if (!geometry) continue;
      const piece: ExplorePiece = {
        elementId: spec.elementId,
        levelId: spec.levelId,
        layer: spec.layer,
        geometry,
        material: spec.material,
        castShadow: spec.castShadow,
        receiveShadow: spec.receiveShadow,
      };
      if (spec.surface) piece.surface = spec.surface;
      out.push(piece);
    }
    return out.concat(this.ready);
  }
}

/**
 * Box centred at `center` with the given unit axes and full sizes.
 * Axes should be right-handed; faces are oriented explicitly so a mirrored
 * frame still faces outward.
 */
export function addBox(surf: Surf, center: V3, size: V3, ax: V3, ay: V3, az: V3): void {
  const hx = size[0] / 2;
  const hy = size[1] / 2;
  const hz = size[2] / 2;
  if (hx < 1e-6 || hy < 1e-6 || hz < 1e-6) return;
  const p = (sx: number, sy: number, sz: number): V3 =>
    vadd(center, vadd(vscale(ax, sx * hx), vadd(vscale(ay, sy * hy), vscale(az, sz * hz))));
  const face = (sx: number, sy: number, sz: number, out: V3) => {
    // Four corners around the face, any order; `oriented` fixes winding.
    if (sx !== 0) {
      surf.oriented(p(sx, -1, -1), p(sx, 1, -1), p(sx, 1, 1), p(sx, -1, 1), out);
    } else if (sy !== 0) {
      surf.oriented(p(-1, sy, -1), p(1, sy, -1), p(1, sy, 1), p(-1, sy, 1), out);
    } else {
      surf.oriented(p(-1, -1, sz), p(1, -1, sz), p(1, 1, sz), p(-1, 1, sz), out);
    }
  };
  face(1, 0, 0, ax);
  face(-1, 0, 0, vscale(ax, -1));
  face(0, 1, 0, ay);
  face(0, -1, 0, vscale(ay, -1));
  face(0, 0, 1, az);
  face(0, 0, -1, vscale(az, -1));
}

/** Cylinder or cone from `a` to `b`. Low segment counts keep props light. */
export function addCylinder(surf: Surf, a: V3, b: V3, radiusA: number, radiusB = radiusA, segments = 6, caps = true): void {
  const axis = vsub(b, a);
  const len = vlen(axis);
  if (len < 1e-6 || radiusA <= 0 || radiusB <= 0) return;
  const dir = vscale(axis, 1 / len);
  const helper: V3 = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const side = vnorm(vcross(dir, helper));
  const side2 = vnorm(vcross(dir, side));
  const ring = (origin: V3, radius: number, t: number): V3 =>
    vadd(origin, vadd(vscale(side, Math.cos(t) * radius), vscale(side2, Math.sin(t) * radius)));
  const step = (Math.PI * 2) / segments;
  for (let i = 0; i < segments; i += 1) {
    const t0 = i * step;
    const t1 = (i + 1) * step;
    const p0 = ring(a, radiusA, t0);
    const p1 = ring(a, radiusA, t1);
    const q0 = ring(b, radiusB, t0);
    const q1 = ring(b, radiusB, t1);
    const mid = vscale(vadd(vadd(p0, p1), vadd(q0, q1)), 0.25);
    const outward = vsub(mid, vscale(vadd(a, b), 0.5));
    const slope = (radiusA - radiusB) / len;
    const normal = (t: number): V3 => vnorm(vadd(vadd(vscale(side, Math.cos(t)), vscale(side2, Math.sin(t))), vscale(dir, slope)));
    const n0 = normal(t0), n1 = normal(t1);
    if (vdot(vcross(vsub(p1, p0), vsub(q0, p0)), outward) >= 0) {
      surf.smoothTri(p0, p1, q1, n0, n1, n1);
      surf.smoothTri(p0, q1, q0, n0, n1, n0);
    } else {
      surf.smoothTri(p0, q0, q1, n0, n0, n1);
      surf.smoothTri(p0, q1, p1, n0, n1, n1);
    }
    if (caps) {
      surf.tri(a, p1, p0);
      surf.tri(b, q0, q1);
    }
  }
}
