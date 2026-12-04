/**
 * The span rule. A floor (and a roof) rests on what bears, and between two supports it may only reach so far: past that it needs one more. The model finds, from the walls, the rooms and
 * what already bears, how far every room's floor and every roof reaches without a support, and which wall (a whole wall, a run) would shorten the worst of them. That wall bears: as a fact
 * found each time, never a flag (`bearingWalls`, structure.ts, calls `spanWalls`).
 *
 * The limits are an engineering rule of thumb, **not a code requirement and not a physical quantity, and there is no Canadian record behind them**: 4.5 m for a floor joist, 4.8 m for a flat or shed
 * roof, 9 m for a pitched one (truss). The ledger's span obligations are provisional for that reason (`BASIS.ruleOfThumb`). The choice of which wall to promote is greedy and deterministic (the wall
 * that shortens the total overrun most, weighted by how solid it is, then the lowest id), and it only says a layout of supports that would satisfy the rule of thumb: it does not establish the framing
 * a real house has (joist direction, the members and their loads). A real framing is a designer's, and the model keeps the choice open. They are parameters
 * (`SpanLimits`), and the defaults are held to the numbers the rest of the product uses by a conformance test (`adapter/span.test.ts`), as the catalogue is.
 *
 * The method is today's: strips are cut across each room (or roof) along both axes, each strip is split at the supports it crosses, the widest gap of the axis with the smaller worst gap governs,
 * and a gap only counts where something rests on it (the floor above, less its stairwells and lift shafts). Walls are promoted one at a time, the one that shortens the total overrun most
 * (weighted by how solid it is: a wall of doors is a poor support), at most 12 on a storey, until the spans are legal or nothing more helps. Two differences from today, both deliberate:
 * a wall is a run (the whole wall, not a piece cut at a T-junction), and only a full wall is promoted (a half wall or a counter holds up nothing).
 */
import { facesOf, inFace, netHoles, netOutline } from "./faces";
import { projectOnSegment, type P } from "./geometry";
import { roofPlates } from "./derive";
import { wallRuns, type WallRun } from "./runs";
import type { Doc, Roof, StoreyId } from "./schema/shapes";

/** Tenths of a millimetre. */
export interface SpanLimits {
  floor: number;
  roof: Record<Roof["form"], number>;
}

export const SPAN_LIMITS: SpanLimits = { floor: 45_000, roof: { gable: 90_000, hip: 90_000, flat: 48_000, shed: 48_000 } };

const STRIP_SPACING = 2_500;
const MIN_GAP_OVERLAP = 3_000;
const MIN_SPAN_WALL = 10_000;
const MAX_SPAN_WALLS_PER_STOREY = 12;
const FLOOR_JOIN = 4_000;
const BEAM_END_REACH = 4_000;
const STACK_TOLERANCE = 1_500;
const STACK_MIN_OVERLAP = 6_000;

type Axis = "x" | "y";
type Interval = [number, number];
const alongOf = (p: P, axis: Axis): number => (axis === "x" ? p.x : p.y);
const acrossOf = (p: P, axis: Axis): number => (axis === "x" ? p.y : p.x);
const pointAt = (along: number, across: number, axis: Axis): P => (axis === "x" ? { x: along, y: across } : { x: across, y: along }) as P;

interface Support {
  a: P;
  b: P;
  half: number;
  reach: number;
}

interface Loaded {
  load: "floor" | "roof";
  limit: number;
  intervals: Interval[];
}

export interface RegionSpan {
  axis: Axis;
  span: number;
  limit: number;
  load: "floor" | "roof";
  from: P;
  to: P;
  /** How far over its limit the region runs, summed over the strips in the joist direction (0 when legal). */
  overrun: number;
}

export interface FloorSpan extends RegionSpan {
  space: string;
  storey: StoreyId;
  ok: boolean;
}
export interface RoofSpan extends RegionSpan {
  roof: string;
  storey: StoreyId;
  ok: boolean;
}

function crossings(supports: readonly Support[], axis: Axis, across: number): { at: number; half: number }[] {
  const found: { at: number; half: number }[] = [];
  for (const s of supports) {
    const ua = alongOf(s.a, axis);
    const ub = alongOf(s.b, axis);
    const va = acrossOf(s.a, axis);
    const vb = acrossOf(s.b, axis);
    const dv = vb - va;
    if (Math.abs(dv) < 1e-6) continue;
    const slack = s.half + s.reach;
    if (across < Math.min(va, vb) - slack || across > Math.max(va, vb) + slack) continue;
    const t = Math.min(1, Math.max(0, (across - va) / dv));
    const len = Math.hypot(ub - ua, dv);
    const half = Math.min(s.half * (len / Math.abs(dv)), s.half * 4);
    found.push({ at: ua + t * (ub - ua), half });
  }
  return found.sort((p, q) => p.at - q.at);
}

