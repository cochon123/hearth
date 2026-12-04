/**
 * The plan painter: one reader of the resolved building. It draws a floor plan in two separate steps, so that what is a fact and what is a habit of drawing never mix.
 *
 *   1. `physical(cut)`   a true cut (cut.ts) as primitives: the solid the plane passes through, and what is seen under it. One pen for every line. Nothing above the
 *                        plane is drawn; nothing is added.
 *   2. `conventions(..)` the drafting layer, explicit and switchable (`conventions: false` leaves it out): line weights by role, the poché, door swings, window glass,
 *                        the stair's break line and its arrow, what is overhead drawn dashed (the treads above the plane, a window whose sill is over it), room names.
 *
 * The result is a list of primitives in the building's own units (tenths of a millimetre, the document's axes: north at the top, as today's plan); `planSvg` writes
 * them as SVG at a scale, and a canvas painter can draw the same list. The same drawing serves the studio, the printed sheet and the picture in a first response.
 */
import { locate, unionRings } from "./geom";
import { cutStorey, type Cut, type CutStairPart, type CutOpening } from "./cut";
import { annotate, symbolPrims } from "./annotations";
import type { SectionLine } from "./sectionline";
import type { Unplaced } from "./annotate";
import { textWidth } from "./font";
import { inkFor, type Theme } from "./ink";
import { plumbingPrims, type Trades } from "./trades";
import { electricalPrims } from "./trades-electrical";
import { heatingPrims } from "./trades-heating";
import type { Units } from "./units";
import type { Pt, ResolvedBuilding, Ring } from "./types";

/** Pen widths in paper millimetres (the ISO 128 series today's drawings use). */
export const WEIGHTS = { hair: 0.1, fine: 0.13, thin: 0.18, medium: 0.25, bold: 0.35, heavy: 0.5, cut: 0.7 } as const;
const DASH_ABOVE = [3, 1] as const;
const INK = { black: "#111111", poche: "#262626", partition: "#a8a8a8", plain: "#c9c9c9", white: "#ffffff", muted: "#5f5f5f" } as const;

export type Layer = "cut" | "below" | "convention";

interface Base {
  layer: Layer;
  /** What it is, for a reader that wants to pick or restyle it: `wall-cut`, `below`, `door-swing`, `break` ... */
  role: string;
  /** The document entity or the product it comes from, if any. */
  source?: string;
  /** Pen, paper millimetres. */
  weight: number;
  /** How much of it shows, 0 to 1: a trade that is shown and is not the one worked on is drawn faint. Default 1. */
  opacity?: number;
  /** Dash, paper millimetres (on, off, ...). */
  dash?: readonly number[];
  stroke: string;
}

export type Prim =
  | (Base & { t: "area"; ring: Ring; holes: Ring[]; fill: string })
  | (Base & { t: "line"; pts: Pt[]; closed?: boolean })
  /** An arc about `c`, from angle a0 to a1 in radians in the drawing's axes (y down, so a growing angle turns clockwise on the page). */
  | (Base & { t: "arc"; c: Pt; r: number; a0: number; a1: number })
  | (Base & { t: "arrow"; from: Pt; to: Pt })
  /** A circle, filled; `r` in tenths like every length of the drawing. */
  | (Base & { t: "circle"; c: Pt; r: number; fill: string })
  /** Text at `at` (the middle of the line, vertically); `rotate` degrees (-90 reads from the bottom up). */
  | (Base & { t: "text"; at: Pt; text: string; /** paper millimetres */ size: number; anchor: "start" | "middle" | "end"; bold?: boolean; rotate?: number });

