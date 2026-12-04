/**
 * Wall tops that follow the roof. A wall stops at the storey's top plate, except where a gable end stands over it: the roof has no plane springing from that edge of its outline
 * (the short ends of a gable, the sides of a shed: `RoofSolid.gables`), and the wall under it rises to the roof's surface (the triangle of a gable end). A wall under a hip
 * roof, or under the eaves of a gable, stops at the plate; a wall with a height of its own keeps it; a half wall, a counter and a guard are not walls under a roof.
 *
 * The roof is made first, then the walls under it: the order of dependency in D3 is roofs, then wall tops, then the rest.
 */
import type { Doc, Wall } from "@hearth/model";
import type { Pt, RoofSolid, TopPoint } from "./types";

/** The top of a wall that rises to a roof: along its centreline, and along each of its two faces. */
export interface WallTop {
  /** The roof it rises to. */
  roof: string;
  top: TopPoint[];
  left: TopPoint[];
  right: TopPoint[];
}

/**
 * The height of a profile (piecewise straight, from the start) at `s`. Past either end it goes on along its last stretch (a cap at a corner has vertices a little beyond the end of
 * the wall it belongs to, and the roof goes on there as it was), unless `held`.
 */
export function profileAt(top: readonly TopPoint[], s: number, held = false): number {
  if (top.length >= 2 && !held) {
    const first = top[0]!;
    const second = top[1]!;
    const last = top[top.length - 1]!;
    const before = top[top.length - 2]!;
    if (s < first.s && second.s > first.s) return first.z + ((second.z - first.z) * (s - first.s)) / (second.s - first.s);
    if (s > last.s && last.s > before.s) return last.z + ((last.z - before.z) * (s - last.s)) / (last.s - before.s);
  }
  if (s <= top[0]!.s) return top[0]!.z;
  for (let i = 0; i + 1 < top.length; i++) {
    const a = top[i]!;
    const b = top[i + 1]!;
    if (s <= b.s) return b.s === a.s ? b.z : a.z + ((b.z - a.z) * (s - a.s)) / (b.s - a.s);
  }
  return top[top.length - 1]!.z;
}

interface Plane {
  ring: { x: number; y: number; z: number }[];
  gx: number;
  gy: number;
  a: { x: number; y: number; z: number };
}

function planeOf(ring: { x: number; y: number; z: number }[]): Plane | null {
  for (let i = 0; i < ring.length; i++)
    for (let j = i + 1; j < ring.length; j++)
      for (let k = j + 1; k < ring.length; k++) {
        const [a, b, c] = [ring[i]!, ring[j]!, ring[k]!];
        const det = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
        if (Math.abs(det) < 1e3) continue;
        return { ring, a, gx: ((b.z - a.z) * (c.y - a.y) - (b.y - a.y) * (c.z - a.z)) / det, gy: ((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)) / det };
      }
  return null;
}

const heightOn = (p: Plane, x: number, y: number): number => p.a.z + p.gx * (x - p.a.x) + p.gy * (y - p.a.y);

function inside(ring: { x: number; y: number }[], x: number, y: number): boolean {
  let inn = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if (ring[i]!.y > y !== ring[j]!.y > y && x < ((ring[j]!.x - ring[i]!.x) * (y - ring[i]!.y)) / (ring[j]!.y - ring[i]!.y) + ring[i]!.x) inn = !inn;
  return inn;
}

/** The height of the roof's surface along a straight line in plan, from `a` to `b`: the points where it changes slope, from the start. Null where the line is not under the roof. */
/** The height of the roof's surface over a point of the plan, or null where there is no roof. */
export function roofHeightAt(roof: RoofSolid, p: Pt): number | null {
  const at = roofProfile(roof, p, { x: p.x + 1, y: p.y });
  return at ? at[0]!.z : null;
}

