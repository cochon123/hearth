/**
 * The compiler's own small kernel, on integer plan points (tenths of a millimetre, within the model's +-200 m).
 *
 * Which side of a line, whether a point is inside, and what a union leaves are decided on integers and are exact: a cross product of two
 * differences is below 2^53 in that range. A new point (where two lines meet, where a cut crosses an edge) is worked out in doubles and rounded
 * ONCE, half away from zero, and is then named once and shared by every product that needs it, so that two products that meet along a line meet
 * in the same points, not in points a unit apart.
 */
import type { Pt, Ring } from "./types";

export const rnd = (n: number): number => (n < 0 ? -Math.round(-n) : Math.round(n));
export const pt = (x: number, y: number): Pt => ({ x: rnd(x), y: rnd(y) });
export const same = (a: Pt, b: Pt): boolean => a.x === b.x && a.y === b.y;
export const key = (p: Pt): string => `${p.x},${p.y}`;

/** Cross product of (a - o) and (b - o). Exact. */
export const cross = (o: Pt, a: Pt, b: Pt): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Twice the signed area: positive when counter-clockwise. Exact. */
export function area2(ring: readonly Pt[]): number {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s;
}

/** Counter-clockwise order of directions about a point, from the +x axis. Exact. */
export function ccw(u: Pt, v: Pt): number {
  const half = (w: Pt) => (w.y > 0 || (w.y === 0 && w.x > 0) ? 0 : 1);
  const hu = half(u);
  const hv = half(v);
  if (hu !== hv) return hu - hv;
  const c = u.x * v.y - u.y * v.x;
  return c > 0 ? -1 : c < 0 ? 1 : 0;
}

export type Where = "inside" | "boundary" | "outside";

function onSegment(p: Pt, a: Pt, b: Pt): boolean {
  if (cross(a, b, p) !== 0) return false;
  return Math.min(a.x, b.x) <= p.x && p.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= p.y && p.y <= Math.max(a.y, b.y);
}

/** Point in a ring, exact. */
export function locate(p: Pt, ring: readonly Pt[]): Where {
  let winding = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    if (onSegment(p, a, b)) return "boundary";
    if (a.y <= p.y) {
      if (b.y > p.y && cross(a, b, p) > 0) winding++;
    } else if (b.y <= p.y && cross(a, b, p) < 0) winding--;
  }
  return winding !== 0 ? "inside" : "outside";
}

/** Inside the outer ring and outside every hole (a point on any ring is "boundary"). */
export function locateIn(p: Pt, outer: readonly Pt[], holes: readonly (readonly Pt[])[]): Where {
  const w = locate(p, outer);
  if (w !== "inside") return w;
  for (const h of holes) {
    const lh = locate(p, h);
    if (lh === "boundary") return "boundary";
    if (lh === "inside") return "outside";
  }
  return "inside";
}

/** The corners of a ring with repeated points, and points a straight run passes through, taken out. */
export function clean(ring: readonly Pt[]): Ring {
  let pts = ring.filter((p, i) => !same(p, ring[(i + ring.length - 1) % ring.length]!));
  for (let changed = true; changed && pts.length >= 3; ) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[(i + pts.length - 1) % pts.length]!;
      const here = pts[i]!;
      const next = pts[(i + 1) % pts.length]!;
      if (same(prev, next) || cross(prev, here, next) === 0) {
        pts = [...pts.slice(0, i), ...pts.slice(i + 1)];
        changed = true;
        break;
      }
    }
  }
  return pts;
}

/** A ring from the point that is least (by x, then y): the same ring always starts at the same corner, whichever corner it was found from. */
export function startAtLeast(ring: readonly Pt[]): Ring {
  let best = 0;
  for (let i = 1; i < ring.length; i++) {
    const p = ring[i]!;
    const q = ring[best]!;
    if (p.x < q.x || (p.x === q.x && p.y < q.y)) best = i;
  }
  return [...ring.slice(best), ...ring.slice(0, best)];
}