export interface PlanOptions {
  /** The cut height above the storey's floor, tenths of a millimetre. Default 1 200 mm. */
  height?: number;
  /** The drafting layer. Default true. */
  conventions?: boolean;
  /** Model millimetres per paper millimetre. Default 50 (1:50). */
  ratio?: number;
  /**
   * The walls that carry load, by wall id: a convention of the drafting layer is that walls that do not are drawn grey, as today's plan does. By default it is the building's own
   * (`ResolvedBuilding.bearing`, resolved by the compiler's structural solve from the measured building); a set of another reader's can be given, and `false` draws every wall the same.
   */
  bearing?: ReadonlySet<string> | false;
  /** What is written on the plan (the strings of dimensions, the tags of doors and windows, the names of rooms): part of the drafting layer. Default true. */
  annotations?: boolean;
  /** The symbols of furniture and plumbing fixtures: part of the drafting layer. Default true. */
  symbols?: boolean;
  /** How lengths, areas and levels are written: the house's own setting. Default metric. */
  units?: Units;
  /** The trades drawn over the plan, and the role each has: `plumbing: "active"` (the one worked on), `"ghost"` (shown and faint), `"off"` (not drawn: the plumbing fixtures are left out too). Default none: the plan of the printed set draws no pipes. */
  trades?: Trades;
  /** The edge of the roof over this storey, dashed (it is over the cut plane): part of the drafting layer. Default false: a floor plan of the printed set draws none. */
  roofOutline?: boolean;
  /**
   * How much is written. `full` (default): every string of dimensions, the tags of doors and windows, the names of rooms. `plain`: the overall dimensions, no tags of doors and windows, the names of rooms: for a
   * drawing seen small (a phone), where the rest only lies over itself. Fewer things, not smaller ones.
   */
  detail?: "full" | "plain";
  /** Section lines to mark on the plan: the line, a circle with its letter at each end, and a wedge to the side it looks at (part of the drafting layer). */
  sections?: readonly SectionLine[];
}

/** What every drawing of the painter is: primitives at a ratio, their extent, and what could not be written. A plan, an elevation and a section are drawings. */
export interface Drawing {
  ratio: number;
  conventions: boolean;
  prims: Prim[];
  /** The extent of the drawing, tenths of a millimetre. */
  bounds: { x0: number; y0: number; x1: number; y1: number };
  /** What was to be written and could not be placed without lying over something (a figure, a tag, a name): said, and not drawn. */
  unplaced: Unplaced[];
  /** How many figures, tags and names were placed. */
  placed: number;
  /** How it writes lengths, areas and levels. */
  units: Units;
  /** What a sheet that carries the drawing is to say beside it (a trade plan's abbreviations and the like). */
  notes?: string[];
  /** What it is, for the file: `plan`, `elevation`, `section`. */
  kind: "plan" | "elevation" | "section";
  /** What it is called: `Ground plan`, `South elevation`, `Section A-A`. */
  name: string;
}

export interface PlanDrawing extends Drawing {
  kind: "plan";
  storey: string;
  height: number;
}

export const DEFAULT_HEIGHT = 12000;

export function planDrawing(b: ResolvedBuilding, storey: string, options: PlanOptions = {}): PlanDrawing {
  const height = options.height ?? DEFAULT_HEIGHT;
  const conventions = options.conventions ?? true;
  const ratio = options.ratio ?? 50;
  const units = options.units ?? "metric";
  const bearing = options.bearing === false ? undefined : (options.bearing ?? new Set(b.bearing));
  const cut = cutStorey(b, storey, height, conventions && bearing ? { bearing } : {});
  const prims = physical(cut);
  const name = `${b.storeys.find((s) => s.id === storey)?.name ?? storey} plan`;
  if (!conventions) return { kind: "plan", name, storey, height, ratio, units, conventions, prims, bounds: boundsOf(prims, ratio), unplaced: [], placed: 0 };
  // furniture and fixtures lie under the walls; the writing goes on last, in the room that is left
  const body = applyConventions(cut, prims, ratio);
  // the roof is over the plane: its edge is dashed, under everything that is written
  if (options.roofOutline) body.unshift(...roofAbove(b, storey));
  const front = (options.symbols ?? true) ? symbolPrims(cut) : [];
  // the trades are over the walls and the symbols, as the layer was, and under the writing
  const trades = [...(options.trades?.plumbing ? plumbingPrims(b, storey, options.trades.plumbing, ratio) : []), ...(options.trades?.electrical ? electricalPrims(b, storey, options.trades.electrical, ratio) : []), ...(options.trades?.heating ? heatingPrims(b, storey, options.trades.heating, ratio) : [])];
  const drawn = [...front, ...body, ...trades];
  const writing = (options.annotations ?? true) ? annotate(b, cut, drawn, ratio, options.sections ?? [], units, options.detail === "plain") : { prims: [], unplaced: [], placed: 0 };
  const all = [...drawn, ...writing.prims];
  return { kind: "plan", name, storey, height, ratio, units, conventions, prims: all, bounds: boundsOf(all, ratio), unplaced: writing.unplaced, placed: writing.placed };
}

