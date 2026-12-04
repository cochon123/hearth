import type { ResolvedBuilding } from "@hearth/compiler";
import { POST_HEIGHT_TOLERANCE_MM } from "@hearth/engine/src/systems/structure/loadpath";
import type { BeamEndFact } from "@hearth/rules";

const tenths = (n: number): number => n / 10;

const distanceToAxis = (p: { x: number; y: number }, [a, b]: readonly [{ x: number; y: number }, { x: number; y: number }]): number => {
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};
/** The part of the line from `a` to `b` that lies inside a convex ring, as the distances along it (tenths of a millimetre) from `a`; null where it misses it. */
function clipLine(a: { x: number; y: number }, b: { x: number; y: number }, ring: readonly { x: number; y: number }[]): [number, number] | null {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length === 0 || ring.length < 3) return null;
  const area = ring.reduce((s, p, i) => s + (p.x * ring[(i + 1) % ring.length]!.y - ring[(i + 1) % ring.length]!.x * p.y), 0);
  const sign = area >= 0 ? 1 : -1;
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
    const ex = (q.x - p.x) * sign, ey = (q.y - p.y) * sign;
    const num = ex * (a.y - p.y) - ey * (a.x - p.x);
    const den = ex * dy - ey * dx;
    if (den === 0) {
      if (num < 0) return null;
      continue;
    }
    const t = -num / den;
    if (den > 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return [t0 * length, t1 * length];
}

/**
 * How one end of a beam rests, read off the solids: the compiler's seats say what the end touches (a footprint clipped by the beam's axis); this keeps only a wall or post that reaches the beam's
 * underside (within the tolerance the engine allows a post), and of a wall only the solid pieces: the gaps of the openings that start below the underside are taken out of the seat.
 */
export function beamEnd(building: ResolvedBuilding, beam: ResolvedBuilding["beams"][number], end: "a" | "b"): BeamEndFact {
  const at = end === "a" ? beam.a : beam.b;
  const length = Math.round(Math.hypot(beam.b.x - beam.a.x, beam.b.y - beam.a.y));
  // distances along the beam from this end, so that both ends read alike
  const span = (x: number, y: number): [number, number] => (end === "a" ? [x, y] : [length - y, length - x]);
  const reaches = (top: number): boolean => top >= beam.z0 - POST_HEIGHT_TOLERANCE_MM * 10;
  interface Piece { lo: number; hi: number; seed: boolean; centred: boolean; over: boolean }
  const pieces: Piece[] = [];
  let gap = Infinity, voided = false, onBeam = false;
  for (const seat of beam.seats) {
    const atEnd = seat.end === end;
    if (seat.support.startsWith("beam:")) { if (atEnd) onBeam = true; continue; }
    const [lo0, hi0] = span(seat.from, seat.to);
    if (seat.support.startsWith("post:")) {
      const post = building.posts.find((q) => `post:${q.post}` === seat.support);
      if (!post) continue;
      // a post is as long as the compiler settled it (up to the beam it carries): it touches the beam or it does not
      if (post.head < beam.z0) { if (atEnd) gap = Math.min(gap, beam.z0 - post.head); continue; }
      pieces.push({ lo: lo0, hi: hi0, seed: atEnd, centred: Math.hypot(at.x - post.at.x, at.y - post.at.y) <= 500, over: false });
      continue;
    }
    const wall = building.walls.find((w) => `wall:${w.wall}` === seat.support);
    if (!wall) continue;
    if (!reaches(wall.z1)) { if (atEnd) gap = Math.min(gap, beam.z0 - wall.z1); continue; }
    // the solid pieces of the wall along the beam's axis: the seat less the gaps of the openings that start below the beam's underside
    const cuts = wall.openings.filter((o) => o.gap && o.sill < beam.z0 - 10).map((o) => clipLine(beam.a, beam.b, o.gap!)).filter((x): x is [number, number] => x !== null);
    let solid: [number, number][] = [[seat.from, seat.to]];
    for (const [g0, g1] of cuts) solid = solid.flatMap(([p0, p1]): [number, number][] => (g1 <= p0 || g0 >= p1 ? [[p0, p1]] : ([[p0, Math.min(p1, g0)], [Math.max(p0, g1), p1]] as [number, number][]).filter(([x, y]) => y - x > 0)));
    const total = seat.to - seat.from;
    const got = solid.reduce((n, [x, y]) => n + (y - x), 0);
    if (got < 5) { if (atEnd) voided = true; continue; }
    const centred = distanceToAxis(at, wall.axis) <= 500;
    for (const [x, y] of solid) {
      const [lo, hi] = span(x, y);
      pieces.push({ lo, hi, seed: atEnd, centred, over: total - got > 5 });
    }
  }
  // a seat runs on over the next piece of the same line of support: a beam lying along a wall the model cut in two rests on both (a wall under a beam is continuous support)
  pieces.sort((p, q) => p.lo - q.lo);
  let best: { bearing: number; centred: boolean; over: boolean } | null = null;
  for (const seed of pieces.filter((p) => p.seed)) {
    const lo = seed.lo;
    let hi = seed.hi;
    for (let grew = true; grew;) {
      grew = false;
      for (const q of pieces) if (q.lo <= hi + 5 && q.hi > hi) { hi = q.hi; grew = true; }
    }
    const bearing = hi - lo;
    const over = pieces.some((q) => q.seed && q.over && q.lo >= lo - 5 && q.hi <= hi + 5);
    if (!best || bearing > best.bearing) best = { bearing, centred: seed.centred, over };
  }
  if (best) return { kind: "seat", bearingMm: tenths(best.bearing), centred: best.centred, overOpening: best.over };
  const none = { bearingMm: 0, centred: false, overOpening: false };
  if (gap < Infinity) return { kind: "no-contact", gapMm: tenths(gap), ...none };
  if (voided) return { kind: "over-opening", ...none };
  if (onBeam) return { kind: "on-beam", ...none };
  // drawn beside a support the importer rested it on (within the reach the engine allows), without touching it
  const near = beam.source.some((s) => {
    const [kind, id] = s.split("/");
    const ring = kind === "walls" ? building.walls.find((w) => w.wall === id)?.footprint : kind === "posts" ? building.posts.find((p) => p.post === id)?.ring : undefined;
    return !!ring && ring.some((p, i) => distanceToAxis(at, [p, ring[(i + 1) % ring.length]!]) <= 4000);
  });
  return { kind: near ? "beside" : "loose", ...none };
}
