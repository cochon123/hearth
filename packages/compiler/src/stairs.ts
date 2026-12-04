/**
 * Stairs. The document holds a stair as one assembly joining two floors and two rooms (contract 3 of the model); the flights, the landings and the hole in the floor
 * above are made here, from the room, the two floor heights and the doors round it, and are not stored anywhere.
 *
 * The planner is the one idea today's stair planner has, written again on the new grid: fit a straight flight, or a turn of two flights with a landing,
 * in the clear rectangle of the room; try every end the flight can start from; take the layout that fits the rules best, with its feet nearest the doors.
 * In this slice a stair is axis-aligned (the rectangle is the room's bounding box less the inset): a stair in a rotated room is placed in the box round it and
 * says so by not fitting. That is a limit of the slice, listed in the note.
 */
import { DEFAULT_POLICY } from "./policy";
import { area2, clean, locateIn, pt } from "./geom";
import type { Diagnostic, Flight, Landing, Pt, Ring, ResolvedRoom, StairProduct, Stringer, Tread } from "./types";

type Policy = typeof DEFAULT_POLICY;

export interface StairInput {
  id: string;
  lowerStorey: string;
  upperStorey: string;
  lower: number;
  upper: number;
  lowerRoom: ResolvedRoom | undefined;
  upperRoom: ResolvedRoom | undefined;
  /** Where the doors round the room stand (plan points), on the lower and on the upper storey. */
  lowerDoors: Pt[];
  upperDoors: Pt[];
  source: string[];
}

/** The planner's own limits, tenths of a millimetre. They decide only whether the layout `fits`; rules about stairs live in the rules package. */
const MIN_FLIGHT_WIDTH = 8600;
const MIN_LANDING = 9000;
const MIN_RISER = 1250;
const PASSAGE = 9000;

/**
 * The stringers' lumber: sawn boards by nominal size, 38 mm thick, and the least throat the Alberta Building Code (9.8.9.4) allows under a notch, 90 mm. A cut stringer is a board laid along the
 * line of the nosings with a notch cut for every step; what is left under the inside corners, square to the board's edge, is its throat: the depth less a riser's share square to the slope.
 * The board is the smallest of the usual ones that leaves the throat; a flight so steep that none does gets a board as deep as it needs.
 */
const STRINGER_BOARDS = [2860, 3370, 3880];
const STRINGER_THICKNESS = 380;
const MIN_THROAT = 900;

export function stringerFor(riser: number, going: number): Stringer {
  const cut = (riser * going) / Math.hypot(riser, going);
  const depth = STRINGER_BOARDS.find((d) => d - cut >= MIN_THROAT) ?? Math.ceil((cut + MIN_THROAT) / 100) * 100;
  return { depth, thickness: STRINGER_THICKNESS, throat: Math.round(depth - cut) };
}

interface Frame {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  alongX: boolean;
  flipU: boolean;
  flipV: boolean;
  runLen: number;
  width: number;
}

const toPlan = (f: Frame, u: number, v: number): Pt =>
  f.alongX
    ? pt(f.flipU ? f.x1 - u : f.x0 + u, f.flipV ? f.y1 - v : f.y0 + v)
    : pt(f.flipV ? f.x1 - v : f.x0 + v, f.flipU ? f.y1 - u : f.y0 + u);

const toLocal = (f: Frame, p: Pt): { u: number; v: number } =>
  f.alongX ? { u: f.flipU ? f.x1 - p.x : p.x - f.x0, v: f.flipV ? f.y1 - p.y : p.y - f.y0 } : { u: f.flipU ? f.y1 - p.y : p.y - f.y0, v: f.flipV ? f.x1 - p.x : p.x - f.x0 };

const upOf = (f: Frame, sign: 1 | -1): Pt => {
  const du = f.alongX ? (f.flipU ? -1 : 1) : 0;
  const dv = f.alongX ? 0 : f.flipU ? -1 : 1;
  return sign === 1 ? { x: du, y: dv } : { x: -du, y: -dv };
};

function rect(f: Frame, u0: number, u1: number, v0: number, v1: number): Ring {
  const ring = [toPlan(f, u0, v0), toPlan(f, u1, v0), toPlan(f, u1, v1), toPlan(f, u0, v1)];
  return area2(ring) < 0 ? [...ring].reverse() : ring;
}

interface Layout {
  kind: "straight" | "switchback";
  frame: Frame;
  going: number;
  flightWidth: number;
  foot: number;
  /** Where the flights end at the upper floor (the arrival), along the run. */
  arrival: number;
  n1: number;
  n2: number;
  landU: number;
  fits: boolean;
}