// ---- 1. The physical drawing ---------------------------------------------------------------------------------------------

const PEN = WEIGHTS.thin;

function physical(cut: Cut): Prim[] {
  const out: Prim[] = [];
  // Told apart (a convention asked for it): the walls that do not bear are one mass, the walls that do another; else all the wall is one.
  if (cut.classes) {
    for (const r of cut.classes.partition) out.push({ t: "area", layer: "cut", role: "cut-partition", ring: r.outer, holes: r.holes, fill: INK.plain, stroke: INK.black, weight: PEN });
    for (const r of cut.classes.bearing) out.push({ t: "area", layer: "cut", role: "cut-bearing", ring: r.outer, holes: r.holes, fill: INK.plain, stroke: INK.black, weight: PEN });
  } else for (const r of cut.cut) out.push({ t: "area", layer: "cut", role: "cut", ring: r.outer, holes: r.holes, fill: INK.plain, stroke: INK.black, weight: PEN });
  for (const p of cut.below) out.push({ t: "line", layer: "below", role: "below", source: p.source, pts: p.ring, closed: true, stroke: INK.black, weight: PEN });
  for (const o of cut.floorOpenings) out.push({ t: "line", layer: "below", role: `floor-${o.kind}`, source: o.source, pts: o.ring, closed: true, stroke: INK.black, weight: PEN });
  for (const s of cut.stairs) for (const part of stairBelow(s, cut)) out.push(part);
  return out;
}

function stairBelow(s: CutStairPart, cut: Cut): Prim[] {
  const out: Prim[] = [];
  const well = s.role === "arrives" ? cut.floorOpenings.find((o) => o.kind === "stairwell" && o.source === `stairs/${s.stair}`) : undefined;
  const seen = (ring: Ring): boolean => (s.role === "climbs" ? true : well ? locate(centre(ring), well.ring) !== "outside" : false);
  for (const f of s.flights) {
    for (const t of f.treads) if (t.side === "below" && seen(t.ring)) out.push({ t: "line", layer: "below", role: "tread", source: `stairs/${s.stair}`, pts: t.ring, closed: true, stroke: INK.black, weight: PEN });
  }
  for (const l of s.landings) if (l.side === "below" && seen(l.ring)) out.push({ t: "line", layer: "below", role: "landing", source: `stairs/${s.stair}`, pts: l.ring, closed: true, stroke: INK.black, weight: PEN });
  return out;
}

const centre = (ring: Ring): Pt => ({ x: Math.round(ring.reduce((n, p) => n + p.x, 0) / ring.length), y: Math.round(ring.reduce((n, p) => n + p.y, 0) / ring.length) });

// ---- 2. The drafting conventions ------------------------------------------------------------------------------------------

/** What the pen is for each role of the physical drawing, and what fills the cut. */
function restyle(p: Prim): Prim {
  switch (p.role) {
    case "cut":
    case "cut-bearing":
      return { ...p, weight: WEIGHTS.cut, fill: INK.poche } as Prim;
    case "cut-partition":
      return { ...p, weight: WEIGHTS.cut, fill: INK.partition } as Prim;
    case "below":
      return { ...p, weight: WEIGHTS.medium };
    case "tread":
    case "landing":
      return { ...p, weight: WEIGHTS.fine };
    default:
      return { ...p, weight: WEIGHTS.fine };
  }
}

