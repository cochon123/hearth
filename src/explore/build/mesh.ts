import * as THREE from "three";
import type { Point2 } from "@/core/geometry/points";
import { signedPolygonArea } from "@/core/geometry/polygons";
import { segmentNormal } from "@/core/geometry/segments";
import type { FinishSurface } from "@/systems/finishes/types";
import type { ExploreMaterialKey, ExplorePiece, ExplorePieceLayer } from "../contracts";
import { materialKeyString } from "../contracts";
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
  motion?: ExplorePiece["motion"];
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

  surf(spec: PieceSpec): Surf {
    const key = [
      spec.elementId,
      spec.motion?.id ?? "",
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

  toPieces(): ExplorePiece[] {
    const out: ExplorePiece[] = [];
    for (const { spec, surf } of this.groups.values()) {
      const geometry = surf.geometry(spec.rotationRad);
      if (!geometry) continue;
      const piece: ExplorePiece = {
        elementId: spec.elementId,
        motion: spec.motion,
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
    return out;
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

function vec2Area(pts: readonly THREE.Vector2[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

/**
 * Horizontal polygon in plan millimetres, optional holes. `normalY` +1 faces
 * the sky (floors), -1 faces the floor (ceilings).
 */
export function addHorizontal(surf: Surf, outer: readonly Point2[], holes: readonly (readonly Point2[])[], y: number, normalY: 1 | -1): void {
  if (outer.length < 3) return;
  const toVec = (ring: readonly Point2[]) => ring.map((p) => new THREE.Vector2(p.x * MM, p.y * MM));
  const contour = toVec(outer);
  const holeVecs = holes.filter((h) => h.length >= 3).map(toVec);
  if (vec2Area(contour) < 0) contour.reverse();
  for (const hole of holeVecs) {
    if (vec2Area(hole) > 0) hole.reverse();
  }
  const faces = THREE.ShapeUtils.triangulateShape(contour, holeVecs);
  const verts = contour.concat(...holeVecs);
  for (const face of faces) {
    const ia = face[0]!;
    const ib = face[1]!;
    const ic = face[2]!;
    const a = verts[ia];
    const b = verts[ib];
    const c = verts[ic];
    if (!a || !b || !c) continue;
    const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    // World +Y is the opposite of a CCW winding in the x/plan-y plane.
    const ny = -cross;
    const pa: V3 = [a.x, y, a.y];
    const pb: V3 = [b.x, y, b.y];
    const pc: V3 = [c.x, y, c.y];
    if (ny * normalY >= 0) surf.tri(pa, pb, pc);
    else surf.tri(pa, pc, pb);
  }
}

/** Vertical sides of a plan ring between two heights. Outward follows the ring's winding. */
export function addRingSides(surf: Surf, ring: readonly Point2[], y0: number, y1: number): void {
  if (ring.length < 2 || y1 - y0 < 1e-6) return;
  const area = signedPolygonArea(ring);
  const outwardLeft = area < 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    if (Math.hypot(b.x - a.x, b.y - a.y) < 0.5) continue;
    const n = segmentNormal(a, b);
    const out: V3 = outwardLeft ? [n.x, 0, n.y] : [-n.x, 0, -n.y];
    surf.oriented(planAt(a, y0), planAt(b, y0), planAt(b, y1), planAt(a, y1), out);
  }
}

/** Solid plate: top, bottom and sides, with holes cut through. */
export function addPlate(
  surf: Surf,
  outer: readonly Point2[],
  holes: readonly (readonly Point2[])[],
  y0: number,
  y1: number,
): void {
  addHorizontal(surf, outer, holes, y1, 1);
  addHorizontal(surf, outer, holes, y0, -1);
  addRingSides(surf, outer, y0, y1);
  for (const hole of holes) {
    // Hole rings wind opposite the outer so their sides face into the void.
    const reversed = signedPolygonArea(hole) * signedPolygonArea(outer) > 0 ? [...hole].reverse() : hole;
    addRingSides(surf, reversed, y0, y1);
  }
}

/**
 * A band along a plan segment. Back and front are offsets along `normal`
 * (millimetres). The top and bottom can use a different front offset so a
 * skirting board can carry a bevel.
 */
export function addLoft(
  surf: Surf,
  a: Point2,
  b: Point2,
  normal: Point2,
  y0: number,
  y1: number,
  backMm: number,
  front0Mm: number,
  front1Mm: number,
): void {
  if (y1 - y0 < 1e-5) return;
  if (Math.hypot(b.x - a.x, b.y - a.y) < 0.5) return;
  const at = (p: Point2, off: number, y: number): V3 => planAt({ x: p.x + normal.x * off, y: p.y + normal.y * off }, y);
  const a0 = at(a, backMm, y0);
  const b0 = at(b, backMm, y0);
  const a1 = at(a, backMm, y1);
  const b1 = at(b, backMm, y1);
  const af0 = at(a, front0Mm, y0);
  const bf0 = at(b, front0Mm, y0);
  const af1 = at(a, front1Mm, y1);
  const bf1 = at(b, front1Mm, y1);
  const out: V3 = [normal.x, 0, normal.y];
  const back: V3 = [-normal.x, 0, -normal.y];
  const along: V3 = vnorm(vsub(planAt(b, 0), planAt(a, 0)));
  surf.oriented(af0, bf0, bf1, af1, out);
  surf.oriented(a0, a1, b1, b0, back);
  surf.oriented(a1, af1, bf1, b1, [0, 1, 0]);
  surf.oriented(a0, b0, bf0, af0, [0, -1, 0]);
  surf.oriented(a0, af0, af1, a1, vscale(along, -1));
  surf.oriented(b0, b1, bf1, bf0, along);
}
