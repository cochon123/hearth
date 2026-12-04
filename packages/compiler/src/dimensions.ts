/**
 * Exterior dimensions, like a permit plan: on each side of the building up to three strings, outermost last: the openings (every corner and every edge of an opening along the face), the
 * corners (the jogs of the face), and the overall size. All to the outside face of the walls. A string that repeats the one outside it is left out.
 *
 * What is the outside is found from the building: a face of a wall solid that looks at no room (a space open to the sky is no room to a face) and that can be seen from outside: the ray
 * from it, straight out, meets no other wall. The faces of a courtyard are seen from the courtyard, not from outside, so they are not dimensioned, and a bay's face is.
 *
 * The strings and ticks are drawn as they are; the figures on them are requests to the annotation engine (priority `dimension`), each with a few places, nearest the line first, so that a
 * figure that does not fit between its ticks steps out. One that finds no place is reported, not drawn over something.
 */
import { PRIORITY, type Box, type Request } from "./annotate";
import { locateIn } from "./geom";
import { textWidth } from "./font";
import type { Prim } from "./plan";
import { lengthText, type Units } from "./units";
import type { Pt, ResolvedBuilding, ResolvedRoom, WallSolid } from "./types";

/** How far each tier is from the building, and the room the strings need beyond it, in paper millimetres. */
const TIER_OFFSETS = [10, 17, 24] as const;
export const DIM_MARGIN = TIER_OFFSETS[TIER_OFFSETS.length - 1]! + 7;
const DIM = 2.5;
/** The height a figure takes on the page. */
const FIGURE_H = DIM * 0.8;

type Side = "N" | "S" | "E" | "W";

export interface Face {
  /** The wall the face is of (a list for the day faces of several walls are one). */
  walls: WallSolid[];
  /** The two ends of the outside face, along it. */
  a: Pt;
  b: Pt;
  /** The unit normal, pointing out. */
  normal: { x: number; y: number };
}

/** Whether the point is in a room of the storey: a room's outline, less its holes. */
const inRoom = (p: Pt, rooms: readonly ResolvedRoom[]): boolean => rooms.some((r) => locateIn(p, r.ring, r.holes) !== "outside");

function segmentsMeet(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o = (p: Pt, q: Pt, r: Pt) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

/**
 * The outside faces of the walls of a storey: the faces with no room just outside them from which a straight line out meets no wall (the building's envelope, which is what a dimension
 * string measures). With `openAir`, the second test is dropped: every face that looks at no room counts, so the faces round a courtyard, which look at the sky but meet the building's own
 * far wall, are outside too. That is what a reader that clads the outside of a house wants.
 */
export function outsideFaces(b: ResolvedBuilding, storey: string, rooms: readonly ResolvedRoom[], options: { openAir?: boolean } = {}): Face[] {
  const walls = b.walls.filter((w) => w.storey === storey && w.role === "wall");
  const footprints = walls.map((w) => w.footprint);
  const out: Face[] = [];
  const FAR = 1e7;
  for (const w of walls) {
    const [a, c] = w.axis;
    const len = Math.hypot(c.x - a.x, c.y - a.y);
    if (len < 1) continue;
    const dx = (c.x - a.x) / len, dy = (c.y - a.y) / len;
    const sides: { l: Pt; r: Pt; normal: { x: number; y: number } }[] = [];
    for (let i = 0; i < w.footprint.length; i++) {
      const p = w.footprint[i]!, q = w.footprint[(i + 1) % w.footprint.length]!;
      const ex = q.x - p.x, ey = q.y - p.y, l = Math.hypot(ex, ey);
      if (l < 1 || Math.abs(ex * dy - ey * dx) / l > 1e-3) continue;
      const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      const off = (mid.x - a.x) * -dy + (mid.y - a.y) * dx;
      const s = off >= 0 ? 1 : -1;
      sides.push({ l: p, r: q, normal: { x: -dy * s, y: dx * s } });
    }
    for (const f of sides) {
      const mid = { x: (f.l.x + f.r.x) / 2, y: (f.l.y + f.r.y) / 2 };
      if (inRoom({ x: mid.x + f.normal.x * 100, y: mid.y + f.normal.y * 100 }, rooms)) continue;
      // seen from outside: the ray from the face, straight out, meets no wall
      const from = { x: mid.x + f.normal.x * 50, y: mid.y + f.normal.y * 50 };
      const to = { x: mid.x + f.normal.x * FAR, y: mid.y + f.normal.y * FAR };
      if (!options.openAir && footprints.some((fp) => fp.some((p, i) => segmentsMeet(from, to, p, fp[(i + 1) % fp.length]!)))) continue;
      const along = (p: Pt) => (p.x - a.x) * dx + (p.y - a.y) * dy;
      const [first, second] = along(f.l) <= along(f.r) ? [f.l, f.r] : [f.r, f.l];
      out.push({ walls: [w], a: first, b: second, normal: f.normal });
    }
  }
  return out;
}

function sideOf(n: { x: number; y: number }): Side | null {
  if (n.y < -0.7) return "N";
  if (n.y > 0.7) return "S";
  if (n.x < -0.7) return "W";
  if (n.x > 0.7) return "E";
  return null;
}

interface Feature {
  /** Along the string, tenths: x for N and S, y for E and W. */
  at: number;
  /** Across it, tenths: where the feature stands, for the extension line. */
  depth: number;
}

/** Features closer than 15 mm are one; the one nearest the string is kept, so that its extension line is short. */
function unique(features: Feature[], outward: number): Feature[] {
  const out: Feature[] = [];
  for (const f of [...features].sort((a, b) => a.at - b.at)) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.at - f.at) < 150) {
      if ((f.depth - last.depth) * outward > 0) out[out.length - 1] = f;
      continue;
    }
    out.push(f);
  }
  return out;
}