/** The intersection of the infinite lines a-b and c-d, in doubles; null when they are parallel. */
export function lineHit(a: Pt, b: Pt, c: Pt, d: Pt): { x: number; y: number } | null {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const den = rx * sy - ry * sx;
  if (den === 0) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
  return { x: a.x + t * rx, y: a.y + t * ry };
}

/** Do two rings (convex or not) cross each other's edges anywhere (a proper crossing)? Used only to refuse a join that folded a wall over itself. */
export function selfCrosses(ring: readonly Pt[]): boolean {
  const n = ring.length;
  const proper = (a: Pt, b: Pt, c: Pt, d: Pt): boolean => {
    const s = (v: number) => (v > 0 ? 1 : v < 0 ? -1 : 0);
    return s(cross(a, b, c)) * s(cross(a, b, d)) < 0 && s(cross(c, d, a)) * s(cross(c, d, b)) < 0;
  };
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (proper(ring[i]!, ring[(i + 1) % n]!, ring[j]!, ring[(j + 1) % n]!)) return true;
    }
  }
  return false;
}

export interface Region {
  outer: Ring;
  holes: Ring[];
}

interface Edge {
  a: Pt;
  b: Pt;
}

/**
 * The boundary of the union of regions that do not overlap each other: pieces of a wall, the caps between them, the rooms they enclose. Pieces
 * that meet along a line meet in the same points (see the header), so a union is cancellation: split every edge at any corner that lies on it, take
 * out each edge that is walked in both directions, chain what is left. No pair of edges is ever intersected, and nothing is rounded here.
 *
 * Every ring is taken as given, with its region on the left: a piece is counter-clockwise, a hole in a piece clockwise. The result: each outer ring counter-clockwise with the holes in it clockwise,
 * outers sorted by their least corner. Two pieces that merely touch at a point stay two outlines (at a pinch the walk keeps them apart).
 */