function applyConventions(cut: Cut, prims: Prim[], ratio: number): Prim[] {
  const out = prims.map(restyle);
  const conv: Conv = (role, rest) => ({ layer: "convention", role, stroke: INK.black, weight: WEIGHTS.fine, ...rest }) as Prim;
  for (const o of cut.openings) out.push(...openingSymbol(o, cut, conv));
  for (const s of cut.stairs) out.push(...stairConventions(s, cut, conv, ratio));
  // Posts: the plane cuts the section, and a cross over it says it is a post. Beams hang from the ceiling: over the plane they are overhead (dashed, the outline of the section, and the centre
  // line as a chain: a beam in a plan is a line), under it they are seen (the section's outline), and a high plane cuts them like the rest.
  for (const post of cut.posts) {
    const x = post.ring.map((q) => q.x);
    const y = post.ring.map((q) => q.y);
    const [x0, x1, y0, y1] = [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)];
    out.push(conv("post-mark", { t: "line", pts: [{ x: x0, y: y0 }, { x: x1, y: y1 }], source: post.id, stroke: INK.white, weight: WEIGHTS.fine }));
    out.push(conv("post-mark", { t: "line", pts: [{ x: x0, y: y1 }, { x: x1, y: y0 }], source: post.id, stroke: INK.white, weight: WEIGHTS.fine }));
  }
  for (const beam of cut.beams) {
    if (beam.side !== "above") continue;
    out.push(conv("beam-above", { t: "line", pts: beam.ring, closed: true, source: beam.id, dash: DASH_ABOVE, weight: WEIGHTS.fine }));
    const mid = (i: number, j: number) => ({ x: Math.round((beam.ring[i]!.x + beam.ring[j]!.x) / 2), y: Math.round((beam.ring[i]!.y + beam.ring[j]!.y) / 2) });
    // the ring is a rectangle: the centre line joins the middles of its two short sides (the beam's ends), whichever way round it was written
    const long = Math.hypot(beam.ring[1]!.x - beam.ring[0]!.x, beam.ring[1]!.y - beam.ring[0]!.y) >= Math.hypot(beam.ring[2]!.x - beam.ring[1]!.x, beam.ring[2]!.y - beam.ring[1]!.y);
    const [p0, p1] = long ? [mid(3, 0), mid(1, 2)] : [mid(0, 1), mid(2, 3)];
    out.push(conv("beam-axis", { t: "line", pts: [p0, p1], source: beam.id, dash: [6, 1, 1, 1], weight: WEIGHTS.medium }));
  }
  return out;
}

/** The edge of every roof that springs from this storey: the boundary of the union of its planes (the overhang included), dashed, thin and muted. */
function roofAbove(b: ResolvedBuilding, storey: string): Prim[] {
  const out: Prim[] = [];
  for (const roof of b.roofs) {
    if (roof.storey !== storey) continue;
    const rings = roof.planes.flatMap((p) => [p.ring.map((q) => ({ x: q.x, y: q.y })), ...p.holes.map((h) => h.map((q) => ({ x: q.x, y: q.y })))]);
    for (const r of unionRings(rings)) {
      for (const ring of [r.outer, ...r.holes]) out.push({ t: "line", layer: "convention", role: "roof-above", source: `roofs/${roof.roof}`, pts: ring, closed: true, dash: DASH_ABOVE, weight: WEIGHTS.fine, stroke: INK.muted });
    }
  }
  return out;
}

/** Makes a primitive of the convention layer: what it is, and its geometry (the pen defaults to the finest). */
type Conv = (role: string, rest: object) => Prim;

