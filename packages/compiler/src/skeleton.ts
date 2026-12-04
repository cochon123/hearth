/**
 * The straight skeleton of a polygon with holes: how a roof of one pitch over any outline is made of planes, with its hips (where two planes meet over a corner that turns in)
 * and its valleys (where they meet over a corner that turns out).
 *
 * The outline is a wavefront. Every edge moves inwards at one speed (the same pitch for all), every corner moves along the bisector of its two edges so as to stay on both,
 * and the roof's height at a point is the time the wavefront takes to reach it. Two things can happen to the wavefront: an edge shrinks to nothing (its two corners meet: an
 * edge event), or a corner that turns out (a reflex corner) runs into an edge that is not its own (a split event: the wavefront breaks in two, or, for a hole, joins the
 * outer one). The track of every corner is an arc of the skeleton, and the arcs round an edge, with the edge, bound its plane.
 *
 * This is the simple version, written to be right and checked, not fast: every step looks for the next event among all corners and edges, n^3 over the whole outline. A roof
 * has tens of corners. It does not trust itself: the planes it returns are checked to be planes (each corner at the height its edge's plane gives) and to tile the outline
 * (their areas add up to the outline's), and when either fails the result is null and the caller says so. Corners that meet at one point at one time (every orthogonal house
 * has them) are one node.
 */
import type { Pt } from "./types";

export interface SkeletonNode {
  x: number;
  y: number;
  /** The time the wavefront reaches it: its height over the eaves, in units of the offset. */
  t: number;
}

export interface SkeletonFace {
  /** The edge this plane springs from: counted along the rings, the outer ring first. */
  edge: number;
  /** Node indices round the plane, from the edge's start, with the plane on the left of the edge. */
  ring: number[];
}

export interface Skeleton {
  nodes: SkeletonNode[];
  faces: SkeletonFace[];
}

interface Edge {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  dx: number;
  dy: number;
  /** Unit normal, to the left of the direction: into the polygon. */
  nx: number;
  ny: number;
  /** n . a: the line of the edge at time t is n . p = c + t. */
  c: number;
  /** The nodes at its two ends, at time zero. */
  from: number;
  to: number;
}

interface Corner {
  x: number;
  y: number;
  t: number;
  vx: number;
  vy: number;
  prev: Corner;
  next: Corner;
  /** The edge that ends here, and the one that starts here. */
  eIn: number;
  eOut: number;
  node: number;
  alive: boolean;
  reflex: boolean;
}

const EPS = 1e-6;

