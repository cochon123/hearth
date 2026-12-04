/**
 * Geometry by hand: flat-shaded triangles into plain arrays, from the building's own numbers.
 *
 * Plan points are tenths of a millimetre on the document's axes (x right, y down the page); the world is metres, y up, with plan x to world x and plan y to world z, so a plan seen
 * from above is the plan seen on the page (today's 3D has the same mapping). Every triangle is given a winding that makes its normal point the way the face looks: a face is made
 * with the direction it faces, and turned if its corners came out the other way, so no rule about the order of a ring is leaned on.
 */
import { ShapeUtils, Vector2 } from "three";

export const TENTH = 1e-4;

export interface P2 {
  x: number;
  y: number;
}
export interface P3 extends P2 {
  z: number;
}
type V = [number, number, number];

const world = (x: number, y: number, z: number): V => [x * TENTH, z * TENTH, y * TENTH];

export const area2 = (r: readonly P2[]): number => {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!;
    const b = r[(i + 1) % r.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s;
};

export class Geo {
  positions: number[] = [];
  normals: number[] = [];

  get triangles(): number {
    return this.positions.length / 9;
  }

  /** A triangle of world corners, wound so that its normal has a positive dot with `facing` (any if absent). */
  private tri(a: V, b: V, c: V, facing?: V): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-18) return;
    if (facing && nx * facing[0] + ny * facing[1] + nz * facing[2] < 0) {
      [b, c] = [c, b];
      nx = -nx; ny = -ny; nz = -nz;
    }
    for (const p of [a, b, c]) {
      this.positions.push(p[0], p[1], p[2]);
      this.normals.push(nx / len, ny / len, nz / len);
    }
  }

  /** A face of plan points at their own heights, triangulated (holes allowed) and facing up or down. */
  face(outer: readonly P3[], holes: readonly (readonly P3[])[], facing: "up" | "down"): void {
    const rings = [outer, ...holes];
    const contour = outer.map((p) => new Vector2(p.x, p.y));
    const hs = holes.map((h) => h.map((p) => new Vector2(p.x, p.y)));
    const flat = rings.flat();
    const idx = ShapeUtils.triangulateShape(contour, hs);
    const dir: V = [0, facing === "up" ? 1 : -1, 0];
    for (const [i, j, k] of idx as number[][]) this.tri(world(flat[i!]!.x, flat[i!]!.y, flat[i!]!.z), world(flat[j!]!.x, flat[j!]!.y, flat[j!]!.z), world(flat[k!]!.x, flat[k!]!.y, flat[k!]!.z), dir);
  }

  /** The wall of a ring between a bottom and a top at each corner, facing out of the solid: to the right of a ring of positive area, whose solid is inside it, and to the right of a hole walked the other way, whose solid is outside it. */
  sides(ring: readonly P2[], bottom: (i: number) => number, top: (i: number) => number, solidInside = true): void {
    const n = ring.length;
    const turn = Math.sign(area2(ring)) || 1;
    for (let i = 0; i < n; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % n]!;
      const dx = b.x - a.x, dy = b.y - a.y;
      if (dx === 0 && dy === 0) continue;
      // the solid is inside the ring (a prism, an outer outline): out is to the right of a ring of positive area. A hole's ring has the solid outside, and its right is into the hole.
      const k = solidInside ? turn : 1;
      const out: V = [k * dy, 0, k * -dx];
      const j = (i + 1) % n;
      const b0 = bottom(i), b1 = bottom(j), t0 = top(i), t1 = top(j);
      this.tri(world(a.x, a.y, b0), world(b.x, b.y, b1), world(b.x, b.y, t1), out);
      this.tri(world(a.x, a.y, b0), world(b.x, b.y, t1), world(a.x, a.y, t0), out);
    }
  }

  /** A solid over a ring, between two heights; `top` gives a height at each corner where the top is not level. */
  prism(ring: readonly P2[], z0: number, z1: number, top?: readonly number[]): void {
    const at = (z: (i: number) => number) => ring.map((p, i) => ({ x: p.x, y: p.y, z: z(i) }));
    this.face(at(() => z0), [], "down");
    this.face(at((i) => top?.[i] ?? z1), [], "up");
    this.sides(ring, () => z0, (i) => top?.[i] ?? z1);
  }

  /** Extrude a vertical section (run, height) across a strip in plan. */
  section(outline: readonly P2[], from: number, to: number, at: (run: number, across: number) => P2): void {
    const point = (p: P2, across: number): V => {
      const q = at(p.x, across);
      return world(q.x, q.y, p.y);
    };
    const origin = at(0, from), far = at(0, to);
    const side: V = [far.x - origin.x, 0, far.y - origin.y];
    const contour = outline.map((p) => new Vector2(p.x, p.y));
    for (const [i, j, k] of ShapeUtils.triangulateShape(contour, [])) {
      this.tri(point(outline[i!]!, from), point(outline[j!]!, from), point(outline[k!]!, from), [-side[0], 0, -side[2]]);
      this.tri(point(outline[i!]!, to), point(outline[j!]!, to), point(outline[k!]!, to), side);
    }
    const turn = Math.sign(area2(outline));
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i]!, b = outline[(i + 1) % outline.length]!;
      const normal = at(turn * (b.y - a.y), from);
      const out: V = [normal.x - origin.x, turn * (a.x - b.x), normal.y - origin.y];
      this.tri(point(a, from), point(b, from), point(b, to), out);
      this.tri(point(a, from), point(b, to), point(a, to), out);
    }
  }

  /**
   * A slab over an outline with holes, between two heights: its top and bottom and the sides of its holes into `this`, and the edge of its outer outline (the part of it that shows on the
   * outside of a house) into `edge` if one is given, else into `this`.
   */
  slab(outer: readonly P2[], holes: readonly (readonly P2[])[], z0: number, z1: number, edge: Geo = this): void {
    const lift = (r: readonly P2[], z: number): P3[] => r.map((p) => ({ x: p.x, y: p.y, z }));
    this.face(lift(outer, z0), holes.map((h) => lift(h, z0)), "down");
    this.face(lift(outer, z1), holes.map((h) => lift(h, z1)), "up");
    edge.sides(outer, () => z0, () => z1);
    for (const h of holes) this.sides(h, () => z0, () => z1, false);
  }

  /** A roof plane: the surface through its corners at their heights, and a thickness under it, with the edge closed. */
  plane(ring: readonly P3[], holes: readonly (readonly P3[])[], thickness: number): void {
    this.face(ring, holes.map((h) => h), "up");
    this.face(ring.map((p) => ({ ...p, z: p.z - thickness })), holes.map((h) => h.map((p) => ({ ...p, z: p.z - thickness }))), "down");
    this.sides(ring, (i) => ring[i]!.z - thickness, (i) => ring[i]!.z);
    for (const h of holes) this.sides(h, (i) => h[i]!.z - thickness, (i) => h[i]!.z, false);
  }
}