/** Stretches of the strip at `across` inside the rings (the first is the outline, the rest are holes: counted by parity). */
function intervalsInside(rings: readonly (readonly P[])[], axis: Axis, across: number): Interval[] {
  const hits: number[] = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i += 1) {
      const p = ring[i]!;
      const q = ring[(i + 1) % ring.length]!;
      const vp = acrossOf(p, axis);
      const vq = acrossOf(q, axis);
      if (vp <= across === vq <= across) continue;
      const t = (across - vp) / (vq - vp);
      hits.push(alongOf(p, axis) + t * (alongOf(q, axis) - alongOf(p, axis)));
    }
  }
  hits.sort((a, b) => a - b);
  const out: Interval[] = [];
  for (let i = 0; i + 1 < hits.length; i += 2) out.push([hits[i]!, hits[i + 1]!]);
  return out;
}

function mergeIntervals(intervals: Interval[], gap = 0): Interval[] {
  const sorted = intervals.filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0]);
  const out: Interval[] = [];
  for (const iv of sorted) {
    const last = out[out.length - 1];
    if (last && iv[0] <= last[1] + gap) last[1] = Math.max(last[1], iv[1]);
    else out.push([iv[0], iv[1]]);
  }
  return out;
}

function subtractIntervals(base: Interval, holes: Interval[]): Interval[] {
  const out: Interval[] = [];
  let cursor = base[0];
  for (const [a, b] of mergeIntervals(holes)) {
    if (b <= cursor) continue;
    if (a >= base[1]) break;
    if (a > cursor) out.push([cursor, a]);
    cursor = Math.max(cursor, b);
  }
  if (cursor < base[1]) out.push([cursor, base[1]]);
  return out;
}