function openingSymbol(o: CutOpening, cut: Cut, conv: Conv): Prim[] {
  const out: Prim[] = [];
  const src = `openings/${o.id}`;
  const c = conv;
  const angle = Math.atan2(o.dir.y, o.dir.x);
  const width = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
  if (o.kind === "window") {
    if (!o.gap) return out;
    if (!o.cuts) {
      // The sill is over the plane: the wall is solid here, and the window is shown overhead, dashed, white on the poché.
      out.push(c("window-high", { t: "line", pts: o.gap, closed: true, source: src, dash: DASH_ABOVE, stroke: INK.white, weight: WEIGHTS.fine }));
      out.push(c("window-high", { t: "line", pts: [o.a, o.b], source: src, dash: DASH_ABOVE, stroke: INK.white, weight: WEIGHTS.fine }));
      return out;
    }
    // Glass: the gap's outline and, along the middle, two lines either side of the wall's centre.
    const t = thicknessOf(o.gap, o);
    const n = { x: -o.dir.y / 1000, y: o.dir.x / 1000 };
    out.push(c("window-frame", { t: "line", pts: o.gap, closed: true, source: src, weight: WEIGHTS.thin }));
    for (const k of [-1, 1]) out.push(c("window-glass", { t: "line", source: src, pts: [{ x: Math.round(o.a.x + n.x * k * t * 0.12), y: Math.round(o.a.y + n.y * k * t * 0.12) }, { x: Math.round(o.b.x + n.x * k * t * 0.12), y: Math.round(o.b.y + n.y * k * t * 0.12) }] }));
    return out;
  }
  // A door: the jambs across the gap, then the leaf.
  if (o.gap) out.push(c("door-frame", { t: "line", pts: o.gap, closed: true, source: src, weight: WEIGHTS.thin }));
  if (o.style === "sliding") {
    const t = o.gap ? thicknessOf(o.gap, o) : 1000;
    const n = { x: -o.dir.y / 1000, y: o.dir.x / 1000 };
    const mid = { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 };
    for (const [k, from, to] of [[-1, o.a, mid], [1, mid, o.b]] as const)
      out.push(c("door-leaf", { t: "line", source: src, weight: WEIGHTS.thin, pts: [{ x: Math.round(from.x + n.x * k * t * 0.15), y: Math.round(from.y + n.y * k * t * 0.15) }, { x: Math.round(to.x + n.x * k * t * 0.15), y: Math.round(to.y + n.y * k * t * 0.15) }] }));
    return out;
  }
  if (o.style === "opening" || o.style === "fixed") return out;
  const side = o.swing === "left" ? 1 : -1;
  const leaf = (hinge: Pt, r: number, toward: 1 | -1) => {
    // Today's convention: the leaf turns from the wall's direction (about the hinge) a quarter turn to the side of the swing.
    const closed = toward === 1 ? angle : angle + Math.PI;
    const open = closed + side * toward * Math.PI / 2;
    const tip = { x: Math.round(hinge.x + Math.cos(open) * r), y: Math.round(hinge.y + Math.sin(open) * r) };
    out.push(c("door-swing", { t: "line", pts: [hinge, tip], source: src, weight: WEIGHTS.thin }));
    out.push(c("door-swing", { t: "arc", c: hinge, r, a0: closed, a1: open, source: src, weight: WEIGHTS.hair }));
  };
  if (o.style === "double") {
    leaf(o.a, width / 2, 1);
    leaf(o.b, width / 2, -1);
  } else leaf(o.a, width, 1);
  void cut;
  return out;
}

function thicknessOf(gap: Ring, o: CutOpening): number {
  // The wall's thickness across the gap: the gap's extent perpendicular to the wall.
  const n = { x: -o.dir.y / 1000, y: o.dir.x / 1000 };
  const d = gap.map((p) => p.x * n.x + p.y * n.y);
  return Math.max(...d) - Math.min(...d);
}

function stairConventions(s: CutStairPart, cut: Cut, conv: Conv, ratio: number): Prim[] {
  const c = conv;
  const out: Prim[] = [];
  const src = `stairs/${s.stair}`;
  const well = s.role === "arrives" ? cut.floorOpenings.find((o) => o.kind === "stairwell" && o.source === src) : undefined;
  if (s.role === "climbs") {
    for (const f of s.flights) {
      // Over the plane: dashed. Where a flight passes through it: the break line across the flight, at the far edge of the last tread under it.
      f.treads.forEach((t, i) => {
        if (t.side === "above") out.push(c("overhead", { t: "line", pts: t.ring, closed: true, source: src, dash: DASH_ABOVE, weight: WEIGHTS.fine }));
        const next = f.treads[i + 1];
        if (t.side === "below" && next && next.side === "above") out.push(breakLine(t.ring, f.up, c, src, ratio));
        // The last tread of a flight: what follows it is the landing, or the floor above.
        if (!next && t.side === "below") {
          const landing = s.landings.find((l) => l.index === f.index);
          if (!landing || landing.side === "above") out.push(breakLine(t.ring, f.up, c, src, ratio));
        }
      });
    }
    for (const l of s.landings) if (l.side === "above") out.push(c("overhead", { t: "line", pts: l.ring, closed: true, source: src, dash: DASH_ABOVE, weight: WEIGHTS.fine }));
    const first = s.flights[0];
    if (first) out.push(...arrow(first.ring, first.up, 1, "UP", c, src, ratio));
  } else if (well) {
    const last = s.flights[s.flights.length - 1];
    if (last) out.push(...arrow(last.ring, last.up, -1, "DN", c, src, ratio));
  }
  return out;
}