export function straightSkeleton(rings: readonly (readonly Pt[])[]): Skeleton | null {
  // The outline is the region on the left of every ring: the outer ring counter-clockwise, each hole clockwise. A ring turned the other way is not an outline this can roof
  // (its wavefront would run into the hole, or out of the house), and is refused whatever the checks at the end would say.
  for (let i = 0; i < rings.length; i++) {
    const a = area(rings[i]!.map((p) => ({ x: p.x, y: p.y })));
    if (i === 0 ? a <= 0 : a >= 0) return null;
  }
  const nodes: SkeletonNode[] = [];
  const edges: Edge[] = [];
  const nodeAt = (x: number, y: number, t: number): number => {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]!;
      if (Math.abs(n.x - x) < 1e-3 && Math.abs(n.y - y) < 1e-3 && Math.abs(n.t - t) < 1e-3) return i;
    }
    nodes.push({ x, y, t });
    return nodes.length - 1;
  };
  const corners: Corner[] = [];
  const arcs: { a: number; b: number; e1: number; e2: number }[] = [];

  /**
   * How a corner between two edges moves. Between two edges that face each other (the two long sides of a house whose ends have just met) there is no such motion: the
   * wavefront is a needle there, a segment of no width, and the corner stands still; what happens to it is decided by the events that come at the same time. Only when
   * the initial outline has such a corner is it refused.
   */
  const velocity = (e1: number, e2: number): { vx: number; vy: number } => {
    const p = edges[e1]!;
    const q = edges[e2]!;
    const denom = 1 + p.nx * q.nx + p.ny * q.ny;
    if (denom < 1e-9) return { vx: 0, vy: 0 };
    return { vx: (p.nx + q.nx) / denom, vy: (p.ny + q.ny) / denom };
  };

  // The initial wavefront: one cycle of corners per ring.
  for (const ring of rings) {
    const first = edges.length;
    const ids = ring.map((p) => nodeAt(p.x, p.y, 0));
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len === 0) return null;
      const dx = (b.x - a.x) / len;
      const dy = (b.y - a.y) / len;
      edges.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, dx, dy, nx: -dy, ny: dx, c: -dy * a.x + dx * a.y, from: ids[i]!, to: ids[(i + 1) % ring.length]! });
    }
    const made: Corner[] = [];
    for (let i = 0; i < ring.length; i++) {
      const eIn = first + ((i + ring.length - 1) % ring.length);
      const eOut = first + i;
      const v = velocity(eIn, eOut);
      if (v.vx === 0 && v.vy === 0) return null;
      const d1 = edges[eIn]!;
      const d2 = edges[eOut]!;
      made.push({ x: ring[i]!.x, y: ring[i]!.y, t: 0, vx: v.vx, vy: v.vy, prev: undefined as never, next: undefined as never, eIn, eOut, node: ids[i]!, alive: true, reflex: d1.dx * d2.dy - d1.dy * d2.dx < 0 });
    }
    made.forEach((c, i) => {
      c.prev = made[(i + made.length - 1) % made.length]!;
      c.next = made[(i + 1) % made.length]!;
    });
    corners.push(...made);
  }

  const at = (c: Corner, t: number) => ({ x: c.x + c.vx * (t - c.t), y: c.y + c.vy * (t - c.t) });
  const lavSize = (c: Corner): number => {
    let n = 1;
    for (let k = c.next; k !== c; k = k.next) n++;
    return n;
  };
  const kill = (c: Corner, node: number) => {
    c.alive = false;
    if (c.node !== node) arcs.push({ a: c.node, b: node, e1: c.eIn, e2: c.eOut });
  };
  const born = (x: number, y: number, t: number, eIn: number, eOut: number, node: number): Corner | null => {
    const v = velocity(eIn, eOut);
    const d1 = edges[eIn]!;
    const d2 = edges[eOut]!;
    const c: Corner = { x, y, t, vx: v.vx, vy: v.vy, prev: undefined as never, next: undefined as never, eIn, eOut, node, alive: true, reflex: d1.dx * d2.dy - d1.dy * d2.dx < -1e-12 };
    corners.push(c);
    return c;
  };
  /** A wavefront of two corners is a segment: its two corners are joined, and it is done. */
  const closeTwo = (a: Corner, t: number): void => {
    const b = a.next;
    const pa = at(a, t);
    const pb = at(b, t);
    const na = nodeAt(pa.x, pa.y, t);
    const nb = nodeAt(pb.x, pb.y, t);
    kill(a, na);
    kill(b, nb);
    if (na !== nb) arcs.push({ a: na, b: nb, e1: a.eIn, e2: a.eOut });
  };

  let now = 0;
  for (let guard = 0; guard < 4000; guard++) {
    const live = corners.filter((c) => c.alive);
    if (live.length === 0) break;
    // The next event: the earliest of the edge events and the split events; at the same time an edge event goes first.
    let best: { t: number; kind: "edge" | "split"; c: Corner; e?: number; start?: Corner } | null = null;
    const better = (t: number, kind: "edge" | "split") => !best || t < best.t - EPS || (Math.abs(t - best.t) <= EPS && kind === "edge" && best.kind === "split");
    for (const c of live) {
      // the edge from c to c.next
      const e = edges[c.eOut]!;
      const w = c.next;
      const a1 = e.dx * c.vx + e.dy * c.vy;
      const a0 = e.dx * (c.x - c.vx * c.t) + e.dy * (c.y - c.vy * c.t);
      const b1 = e.dx * w.vx + e.dy * w.vy;
      const b0 = e.dx * (w.x - w.vx * w.t) + e.dy * (w.y - w.vy * w.t);
      if (b1 - a1 < -EPS) {
        const t = (a0 - b0) / (b1 - a1);
        if (t >= now - EPS && better(t, "edge")) best = { t: Math.max(t, now), kind: "edge", c };
      }
      if (!c.reflex) continue;
      for (let k = 0; k < edges.length; k++) {
        if (k === c.eIn || k === c.eOut) continue;
        const f = edges[k]!;
        const slope = f.nx * c.vx + f.ny * c.vy - 1;
        if (slope > -EPS) continue;
        const d0 = f.nx * (c.x - c.vx * c.t) + f.ny * (c.y - c.vy * c.t) - f.c;
        const t = -d0 / slope;
        if (t < now - EPS) continue;
        if (!better(t, "split")) continue;
        // The edge must be in the wavefront and the hit inside what is left of it. An edge can be in several pieces, once the wavefront has been split on it.
        const p = at(c, t);
        const s = f.dx * p.x + f.dy * p.y;
        for (const start of live) {
          if (start.eOut !== k) continue;
          const ps = at(start, t);
          const pe = at(start.next, t);
          const s0 = f.dx * ps.x + f.dy * ps.y;
          const s1 = f.dx * pe.x + f.dy * pe.y;
          if (s < Math.min(s0, s1) - 1e-4 || s > Math.max(s0, s1) + 1e-4) continue;
          best = { t: Math.max(t, now), kind: "split", c, e: k, start };
          break;
        }
      }
    }
    if (!best) return null;
    now = best.t;
    if (best.kind === "edge") {
      const v = best.c;
      const w = v.next;
      const p = at(v, now);
      const q = at(w, now);
      const x = (p.x + q.x) / 2;
      const y = (p.y + q.y) / 2;
      const node = nodeAt(x, y, now);
      const before = v.prev;
      const after = w.next;
      kill(v, node);
      kill(w, node);
      if (before === w) return null;
      if (before === after) {
        // a wavefront of three corners collapsing: the third is at the same point
        const pb = at(before, now);
        const n3 = nodeAt(pb.x, pb.y, now);
        kill(before, n3);
        if (n3 !== node) arcs.push({ a: node, b: n3, e1: before.eIn, e2: before.eOut });
        continue;
      }
      const made = born(x, y, now, v.eIn, w.eOut, node);
      if (!made) return null;
      made.prev = before;
      made.next = after;
      before.next = made;
      after.prev = made;
      if (lavSize(made) === 2) closeTwo(made, now);
    } else {
      const v = best.c;
      const k = best.e!;
      const start = best.start!;
      const end = start.next;
      const p = at(v, now);
      const node = nodeAt(p.x, p.y, now);
      const before = v.prev;
      const after = v.next;
      kill(v, node);
      const left = born(p.x, p.y, now, v.eIn, k, node);
      const right = born(p.x, p.y, now, k, v.eOut, node);
      if (!left || !right) return null;
      left.prev = before;
      left.next = end;
      right.prev = start;
      right.next = after;
      before.next = left;
      end.prev = left;
      start.next = right;
      after.prev = right;
      for (const c of [left, right]) if (c.alive && lavSize(c) === 2) closeTwo(c, now);
    }
  }
  if (corners.some((c) => c.alive)) return null;

  // The planes: the arcs round each edge, with the edge, in a loop.
  const faces: SkeletonFace[] = [];
  for (let e = 0; e < edges.length; e++) {
    const mine = arcs.filter((a) => a.e1 === e || a.e2 === e);
    const used = new Set<number>();
    const ring = [edges[e]!.from, edges[e]!.to];
    let here = edges[e]!.to;
    for (let guard = 0; guard < mine.length + 2 && here !== edges[e]!.from; guard++) {
      const i = mine.findIndex((a, k) => !used.has(k) && (a.a === here || a.b === here));
      if (i < 0) return null;
      used.add(i);
      const a = mine[i]!;
      here = a.a === here ? a.b : a.a;
      ring.push(here);
    }
    if (here !== edges[e]!.from) return null;
    ring.pop();
    faces.push({ edge: e, ring: dedupe(ring) });
  }

  // Checks: every corner of a plane is at the height the plane gives it, and the planes tile the outline.
  let tiled = 0;
  for (const f of faces) {
    const e = edges[f.edge]!;
    for (const id of f.ring) {
      const n = nodes[id]!;
      const dist = e.nx * n.x + e.ny * n.y - e.c;
      if (Math.abs(dist - n.t) > 0.05 + 1e-6 * Math.abs(n.t)) return null;
    }
    // each plane is a polygon with the roof above it on the left of its edge: counter-clockwise, never turned the other way (areas that cancel would pass the sum below)
    const a = area(f.ring.map((id) => nodes[id]!));
    if (a <= 0) return null;
    tiled += a;
  }
  // what the planes must add up to: the outer ring's area less the holes' (each ring's area signed, and every plane counted by its absolute area above)
  const want = rings.reduce((s, r, i) => s + (i === 0 ? 1 : -1) * Math.abs(area(r.map((p) => ({ x: p.x, y: p.y })))), 0);
  if (Math.abs(tiled - want) > 1e-6 * Math.abs(want) + 1) return null;
  return { nodes, faces };
}

/** Signed area, positive counter-clockwise. */
function area(r: readonly { x: number; y: number }[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!;
    const b = r[(i + 1) % r.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

function dedupe(ring: number[]): number[] {
  const out: number[] = [];
  for (const n of ring) if (out[out.length - 1] !== n) out.push(n);
  if (out.length > 1 && out[0] === out[out.length - 1]) out.pop();
  return out;
}