export function roofProfile(roof: RoofSolid, a: Pt, b: Pt): TopPoint[] | null {
  const planes = roof.planes.filter((p) => p.kind === "slope").map((p) => planeOf(p.ring)).filter((p): p is Plane => p !== null);
  if (planes.length === 0) return null;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const ts = new Set<number>([0, 1]);
  for (const p of planes) {
    for (let i = 0; i < p.ring.length; i++) {
      const c = p.ring[i]!;
      const d = p.ring[(i + 1) % p.ring.length]!;
      const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
      if (den === 0) continue;
      const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den;
      const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den;
      if (t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) ts.add(t);
    }
  }
  const sorted = [...ts].sort((p, q) => p - q);
  const out: TopPoint[] = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    const t0 = sorted[i]!;
    const t1 = sorted[i + 1]!;
    if (t1 - t0 < 1e-9) continue;
    const tm = (t0 + t1) / 2;
    const mx = a.x + (b.x - a.x) * tm;
    const my = a.y + (b.y - a.y) * tm;
    const plane = planes.find((p) => inside(p.ring, mx, my));
    if (!plane) return null;
    const z0 = Math.round(heightOn(plane, a.x + (b.x - a.x) * t0, a.y + (b.y - a.y) * t0));
    const z1 = Math.round(heightOn(plane, a.x + (b.x - a.x) * t1, a.y + (b.y - a.y) * t1));
    if (out.length === 0) out.push({ s: Math.round(t0 * len), z: z0 });
    else if (out[out.length - 1]!.z !== z0) out.push({ s: Math.round(t0 * len), z: z0 });
    out.push({ s: Math.round(t1 * len), z: z1 });
  }
  // take out a point the line runs straight through
  const clean: TopPoint[] = [];
  for (const p of out) {
    const n = clean.length;
    if (n >= 2) {
      const q = clean[n - 1]!;
      const o = clean[n - 2]!;
      if ((q.s - o.s) * (p.z - o.z) === (q.z - o.z) * (p.s - o.s)) clean.pop();
    }
    clean.push(p);
  }
  return clean;
}

/**
 * The walls of a storey that rise to a roof, and the line of the top of each. `walls` are the storey's walls; `roofs` the roofs on it. A wall belongs under a gable end when
 * its centreline runs along an edge of the outline from which no plane springs, at the distance the outline hangs out over it (half its thickness and the overhang).
 */
export function wallTops(doc: Doc, walls: readonly Wall[], roofs: readonly RoofSolid[], plate: (w: Wall, roof: RoofSolid) => number): Map<string, WallTop> {
  const out = new Map<string, WallTop>();
  for (const roof of roofs) {
    if (roof.gables.length === 0) continue;
    for (const w of walls) {
      if (out.has(w.id) || w.height !== undefined || (w.role.kind !== "wall" && w.role.kind !== "outdoor-edge")) continue;
      const a = doc.nodes[w.a]!.at;
      const b = doc.nodes[w.b]!.at;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len === 0) continue;
      const half = (doc.wallTypes[w.type]?.thickness ?? 0) / 2;
      for (const g of roof.gables) {
        const gl = Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y);
        if (gl === 0) continue;
        // parallel, and at the distance the roof hangs out
        const sin = ((b.x - a.x) * (g.b.y - g.a.y) - (b.y - a.y) * (g.b.x - g.a.x)) / (len * gl);
        if (Math.abs(sin) > 0.01) continue;
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const dist = Math.abs(((g.b.x - g.a.x) * (mid.y - g.a.y) - (g.b.y - g.a.y) * (mid.x - g.a.x)) / gl);
        if (dist > half + roof.overhang + 300 || dist < Math.max(0, roof.overhang - 300)) continue;
        const along = ((mid.x - g.a.x) * (g.b.x - g.a.x) + (mid.y - g.a.y) * (g.b.y - g.a.y)) / gl;
        if (along < -half - 300 || along > gl + half + 300) continue;
        const profile = roofProfile(roof, a, b);
        const base = plate(w, roof);
        if (!profile || Math.max(...profile.map((p) => p.z)) <= base + 2) continue;
        const raise = (line: TopPoint[]) => line.map((p) => ({ s: p.s, z: Math.max(p.z, base) }));
        // along each face of the wall: the roof can be higher over one face than the other (a shed's side, whose plane slopes across the wall)
        const nx = (-(b.y - a.y) / len) * half;
        const ny = ((b.x - a.x) / len) * half;
        const off = (sign: 1 | -1) => roofProfile(roof, { x: a.x + sign * nx, y: a.y + sign * ny }, { x: b.x + sign * nx, y: b.y + sign * ny });
        out.set(w.id, { roof: roof.roof, top: raise(profile), left: raise(off(1) ?? profile), right: raise(off(-1) ?? profile) });
        break;
      }
    }
  }
  return out;
}