/** The break line: two straight cuts across the flight, joined by a slant, at the far edge of a tread. */
function breakLine(tread: Ring, up: Pt, c: Conv, src: string, ratio: number): Prim {
  const xs = tread.map((p) => p.x);
  const ys = tread.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const k = 1.2 * ratio * 10; // 1.2 mm of paper, in tenths
  let pts: Pt[];
  if (up.x !== 0) {
    const u = up.x > 0 ? x1 : x0;
    const m = (y0 + y1) / 2;
    pts = [{ x: u - k, y: y0 }, { x: u - k, y: Math.round(m - k) }, { x: u + k, y: Math.round(m + k) }, { x: u + k, y: y1 }];
  } else {
    const u = up.y > 0 ? y1 : y0;
    const m = (x0 + x1) / 2;
    pts = [{ x: x0, y: u - k }, { x: Math.round(m - k), y: u - k }, { x: Math.round(m + k), y: u + k }, { x: x1, y: u + k }];
  }
  return c("break", { t: "line", pts, source: src, weight: WEIGHTS.thin });
}

/** An arrow along the middle of a flight, from its low end to its high end (`dir` 1) or the other way (`dir` -1), and the word at its tail. */
function arrow(flight: Ring, up: Pt, dir: 1 | -1, word: string, c: Conv, src: string, ratio: number): Prim[] {
  const xs = flight.map((p) => p.x);
  const ys = flight.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const half = up.x !== 0 ? (x1 - x0) * 0.38 : (y1 - y0) * 0.38;
  const d = { x: up.x * dir, y: up.y * dir };
  const from = { x: Math.round(cx - d.x * half), y: Math.round(cy - d.y * half) };
  const to = { x: Math.round(cx + d.x * half), y: Math.round(cy + d.y * half) };
  const off = 2.6 * ratio * 10;
  return [
    c("stair-arrow", { t: "arrow", from, to, source: src, weight: WEIGHTS.thin }),
    c("stair-word", { t: "text", at: { x: from.x - d.x * off + (up.x !== 0 ? 0 : off), y: from.y - d.y * off + (up.x !== 0 ? off * 1.4 : 0) }, text: word, size: 2.5, anchor: "middle", source: src }),
  ];
}

// ---- Extent and SVG --------------------------------------------------------------------------------------------------------

export function boundsOf(prims: readonly Prim[], ratio: number): Drawing["bounds"] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (p: Pt) => {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  };
  for (const p of prims) {
    if (p.t === "area") p.ring.forEach(add);
    else if (p.t === "line") p.pts.forEach(add);
    else if (p.t === "arc") {
      add({ x: p.c.x - p.r, y: p.c.y - p.r });
      add({ x: p.c.x + p.r, y: p.c.y + p.r });
    } else if (p.t === "arrow") {
      add(p.from);
      add(p.to);
    } else if (p.t === "circle") {
      add({ x: p.c.x - p.r, y: p.c.y - p.r });
      add({ x: p.c.x + p.r, y: p.c.y + p.r });
    } else if (p.t === "text") {
      // the lettering takes room to either side of its anchor, over the drawing's own scale
      const w = (textWidth(p.text, p.size, p.bold) / 2) * ratio * 10;
      const h = (p.size / 2) * ratio * 10;
      const [hx, hy] = p.rotate ? [h, w] : [w, h];
      const dx = p.anchor === "middle" ? hx : p.anchor === "start" ? 0 : 2 * hx;
      const dy = hy;
      add({ x: p.at.x - dx, y: p.at.y - dy });
      add({ x: p.at.x + (p.anchor === "start" ? 2 * hx : p.anchor === "middle" ? hx : 0), y: p.at.y + dy });
    }
  }
  if (x0 === Infinity) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  return { x0, y0, x1, y1 };
}

/** A number for SVG, two decimals at most. Shared with the drawing set's own SVG (drawings/plan-svg.ts). */
export const n2 = (v: number): string => {
  const r = Math.round(v * 100) / 100;
  return String(Object.is(r, -0) ? 0 : r);
};
export const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** What a reader may change when it writes the drawing as SVG without a page round it. */
export interface BodyOptions {
  /** The page the drawing is written for: `dark` writes every colour as the painter says it is on a dark page (`ink.ts`), with `paper` as the page's own colour. Default light: as drawn. */
  theme?: Theme;
  paper?: string;
  /** Maps every colour of the drawing (`#rrggbb`) to the one to write, in place of the theme's. Default: the theme's. */
  ink?: (color: string) => string;
  /** Leaves out a primitive (a reader that draws what the drawing has too, itself: a hidden element, a layer another painter owns). Default: all. */
  keep?: (p: Prim) => boolean;
}