export function planStair(input: StairInput, policy: Policy, diagnostics: Diagnostic[]): StairProduct | null {
  const room = input.lowerRoom;
  const rise = input.upper - input.lower;
  if (!room || rise < 4000) {
    diagnostics.push({ code: "stair.unplaced", at: `stairs/${input.id}`, detail: room ? "the floors are less than 400 mm apart" : "its lower room has no floor outline" });
    return null;
  }
  const box = (ring: Ring) => ({ x0: Math.min(...ring.map((p) => p.x)), x1: Math.max(...ring.map((p) => p.x)), y0: Math.min(...ring.map((p) => p.y)), y1: Math.max(...ring.map((p) => p.y)) });
  let b = box(room.ring);
  if (input.upperRoom) {
    const u = box(input.upperRoom.ring);
    b = { x0: Math.max(b.x0, u.x0), x1: Math.min(b.x1, u.x1), y0: Math.max(b.y0, u.y0), y1: Math.min(b.y1, u.y1) };
  }
  const ins = policy.stairInset;
  const x0 = b.x0 + ins;
  const x1 = b.x1 - ins;
  const y0 = b.y0 + ins;
  const y1 = b.y1 - ins;
  const w = x1 - x0;
  const d = y1 - y0;
  if (w < 8000 || d < 8000) {
    diagnostics.push({ code: "stair.unplaced", at: `stairs/${input.id}`, detail: "the room is too small to hold a flight" });
    return null;
  }
  const alongX = w >= d;
  const runLen = Math.max(w, d);
  const width = Math.min(w, d);
  if (runLen < 9000 || width < MIN_FLIGHT_WIDTH - 600) {
    diagnostics.push({ code: "stair.unplaced", at: `stairs/${input.id}`, detail: "the room is too narrow for a flight" });
    return null;
  }
  const risers = Math.max(2, Math.ceil(rise / policy.maxRiser));
  const riser = rise / risers;

  let best: { layout: Layout; rank: number[] } | null = null;
  for (const flipU of [false, true]) {
    for (const flipV of [false, true]) {
      const frame: Frame = { x0, y0, x1, y1, alongX, flipU, flipV, runLen, width };
      for (const layout of [straight(frame, risers, riser, policy), switchback(frame, risers, riser, policy)]) {
        if (!layout) continue;
        const scored = rank(layout, input, riser);
        if (!best || better(scored, best.rank)) best = { layout, rank: scored };
      }
    }
  }
  if (!best) {
    diagnostics.push({ code: "stair.unplaced", at: `stairs/${input.id}`, detail: "no layout fits the room" });
    return null;
  }
  const L = best.layout;
  const f = L.frame;
  const z = (k: number) => Math.round(input.lower + k * riser);
  const flights: Flight[] = [];
  const landings: Landing[] = [];
  const treadsOf = (n: number, fromU: number, dir: 1 | -1, v0: number, v1: number, base: number): Tread[] => {
    const out: Tread[] = [];
    for (let k = 1; k <= n; k++) {
      const a = fromU + dir * (k - 1) * L.going;
      const c = fromU + dir * k * L.going;
      out.push({ ring: rect(f, Math.min(a, c), Math.max(a, c), v0, v1), z: z(base + k) });
    }
    return out;
  };
  let well: Ring | null = null;
  const thr = input.upper - policy.slab - policy.stairHeadroom;
  if (L.kind === "straight") {
    flights.push({ index: 1, risers, up: upOf(f, 1), ring: rect(f, L.foot, L.arrival, 0, L.flightWidth), treads: treadsOf(risers - 1, L.foot, 1, 0, L.flightWidth, 0) });
    let k0 = 1;
    while (k0 <= risers - 1 && input.lower + k0 * riser <= thr) k0++;
    if (k0 <= risers - 1) well = rect(f, L.foot + (k0 - 1) * L.going, L.arrival, 0, L.flightWidth);
  } else {
    const vB = f.width - L.flightWidth;
    flights.push({ index: 1, risers: L.n1, up: upOf(f, 1), ring: rect(f, L.foot, L.landU, 0, L.flightWidth), treads: treadsOf(L.n1 - 1, L.foot, 1, 0, L.flightWidth, 0) });
    landings.push({ index: 1, ring: rect(f, L.landU, f.runLen, 0, f.width), z: z(L.n1) });
    flights.push({ index: 2, risers: L.n2, up: upOf(f, -1), ring: rect(f, L.arrival, L.landU, vB, f.width), treads: treadsOf(L.n2 - 1, L.landU, -1, vB, f.width, L.n1) });
    let k0 = 1;
    while (k0 <= L.n1 - 1 && input.lower + k0 * riser <= thr) k0++;
    const uA = k0 <= L.n1 - 1 ? L.foot + (k0 - 1) * L.going : L.landU;
    const poly = [toPlan(f, uA, 0), toPlan(f, f.runLen, 0), toPlan(f, f.runLen, f.width), toPlan(f, L.arrival, f.width), toPlan(f, L.arrival, vB), toPlan(f, uA, vB)];
    well = clean(area2(poly) < 0 ? [...poly].reverse() : poly);
  }
  if (!L.fits) diagnostics.push({ code: "stair.unfit", at: `stairs/${input.id}`, detail: `${L.kind} layout: going ${Math.round(L.going / 10)} mm, flight ${Math.round(L.flightWidth / 10)} mm wide, risers ${Math.round(riser / 10)} mm` });
  return {
    id: `stairwell/${input.id}`,
    key: `stairwell/${input.id}`,
    source: input.source,
    stair: input.id,
    lowerStorey: input.lowerStorey,
    upperStorey: input.upperStorey,
    lower: input.lower,
    upper: input.upper,
    kind: L.kind,
    risers,
    riser: Math.round(riser),
    going: Math.round(L.going),
    rect: rect(f, 0, f.runLen, 0, f.width),
    flights,
    landings,
    well,
    stringer: stringerFor(riser, L.going),
    fits: L.fits,
  };
}