export interface Dimensions {
  /** Strings, ticks and extension lines. */
  prims: Prim[];
  /** The figures, to be placed. A placed one is drawn by `figure`. */
  requests: Request<Figure>[];
  /** What the strings take on the page, to keep the figures of other things off them. */
  fixed: Box[];
}

export interface Figure {
  at: { x: number; y: number };
  text: string;
  vertical: boolean;
  box: Box;
}

/** The dimension strings of a storey's outside, in a drawing at `ratio` (paper millimetres: tenths over `ratio * 10`). */
export function dimensions(b: ResolvedBuilding, storey: string, rooms: readonly ResolvedRoom[], ratio: number, units: Units = "metric", overallOnly = false): Dimensions {
  const faces = outsideFaces(b, storey, rooms);
  const prims: Prim[] = [];
  const requests: Request<Figure>[] = [];
  const fixed: Box[] = [];
  if (faces.length === 0) return { prims, requests, fixed };
  const K = ratio * 10;
  const paper = (v: number) => v / K;
  const tenths = (v: number) => Math.round(v * K);
  const all = faces.flatMap((f) => [f.a, f.b]);
  const bounds = { x0: Math.min(...all.map((p) => p.x)), x1: Math.max(...all.map((p) => p.x)), y0: Math.min(...all.map((p) => p.y)), y1: Math.max(...all.map((p) => p.y)) };
  const line = (role: string, pts: { x: number; y: number }[], weight: number, stroke: string): Prim => ({ t: "line", layer: "convention", role, pts: pts.map((p) => ({ x: tenths(p.x), y: tenths(p.y) })), weight, stroke });

  for (const side of ["N", "S", "E", "W"] as const) {
    const horizontal = side === "N" || side === "S";
    const outward = side === "N" || side === "W" ? -1 : 1;
    const onSide = faces.filter((f) => sideOf(f.normal) === side);
    if (onSide.length === 0) continue;
    const along = (p: Pt) => (horizontal ? p.x : p.y);
    const across = (p: Pt) => (horizontal ? p.y : p.x);
    const corners: Feature[] = [];
    const edges: Feature[] = [];
    for (const f of onSide) {
      corners.push({ at: along(f.a), depth: across(f.a) }, { at: along(f.b), depth: across(f.b) });
      for (const wall of f.walls) {
        const half = wall.thickness / 2;
        for (const o of wall.openings) {
          for (const e of [o.a, o.b]) {
            const p = { x: e.x + f.normal.x * half, y: e.y + f.normal.y * half };
            edges.push({ at: along(p), depth: across(p) });
          }
        }
      }
    }
    const extent: Feature[] = horizontal
      ? [{ at: bounds.x0, depth: side === "N" ? bounds.y0 : bounds.y1 }, { at: bounds.x1, depth: side === "N" ? bounds.y0 : bounds.y1 }]
      : [{ at: bounds.y0, depth: side === "W" ? bounds.x0 : bounds.x1 }, { at: bounds.y1, depth: side === "W" ? bounds.x0 : bounds.x1 }];
    const tierCorners = unique(corners, outward);
    const tierOpenings = unique([...corners, ...edges], outward);
    const tierOverall = unique(extent, outward);
    const tiers: Feature[][] = [];
    // (a small screen draws the overall string only: the strings between the corners and between the openings crowd each other at that size)
    if (!overallOnly && tierOpenings.length > tierCorners.length) tiers.push(tierOpenings);
    if (!overallOnly && tierCorners.length > 2) tiers.push(tierCorners);
    tiers.push(tierOverall);

    const edgeModel = horizontal ? (side === "N" ? bounds.y0 : bounds.y1) : side === "W" ? bounds.x0 : bounds.x1;
    const edgePaper = paper(edgeModel);
    const linePos = (ti: number) => edgePaper + outward * TIER_OFFSETS[ti]!;
    /** A point of the string: `s` along it (tenths), `pos` across it (paper). */
    const P = (s: number, pos: number) => (horizontal ? { x: paper(s), y: pos } : { x: pos, y: paper(s) });

    // one extension line for each coordinate, to the outermost tier it reaches
    const reach = new Map<number, { tier: number; depth: number }>();
    tiers.forEach((tier, ti) => {
      for (const f of tier) {
        const key = Math.round(f.at);
        const cur = reach.get(key);
        if (!cur || ti > cur.tier) reach.set(key, { tier: ti, depth: cur?.depth ?? f.depth });
      }
    });
    for (const [key, r] of reach) prims.push(line("dim-extension", [P(key, paper(r.depth) + outward * 2), P(key, linePos(r.tier) + outward * 1.5)], 0.1, "#5f5f5f"));

    tiers.forEach((tier, ti) => {
      const pos = linePos(ti);
      const first = tier[0]!, last = tier[tier.length - 1]!;
      prims.push(line("dim-line", [P(first.at, pos), P(last.at, pos)], 0.13, "#111111"));
      for (const f of tier) {
        const c = P(f.at, pos), d = 0.9;
        prims.push(line("dim-tick", [{ x: c.x - d, y: c.y + d }, { x: c.x + d, y: c.y - d }], 0.35, "#111111"));
      }
      const lineBox: Box = horizontal ? { x: paper(first.at), y: pos - 0.15, w: paper(last.at - first.at), h: 0.3 } : { x: pos - 0.15, y: paper(first.at), w: 0.3, h: paper(last.at - first.at) };
      fixed.push(lineBox);
      for (let i = 0; i < tier.length - 1; i++) {
        const a = tier[i]!.at, c = tier[i + 1]!.at;
        const len = c - a;
        if (len < 200) continue;
        const text = lengthText(len, units);
        const tw = textWidth(text, DIM);
        const fits = tw + 1 <= paper(len);
        const mid = (a + c) / 2;
        const lifts = fits ? [0.8, 3.2, 5.6, 8] : [3.2, 5.6, 8, 10.4];
        requests.push({
          id: `dim/${side}/${ti}/${Math.round(a)}-${Math.round(c)}`,
          kind: "dimension",
          priority: PRIORITY.dimension,
          text,
          options: function* () {
            for (const lift of lifts) {
              // the figure sits on the outer side of its string
              const centreAcross = outward < 0 ? pos - lift - FIGURE_H / 2 : pos + lift + FIGURE_H / 2;
              const at = P(mid, centreAcross);
              const box: Box = horizontal ? { x: at.x - tw / 2, y: at.y - FIGURE_H / 2, w: tw, h: FIGURE_H } : { x: at.x - FIGURE_H / 2, y: at.y - tw / 2, w: FIGURE_H, h: tw };
              yield { boxes: [box], value: { at, text, vertical: !horizontal, box } };
            }
          },
        });
      }
    });
  }
  return { prims, requests, fixed };
}