/**
 * The primitives of a drawing as SVG elements (no `<svg>` round them, no background): coordinates in model millimetres, widths in paper millimetres at the drawing's scale. `planSvg`
 * is this inside a page; a reader that has its own canvas (the studio's plan view) takes the elements and puts them where the house stands.
 */
export function planBody(d: Drawing | PlanDrawing, options: BodyOptions = {}): string[] {
  const k = d.ratio;
  const X = (v: number) => v / 10; // tenths to model millimetres
  const ink = options.ink ?? inkFor(options.theme ?? "light", options.paper);
  const P = (p: Pt) => `${n2(X(p.x))} ${n2(X(p.y))}`;
  const ring = (r: readonly Pt[]) => `M${r.map(P).join("L")}Z`;
  const attrs = (p: Base) => `stroke="${ink(p.stroke)}" stroke-width="${n2(p.weight * k)}"${p.dash ? ` stroke-dasharray="${p.dash.map((v) => n2(v * k)).join(" ")}"` : ""} stroke-linejoin="miter" stroke-linecap="butt"${p.opacity !== undefined ? ` opacity="${p.opacity}"` : ""}`;
  const data = (p: Base) => `data-layer="${p.layer}" data-role="${p.role}"${p.source ? ` data-source="${esc(p.source)}"` : ""}`;
  const body: string[] = [];
  for (const p of d.prims) {
    if (options.keep && !options.keep(p)) continue;
    if (p.t === "area") body.push(`<path ${data(p)} d="${[p.ring, ...p.holes].map(ring).join("")}" fill="${ink(p.fill)}" fill-rule="evenodd" ${attrs(p)}/>`);
    else if (p.t === "line") body.push(`<path ${data(p)} d="${p.pts.map((q, i) => `${i === 0 ? "M" : "L"}${P(q)}`).join("")}${p.closed ? "Z" : ""}" fill="none" ${attrs(p)}/>`);
    else if (p.t === "arc") {
      const a = { x: p.c.x + Math.cos(p.a0) * p.r, y: p.c.y + Math.sin(p.a0) * p.r };
      const b = { x: p.c.x + Math.cos(p.a1) * p.r, y: p.c.y + Math.sin(p.a1) * p.r };
      body.push(`<path ${data(p)} d="M${P(a)}A${n2(X(p.r))} ${n2(X(p.r))} 0 0 ${p.a1 > p.a0 ? 1 : 0} ${P(b)}" fill="none" ${attrs(p)}/>`);
    } else if (p.t === "arrow") {
      const dx = p.to.x - p.from.x;
      const dy = p.to.y - p.from.y;
      const len = Math.hypot(dx, dy) || 1;
      const head = 2.2 * k * 10;
      const ux = dx / len;
      const uy = dy / len;
      const l = { x: p.to.x - ux * head + uy * head * 0.4, y: p.to.y - uy * head - ux * head * 0.4 };
      const r = { x: p.to.x - ux * head - uy * head * 0.4, y: p.to.y - uy * head + ux * head * 0.4 };
      body.push(`<path ${data(p)} d="M${P(p.from)}L${P(p.to)}M${P(l)}L${P(p.to)}L${P(r)}" fill="none" ${attrs(p)}/>`);
    } else if (p.t === "circle") body.push(`<circle ${data(p)} cx="${n2(X(p.c.x))}" cy="${n2(X(p.c.y))}" r="${n2(X(p.r))}" fill="${ink(p.fill)}" ${attrs(p)}/>`);
    else {
      const x = n2(X(p.at.x)), y = n2(X(p.at.y));
      body.push(`<text ${data(p)} x="${x}" y="${y}" font-family="Helvetica, Arial, sans-serif" font-size="${n2(p.size * k)}" text-anchor="${p.anchor}" dominant-baseline="central"${p.bold ? ' font-weight="bold"' : ""}${p.rotate ? ` transform="rotate(${p.rotate} ${x} ${y})"` : ""} fill="${ink(p.stroke)}">${esc(p.text)}</text>`);
    }
  }
  return body;
}