export function unionRings(pieces: readonly (readonly Pt[])[]): Region[] {
  const edges: Edge[] = [];
  const corners = new Map<string, Pt>();
  for (const ring of pieces) {
    if (ring.length < 3 || area2(ring) === 0) continue;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      if (same(a, b)) continue;
      edges.push({ a, b });
      corners.set(key(a), a);
    }
  }
  // Split each edge at the corners that lie strictly inside it. A grid of the corners keeps this to the neighbours of the edge.
  const CELL = 20000;
  const grid = new Map<string, Pt[]>();
  for (const c of corners.values()) {
    const k = `${Math.floor(c.x / CELL)}:${Math.floor(c.y / CELL)}`;
    const list = grid.get(k);
    if (list) list.push(c);
    else grid.set(k, [c]);
  }
  const split: Edge[] = [];
  for (const e of edges) {
    const x0 = Math.floor(Math.min(e.a.x, e.b.x) / CELL);
    const x1 = Math.floor(Math.max(e.a.x, e.b.x) / CELL);
    const y0 = Math.floor(Math.min(e.a.y, e.b.y) / CELL);
    const y1 = Math.floor(Math.max(e.a.y, e.b.y) / CELL);
    const on: Pt[] = [];
    for (let gx = x0; gx <= x1; gx++) {
      for (let gy = y0; gy <= y1; gy++) {
        for (const c of grid.get(`${gx}:${gy}`) ?? []) if (!same(c, e.a) && !same(c, e.b) && onSegment(c, e.a, e.b)) on.push(c);
      }
    }
    if (on.length === 0) {
      split.push(e);
      continue;
    }
    const along = (p: Pt) => (p.x - e.a.x) * (e.b.x - e.a.x) + (p.y - e.a.y) * (e.b.y - e.a.y);
    on.sort((p, q) => along(p) - along(q));
    let from = e.a;
    for (const p of [...on, e.b]) {
      split.push({ a: from, b: p });
      from = p;
    }
  }
  // An edge walked in both directions is inside the union: pair them off, keep what is left.
  const id = (a: Pt, b: Pt) => `${a.x},${a.y}>${b.x},${b.y}`;
  const count = new Map<string, number>();
  for (const e of split) count.set(id(e.a, e.b), (count.get(id(e.a, e.b)) ?? 0) + 1);
  const live: Edge[] = [];
  const done = new Set<string>();
  for (const e of split) {
    const k = id(e.a, e.b);
    if (done.has(k)) continue;
    done.add(k);
    const r = id(e.b, e.a);
    done.add(r);
    const net = (count.get(k) ?? 0) - (count.get(r) ?? 0);
    for (let i = 0; i < Math.abs(net); i++) live.push(net > 0 ? e : { a: e.b, b: e.a });
  }
  const out = new Map<string, Edge[]>();
  for (const e of live) {
    const list = out.get(key(e.a));
    if (list) list.push(e);
    else out.set(key(e.a), [e]);
  }
  const used = new Set<Edge>();
  const rings: Ring[] = [];
  const ordered = [...live].sort((p, q) => p.a.x - q.a.x || p.a.y - q.a.y || p.b.x - q.b.x || p.b.y - q.b.y);
  for (const start of ordered) {
    if (used.has(start)) continue;
    const ring: Pt[] = [];
    let e: Edge | undefined = start;
    while (e && !used.has(e)) {
      used.add(e);
      ring.push(e.a);
      // Next: of the edges leaving here, the first one clockwise from the way back, so that a pinch is walked as two rings.
      const here = e.b;
      const back = { x: e.a.x - here.x, y: e.a.y - here.y };
      let pick: Edge | undefined;
      for (const cand of out.get(key(here)) ?? []) {
        if (used.has(cand)) continue;
        if (!pick || laterCcw(back, { x: cand.b.x - here.x, y: cand.b.y - here.y }, { x: pick.b.x - here.x, y: pick.b.y - here.y })) pick = cand;
      }
      e = pick;
    }
    const cleaned = clean(ring);
    if (cleaned.length >= 3 && area2(cleaned) !== 0) rings.push(cleaned);
  }
  return groupRings(rings);
}

/** Rings (counter-clockwise outside, clockwise for a hole) as regions: each hole goes to the smallest outer ring that holds it; outers sorted by their least corner. */
export function groupRings(rings: readonly Ring[]): Region[] {
  const outers = rings.filter((r) => area2(r) > 0);
  const holes = rings.filter((r) => area2(r) < 0);
  const regions = outers.map((o) => ({ outer: startAtLeast(o), holes: [] as Ring[] }));
  for (const h of holes) {
    let best: Region | undefined;
    for (const r of regions) {
      if (locate(h[0]!, r.outer) !== "outside" && (!best || area2(r.outer) < area2(best.outer))) {
        // a hole's first corner can lie on its outer ring where they touch: look at its next corner too
        if (locate(h[0]!, r.outer) === "inside" || locate(h[1]!, r.outer) === "inside" || locate(h[2 % h.length]!, r.outer) === "inside") best = r;
      }
    }
    best?.holes.push(startAtLeast(h));
  }
  for (const r of regions) r.holes.sort((p, q) => p[0]!.x - q[0]!.x || p[0]!.y - q[0]!.y);
  return regions.sort((p, q) => p.outer[0]!.x - q.outer[0]!.x || p.outer[0]!.y - q.outer[0]!.y);
}

/** Does `u` come after `v` going counter-clockwise from `back` (round to just under a full turn)? Exact. */
export function laterCcw(back: Pt, u: Pt, v: Pt): boolean {
  const half = (w: Pt): number => {
    const c = back.x * w.y - back.y * w.x;
    const d = back.x * w.x + back.y * w.y;
    return c > 0 ? 0 : c < 0 ? 1 : d > 0 ? 2 : 0.5;
  };
  const hu = half(u);
  const hv = half(v);
  if (hu !== hv) return hu > hv;
  return u.x * v.y - u.y * v.x < 0;
}