function bounds(points: readonly P[]): { min: P; max: P } | null {
  if (points.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { min: { x: x0, y: y0 } as P, max: { x: x1, y: y1 } as P };
}

function spanOfRegion(rings: readonly (readonly P[])[], supports: readonly Support[], loadedAt: (axis: Axis, across: number) => Loaded | null): RegionSpan | null {
  const box = bounds(rings[0] ?? []);
  if (!box || (rings[0]?.length ?? 0) < 3) return null;
  let best: RegionSpan | null = null;
  let bestRatio = Infinity;
  for (const axis of ["x", "y"] as const) {
    const lo = acrossOf(box.min, axis);
    const hi = acrossOf(box.max, axis);
    const strips = Math.min(60, Math.max(3, Math.ceil((hi - lo) / STRIP_SPACING)));
    let worst: RegionSpan | null = null;
    let worstRatio = -1;
    let overrun = 0;
    for (let k = 0; k < strips; k += 1) {
      const across = lo + ((k + 0.5) / strips) * (hi - lo);
      const loaded = loadedAt(axis, across);
      if (!loaded) continue;
      const cuts = crossings(supports, axis, across);
      const marks: { at: number; half: number; open: boolean }[] = [{ at: -Infinity, half: 0, open: true }, ...cuts.map((c) => ({ ...c, open: false })), { at: Infinity, half: 0, open: true }];
      for (const [s, e] of intervalsInside(rings, axis, across)) {
        for (const [ls, le] of loaded.intervals) {
          for (let m = 0; m + 1 < marks.length; m += 1) {
            const left = marks[m]!;
            const right = marks[m + 1]!;
            const overlapStart = Math.max(left.at, s, ls);
            const overlapEnd = Math.min(right.at, e, le);
            if (overlapEnd - overlapStart < MIN_GAP_OVERLAP) continue;
            const start = Math.max(left.open ? -Infinity : left.at + left.half, ls);
            const end = Math.min(right.open ? Infinity : right.at - right.half, le);
            const span = Math.max(0, end - start);
            const ratio = span / loaded.limit;
            if (span > loaded.limit) overrun += span - loaded.limit;
            if (ratio > worstRatio) {
              worstRatio = ratio;
              worst = { axis, span, limit: loaded.limit, load: loaded.load, from: pointAt(start, across, axis), to: pointAt(end, across, axis), overrun: 0 };
            }
          }
        }
      }
    }
    if (worst) worst.overrun = overrun;
    if (worst && worstRatio < bestRatio) {
      best = worst;
      bestRatio = worstRatio;
    }
  }
  return best;
}

// ---- What there is on a storey ---------------------------------------------------------------------------------------------

/** The storeys from the lowest floor up. */
function storeysUp(doc: Doc): StoreyId[] {
  return Object.values(doc.storeys)
    .sort((a, b) => (doc.datums[a.floor]?.elevation ?? 0) - (doc.datums[b.floor]?.elevation ?? 0) || (a.id < b.id ? -1 : 1))
    .map((s) => s.id);
}

interface RoomOf {
  space: string;
  use: string;
  rings: P[][];
}

class Context {
  readonly order: StoreyId[];
  readonly runs;
  private roomCache = new Map<string, RoomOf[]>();
  /**
   * What a strip carries depends on what is above it and on nothing that is tried for a support, and the search for walls that must bear tries every candidate wall against the same strips: each
   * strip is worked out once (`axis` and `across` name it), and the answer is the same object every time.
   */
  private loadCache = new Map<unknown, (axis: Axis, across: number) => Loaded | null>();
  loadedOnce(key: unknown, make: () => (axis: Axis, across: number) => Loaded | null): (axis: Axis, across: number) => Loaded | null {
    let f = this.loadCache.get(key);
    if (!f) {
      const inner = make();
      const seen = new Map<string, Loaded | null>();
      f = (axis, across) => {
        const k = `${axis}${across}`;
        if (seen.has(k)) return seen.get(k)!;
        const v = inner(axis, across);
        seen.set(k, v);
        return v;
      };
      this.loadCache.set(key, f);
    }
    return f;
  }
  private plateCache = new Map<string, { roof: string; form: Roof["form"]; rings: P[][] }[]>();
  constructor(readonly doc: Doc, readonly limits: SpanLimits) {
    this.order = storeysUp(doc);
    this.runs = wallRuns(doc);
  }
  rooms(storey: StoreyId): RoomOf[] {
    const hit = this.roomCache.get(storey);
    if (hit) return hit;
    const faces = facesOf(this.doc, storey).faces;
    const out: RoomOf[] = [];
    for (const s of Object.values(this.doc.spaces).sort((a, b) => (a.id < b.id ? -1 : 1))) {
      if (s.storey !== storey) continue;
      const face = faces.find((f) => inFace(f, s.anchor));
      if (!face) continue;
      const net = netOutline(this.doc, face) ?? face.outline;
      const inner = netHoles(this.doc, face) ?? face.holes.map((h) => h.outline);
      out.push({ space: s.id, use: s.use, rings: [net, ...inner] });
    }
    this.roomCache.set(storey, out);
    return out;
  }
  plates(storey: StoreyId): { roof: string; form: Roof["form"]; rings: P[][] }[] {
    const hit = this.plateCache.get(storey);
    if (hit) return hit;
    const out: { roof: string; form: Roof["form"]; rings: P[][] }[] = [];
    for (const r of Object.values(this.doc.roofs).sort((a, b) => (a.id < b.id ? -1 : 1))) {
      if (r.storey !== storey) continue;
      for (const plate of roofPlates(this.doc, r)) out.push({ roof: r.id, form: r.form, rings: [plate.outer, ...plate.holes] });
    }
    this.plateCache.set(storey, out);
    return out;
  }
  runsOn(storey: StoreyId): WallRun[] {
    return [...this.runs.runs.values()].filter((r) => r.storey === storey);
  }
  hasContent(storey: StoreyId): boolean {
    return this.runsOn(storey).length > 0 || this.rooms(storey).length > 0 || this.plates(storey).length > 0;
  }
  /** The next storey up, if it has anything on it. */
  above(storey: StoreyId): StoreyId | undefined {
    const next = this.order[this.order.indexOf(storey) + 1];
    return next && this.hasContent(next) ? next : undefined;
  }
  carriesSomething(storey: StoreyId): boolean {
    return this.above(storey) !== undefined || this.plates(storey).length > 0;
  }
  /**
   * Does the wall reach what the floor or roof above rests on? A full wall as tall as its storey (to its top datum, within 10 mm): a wall of its own lower height, a half wall, a counter or a
   * guard carries nothing that is above its head (the review of PR #112: a 1 m wall under a roof at 2.7 m made the roof's span pass with a 1.7 m gap).
   */
  reaches(wallId: string): boolean {
    const w = this.doc.walls[wallId];
    const s = w && this.doc.storeys[w.storey];
    if (!w || !s || w.role.kind !== "wall") return false;
    if (w.height === undefined) return true;
    const tall = (this.doc.datums[s.top]?.elevation ?? 0) - (this.doc.datums[s.floor]?.elevation ?? 0);
    return w.height >= tall - 100;
  }
  supports(storey: StoreyId, bearing: ReadonlySet<string>): Support[] {
    const out: Support[] = [];
    for (const r of this.runsOn(storey)) {
      if (!r.pieces.some((p) => bearing.has(p.id)) || !this.reaches(r.id)) continue;
      out.push({ a: this.doc.nodes[r.a]!.at, b: this.doc.nodes[r.b]!.at, half: (this.doc.wallTypes[this.doc.walls[r.id]!.type]?.thickness ?? 0) / 2, reach: 0 });
    }
    for (const b of Object.values(this.doc.beams)) if (b.storey === storey) out.push({ a: b.a, b: b.b, half: b.width / 2, reach: BEAM_END_REACH });
    return out;
  }
  floorAbove(upper: StoreyId): (axis: Axis, across: number) => Loaded | null {
    return this.loadedOnce(`floor:${upper}`, () => this.floorAboveOf(upper));
  }
  private floorAboveOf(upper: StoreyId): (axis: Axis, across: number) => Loaded | null {
    const rooms = this.rooms(upper);
    const solid = rooms.filter((r) => r.use !== "stair" && r.use !== "elevator");
    const openings = rooms.filter((r) => r.use === "stair" || r.use === "elevator");
    const envelope = bounds(this.runsOn(upper).flatMap((r) => [this.doc.nodes[r.a]!.at, this.doc.nodes[r.b]!.at]));
    return (axis, across) => {
      let floor: Interval[];
      if (rooms.length > 0) floor = mergeIntervals(solid.flatMap((r) => intervalsInside(r.rings, axis, across)), FLOOR_JOIN);
      else if (envelope && across >= acrossOf(envelope.min, axis) && across <= acrossOf(envelope.max, axis)) floor = [[alongOf(envelope.min, axis), alongOf(envelope.max, axis)]];
      else return null;
      const holes = openings.flatMap((r) => intervalsInside(r.rings, axis, across));
      const intervals = floor.flatMap((iv) => subtractIntervals(iv, holes));
      return intervals.length > 0 ? { load: "floor", limit: this.limits.floor, intervals } : null;
    };
  }
}

function floorSpansOn(ctx: Context, storey: StoreyId, bearing: ReadonlySet<string>): FloorSpan[] {
  const upper = ctx.above(storey);
  if (!upper) return [];
  const supports = ctx.supports(storey, bearing);
  const loaded = ctx.floorAbove(upper);
  const out: FloorSpan[] = [];
  for (const room of ctx.rooms(storey)) {
    const span = spanOfRegion(room.rings, supports, loaded);
    if (span) out.push({ ...span, space: room.space, storey, ok: span.span <= span.limit });
  }
  return out;
}

function roofSpansOn(ctx: Context, storey: StoreyId, bearing: ReadonlySet<string>): RoofSpan[] {
  const supports = ctx.supports(storey, bearing);
  const out: RoofSpan[] = [];
  for (const plate of ctx.plates(storey)) {
    const limit = ctx.limits.roof[plate.form];
    const span = spanOfRegion(plate.rings, supports, ctx.loadedOnce(plate, () => (axis, across) => ({ load: "roof", limit, intervals: intervalsInside(plate.rings, axis, across) })));
    if (span) out.push({ ...span, roof: plate.roof, storey, ok: span.span <= span.limit });
  }
  return out;
}

const excess = (ctx: Context, storey: StoreyId, bearing: ReadonlySet<string>): number =>
  floorSpansOn(ctx, storey, bearing).reduce((s, x) => s + x.overrun, 0) + roofSpansOn(ctx, storey, bearing).reduce((s, x) => s + x.overrun, 0);

/** Every room's floor span on every storey that carries a floor, and every roof's span, given what bears. */
export function spans(doc: Doc, bearing: ReadonlySet<string>, limits: SpanLimits = SPAN_LIMITS): { floors: FloorSpan[]; roofs: RoofSpan[] } {
  const ctx = new Context(doc, limits);
  return { floors: ctx.order.flatMap((s) => floorSpansOn(ctx, s, bearing)), roofs: ctx.order.flatMap((s) => roofSpansOn(ctx, s, bearing)) };
}

// ---- Which walls the spans promote ----------------------------------------------------------------------------------------

/** Does the wall run `over` stand over enough of the run `under`, in line with it? (Today's `wallUnder`.) */
function runUnder(doc: Doc, under: WallRun, over: WallRun): boolean {
  const ua = doc.nodes[under.a]!.at;
  const ub = doc.nodes[under.b]!.at;
  const oa = doc.nodes[over.a]!.at;
  const ob = doc.nodes[over.b]!.at;
  const dx = ub.x - ua.x;
  const dy = ub.y - ua.y;
  const len = Math.hypot(dx, dy);
  const ox = ob.x - oa.x;
  const oy = ob.y - oa.y;
  const olen = Math.hypot(ox, oy);
  if (len < 10 || olen < 10) return false;
  if (Math.abs(dx * oy - dy * ox) / (len * olen) > 0.17) return false;
  const reach = (doc.wallTypes[doc.walls[under.id]!.type]?.thickness ?? 0) / 2 + STACK_TOLERANCE;
  const along = (p: P): number => ((p.x - ua.x) * dx + (p.y - ua.y) * dy) / len;
  const off = (p: P): number => Math.abs((p.x - ua.x) * dy - (p.y - ua.y) * dx) / len;
  if (off(oa) > reach || off(ob) > reach) return false;
  const lo = Math.max(0, Math.min(along(oa), along(ob)));
  const hi = Math.min(len, Math.max(along(oa), along(ob)));
  return hi - lo >= Math.min(STACK_MIN_OVERLAP, olen, len);
}

function solidFraction(doc: Doc, run: WallRun): number {
  const length = run.length;
  if (length < 10) return 0;
  const pieces = new Map(run.pieces.map((p) => [p.id as string, p]));
  let open = 0;
  for (const o of Object.values(doc.openings)) if (pieces.has(o.wall)) open += Math.min(o.to - o.from, length);
  return Math.max(0, 1 - open / length);
}

/**
 * The walls the spans of the house promote, given what already bears (`bearing`, piece ids) and which walls are outside: the pieces of every promoted run, found by working down from the
 * roof, storey by storey. `settle` is called after each storey's promotions, with the walls so far, and returns the walls with what now stands on them added: a wall promoted on an upper
 * storey is a load for the one below.
 */
export function spanWalls(doc: Doc, bearing: ReadonlySet<string>, outside: ReadonlySet<string>, settle: (bearing: Set<string>) => Set<string>, limits: SpanLimits = SPAN_LIMITS): Set<string> {
  const ctx = new Context(doc, limits);
  let now = new Set<string>(bearing);
  for (let level = ctx.order.length - 1; level >= 0; level -= 1) {
    const storey = ctx.order[level]!;
    if (!ctx.carriesSomething(storey)) continue;
    now = settle(now);
    const below = ctx.order[level - 1];
    const candidates = ctx.runsOn(storey).filter((r) => {
      if (!ctx.reaches(r.id) || r.pieces.some((p) => now.has(p.id) || outside.has(p.id)) || r.length < MIN_SPAN_WALL) return false;
      if (!below) return true;
      // on an upper storey a wall can only carry if something can hold it up
      const a = doc.nodes[r.a]!.at;
      const b = doc.nodes[r.b]!.at;
      return (
        ctx.runsOn(below).some((u) => runUnder(doc, u, r)) ||
        Object.values(doc.beams).some((q) => q.storey === below && projectOnSegment(a, q.a, q.b).distance <= STACK_TOLERANCE * 2 && projectOnSegment(b, q.a, q.b).distance <= STACK_TOLERANCE * 2)
      );
    });
    if (candidates.length === 0) continue;
    let over = excess(ctx, storey, now);
    for (let step = 0; step < MAX_SPAN_WALLS_PER_STOREY && over > 0; step += 1) {
      let best: { run: WallRun; over: number; score: number } | null = null;
      for (const run of candidates) {
        if (run.pieces.every((p) => now.has(p.id))) continue;
        const trial = new Set(now);
        for (const p of run.pieces) trial.add(p.id);
        const next = excess(ctx, storey, trial);
        const gain = over - next;
        if (gain <= 0) continue;
        const score = gain * (0.4 + 0.6 * solidFraction(doc, run));
        if (!best || score > best.score || (score === best.score && run.id < best.run.id)) best = { run, over: next, score };
      }
      if (!best) break;
      for (const p of best.run.pieces) now.add(p.id);
      over = best.over;
    }
  }
  return new Set([...now].filter((id) => !bearing.has(id)));
}