function straight(f: Frame, risers: number, riser: number, p: Policy): Layout | null {
  const goings = risers - 1;
  const flightWidth = f.width - p.flightWidth >= PASSAGE ? p.flightWidth : f.width;
  let going = Math.min(p.comfortGoing, Math.max(p.minGoing, (f.runLen - 2 * MIN_LANDING) / goings));
  if (goings * going > f.runLen) going = Math.max(2000, f.runLen / goings);
  const run = goings * going;
  const foot = Math.max(0, (f.runLen - run) / 2);
  const arrival = foot + run;
  const top = f.runLen - arrival;
  return { kind: "straight", frame: f, going, flightWidth, foot, arrival, n1: risers, n2: 0, landU: 0, fits: going >= p.minGoing && flightWidth >= MIN_FLIGHT_WIDTH && riser >= MIN_RISER && riser <= p.maxRiser + 100 && foot >= MIN_LANDING - 10 && top >= MIN_LANDING - 10 };
}

function switchback(f: Frame, risers: number, riser: number, p: Policy): Layout | null {
  const flightWidth = (f.width - p.turnGap) / 2;
  if (flightWidth < 7000 || risers < 4) return null;
  const landingDepth = Math.max(8000, flightWidth);
  const landU = f.runLen - landingDepth;
  if (landU < 9000) return null;
  let best: { layout: Layout; quality: number } | null = null;
  for (let going = p.minGoing; going <= 3000; going += 50) {
    for (let n1 = 2; n1 <= risers - 2; n1++) {
      const n2 = risers - n1;
      const foot = landU - (n1 - 1) * going;
      const arrival = landU - (n2 - 1) * going;
      if (foot < 0 || arrival < 6000) continue;
      const fits = foot >= 5000 && arrival >= 7500 && flightWidth >= MIN_FLIGHT_WIDTH && riser >= MIN_RISER && riser <= p.maxRiser + 100;
      const quality = (fits ? 1e6 : 0) + Math.min(foot, MIN_LANDING) + Math.min(arrival, MIN_LANDING) - 2 * Math.abs(going - p.comfortGoing);
      if (best && quality <= best.quality) continue;
      best = { quality, layout: { kind: "switchback", frame: f, going, flightWidth, foot, arrival, n1, n2, landU, fits } };
    }
  }
  return best?.layout ?? null;
}

/** The order of preference: a layout that fits first, one a person could use, deep landings, the feet near the doors, a straight flight over a turn. */
function rank(l: Layout, input: StairInput, riser: number): number[] {
  void riser;
  const f = l.frame;
  const top = l.kind === "straight" ? f.runLen - l.arrival : l.arrival;
  const footCentre = l.foot / 2;
  const arrivalCentre = l.kind === "straight" ? (l.arrival + f.runLen) / 2 : l.arrival / 2;
  const walk =
    input.lowerDoors.reduce((s, p) => s + Math.abs(toLocal(f, p).u - footCentre), 0) +
    input.upperDoors.reduce((s, p) => s + Math.abs(toLocal(f, p).u - arrivalCentre), 0);
  const usable = l.going >= DEFAULT_POLICY.minGoing - 1 && l.foot >= 3000 && top >= 3000;
  const quality = Math.min(l.foot, MIN_LANDING) + Math.min(top, MIN_LANDING) - 2 * Math.abs(l.going - DEFAULT_POLICY.comfortGoing) - 0.1 * walk + (l.kind === "straight" ? 1000 : 0);
  return [l.fits ? 1 : 0, usable ? 1 : 0, quality];
}

function better(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i]! > b[i]! + 1e-6) return true;
    if (a[i]! < b[i]! - 1e-6) return false;
  }
  return false;
}

/** Is the stairwell inside the plate it opens in? Every corner inside or on the edge of the outline, and none inside a hole. */
export function wellInside(well: Ring, outer: Ring, holes: Ring[]): boolean {
  return well.every((p) => {
    const w = locateIn(p, outer, holes);
    return w === "inside" || w === "boundary";
  });
}
