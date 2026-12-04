import type { Point2 } from "./points";

/**
 * Stair planning math shared by the 2D plan arrow, the 3D flight builder,
 * and the fit check. React-free: millimetres in, millimetres out.
 *
 * The plan only carries a `stair` room polygon, the storey height, and the
 * doors around it. This turns that into steps a person can actually climb
 * (riser <= 190 mm, going >= 255 mm, the Code's least) with floor to step on and off:
 * - straight flight with a landing at the foot and at the top, hugging one
 *   long wall so the rest of a wide room stays a walkway;
 * - switchback (lower flight + square landing + upper flight back) when the
 *   room is wide enough for two flights side by side but too short for one
 *   run with its landings.
 *
 * When no layout meets the Code, the planner still draws the one that sits best in the room (a turn of two narrower flights, ahead of a straight
 * flight with next to no floor at its ends), and marks it `fits: false`; `arch.stair.fit` and the ledger report the failure.
 *
 * Every layout is tried in all four orientations; doors pick the one where
 * each door opens onto a landing instead of onto the steps or into the
 * stairwell.
 *
 * Local frame: u runs from the foot end along the long axis, v across it.
 * `flipU` / `flipV` mirror that frame onto the plan (see stairLocalToPlan).
 */

export interface StairPlan {
  kind: "straight" | "switchback";
  /** Total risers from this floor to the next. */
  risers: number;
  riserMm: number;
  goingMm: number;
  /** Long axis of the room (run direction), millimetres. */
  runLenMm: number;
  /** Short axis of the room, millimetres. */
  widthMm: number;
  /** True when the run follows plan +x; otherwise it follows plan +y. */
  alongX: boolean;
  /** Mirror local u (foot end at the high side of the run axis). */
  flipU: boolean;
  /** Mirror local v (flight against the high side of the width axis). */
  flipV: boolean;
  /** Room bounds in plan millimetres (50 mm inset at each edge). */
  x0: number;
  y0: number;
  /** Single-flight width (straight) or one side of the switchback. */
  flightWidthMm: number;
  /** Local u of the first riser: the floor before it is the foot landing. */
  footMm: number;
  /** Switchback only: risers in the lower / upper flight. */
  n1: number;
  n2: number;
  /** Switchback only: landing depth at the turn end. */
  landingDepthMm: number;
  /**
   * Straight: local u of the top nosing; the floor past it is the top
   * landing. Switchback: depth of the arrival platform at the low end.
   */
  arrivalMm: number;
  /** Landings deep enough and steps code-sized: a flight people can use. */
  fits: boolean;
  /** Doors that open onto the steps or into the stairwell. */
  blockedDoors: number;
}

/** Door centres around the stair room, per floor the flight connects. */
interface StairDoorHints {
  /** Doors on the floor the flight starts from. */
  lower?: readonly Point2[];
  /** Doors on the floor the flight arrives at. */
  upper?: readonly Point2[];
}

/**
 * Step dimensions are held to the National Building Code – 2023 Alberta Edition, Part 9, for stairs in a single dwelling unit (private stairs):
 * Table 9.8.4.1. (page 9-23) a rise of 125 to 200 mm, Table 9.8.4.2. (page 9-23) a run of 255 to 355 mm, and Sentence 9.8.2.1.(4) (page 9-21) a
 * width of at least 860 mm for AT LEAST ONE stair between each pair of floors. The planner sees one stair room at a time, so it holds each flight
 * to the 860 mm: a conservative reading. (The ledger applies the Code's own: a second, wide stair between the same floors satisfies it.) The planner
 * keeps its own tighter riser limit of 190 mm; its going may not go below the Code's 255 mm.
 */
export const STAIR_MAX_RISER_MM = 190;
export const STAIR_MIN_RISER_MM = 125;
export const STAIR_MIN_GOING_MM = 255;
export const STAIR_RAIL_HEIGHT_MM = 900;
export const STAIR_MIN_WIDTH_MM = 860;
/** Clear floor in front of the first riser and past the top nosing. */
export const STAIR_MIN_LANDING_MM = 900;
const STAIR_COMFORT_GOING_MM = 280;
const STAIR_MAX_GOING_MM = 300;
/** Width a straight flight takes when the room has space to spare. */
const STAIR_FLIGHT_WIDTH_MM = 1000;
/** Strip left beside a flight that still reads as a walkway. */
const STAIR_PASSAGE_MM = 700;
/**
 * Switchback landings are allowed a little shallower: the floor under the
 * arrival platform sits right beside the foot and widens the approach.
 */
export const SWITCHBACK_MIN_FOOT_MM = 500;
export const SWITCHBACK_MIN_ARRIVAL_MM = 750;
/** Clear height a person needs to walk under an upper flight. */
export const STAIR_HEADROOM_MM = 2300;

/** Gap between the two flights of a turn, and the clearance the planner keeps at the walls on each side (50 mm a side). */
const SWITCHBACK_GAP_MM = 100;
const ROOM_INSET_MM = 100;

/** Narrowest stair room that holds a turn of two flights of the Code's least width: 2 x 860 + 100 gap + 100 inset = 1 920 mm. */
export const SWITCHBACK_MIN_ROOM_WIDTH_MM = 2 * STAIR_MIN_WIDTH_MM + SWITCHBACK_GAP_MM + ROOM_INSET_MM;

type Layout = Omit<StairPlan, "blockedDoors">;

export function planStair(
  polygon: readonly Point2[],
  riseMm: number,
  doors: StairDoorHints = {},
): StairPlan | null {
  if (polygon.length < 3 || riseMm < 400) return null;
  const xs = polygon.map((p) => p.x);
  const ys = polygon.map((p) => p.y);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const w = x1 - x0;
  const d = y1 - y0;
  if (w < 800 || d < 800) return null;
  const alongX = w >= d;
  const runLenMm = Math.max(w, d) - 100; // 50 mm inset at each end
  const widthMm = Math.min(w, d) - 100;
  if (runLenMm < 900 || widthMm < STAIR_MIN_WIDTH_MM - 60) return null;

  const risers = Math.max(2, Math.ceil(riseMm / STAIR_MAX_RISER_MM));
  const riserMm = riseMm / risers;
  const base = { risers, riserMm, runLenMm, widthMm, alongX, x0: x0 + 50, y0: y0 + 50 };

  let best: { plan: StairPlan; rank: number[] } | null = null;
  for (const flipU of [false, true]) {
    for (const flipV of [false, true]) {
      const oriented = { ...base, flipU, flipV };
      for (const layout of [straightLayout(oriented), switchbackLayout(oriented)]) {
        if (!layout) continue;
        const scored = scoreLayout(layout, doors);
        if (!best || isBetter(scored.rank, best.rank)) best = scored;
      }
    }
  }
  return best?.plan ?? null;
}

type Oriented = Pick<
  StairPlan,
  "risers" | "riserMm" | "runLenMm" | "widthMm" | "alongX" | "x0" | "y0" | "flipU" | "flipV"
>;

function straightLayout(o: Oriented): Layout {
  // Narrow rooms: the flight takes the whole width between the walls. Wide
  // rooms: a comfortable flight against one wall, the rest a walkway.
  const flightWidthMm =
    o.widthMm - STAIR_FLIGHT_WIDTH_MM >= STAIR_PASSAGE_MM ? STAIR_FLIGHT_WIDTH_MM : o.widthMm;
  const goings = o.risers - 1;
  let goingMm = Math.min(
    STAIR_COMFORT_GOING_MM,
    Math.max(STAIR_MIN_GOING_MM, (o.runLenMm - 2 * STAIR_MIN_LANDING_MM) / goings),
  );
  // Best effort when the room is too short: squeeze the goings (validation
  // warns via arch.stair.fit so the plan can be fixed properly).
  if (goings * goingMm > o.runLenMm) goingMm = Math.max(200, o.runLenMm / goings);
  const runMm = goings * goingMm;
  // Spare length splits between the two landings.
  const footMm = Math.max(0, (o.runLenMm - runMm) / 2);
  const arrivalMm = footMm + runMm;
  const topMm = o.runLenMm - arrivalMm;
  return {
    ...o,
    kind: "straight",
    goingMm,
    flightWidthMm,
    footMm,
    n1: o.risers,
    n2: 0,
    landingDepthMm: 0,
    arrivalMm,
    fits:
      goingMm >= STAIR_MIN_GOING_MM &&
      flightWidthMm >= STAIR_MIN_WIDTH_MM &&
      o.riserMm >= STAIR_MIN_RISER_MM &&
      o.riserMm <= STAIR_MAX_RISER_MM + 10 &&
      footMm >= STAIR_MIN_LANDING_MM - 1 &&
      topMm >= STAIR_MIN_LANDING_MM - 1,
  };
}

function switchbackLayout(o: Oriented): Layout | null {
  // Two flights side by side with a 100 mm gap. A pair narrower than the Code's 860 mm is still drawn when it fits the room (down to a usable
  // 700 mm), but it never "fits": the finding and the ledger say so, and the room is drawn as a turn instead of a flight through the end wall.
  const flightWidthMm = (o.widthMm - SWITCHBACK_GAP_MM) / 2;
  if (flightWidthMm < 700 || o.risers < 4) return null;
  const landingDepthMm = Math.max(800, flightWidthMm);
  const landU = o.runLenMm - landingDepthMm;
  if (landU < 900) return null;
  // Lower flight ends at the turn landing, so its foot sits wherever its
  // goings run out; the upper flight comes back and leaves an arrival
  // platform at the low end. Pick the split and going that give both ends
  // the most floor.
  let best: { layout: Layout; quality: number } | null = null;
  for (let goingMm = STAIR_MIN_GOING_MM; goingMm <= STAIR_MAX_GOING_MM; goingMm += 5) {
    for (let n1 = 2; n1 <= o.risers - 2; n1 += 1) {
      const n2 = o.risers - n1;
      const footMm = landU - (n1 - 1) * goingMm;
      const arrivalMm = landU - (n2 - 1) * goingMm;
      if (footMm < 0 || arrivalMm < 600) continue;
      const fits =
        footMm >= SWITCHBACK_MIN_FOOT_MM &&
        arrivalMm >= SWITCHBACK_MIN_ARRIVAL_MM &&
        flightWidthMm >= STAIR_MIN_WIDTH_MM &&
        o.riserMm >= STAIR_MIN_RISER_MM &&
        o.riserMm <= STAIR_MAX_RISER_MM + 10;
      // A split people can use beats any that leaves one end too shallow.
      const quality =
        (fits ? 1e6 : 0) +
        Math.min(footMm, STAIR_MIN_LANDING_MM) +
        Math.min(arrivalMm, STAIR_MIN_LANDING_MM) -
        2 * Math.abs(goingMm - STAIR_COMFORT_GOING_MM);
      if (best && quality <= best.quality) continue;
      best = {
        quality,
        layout: {
          ...o,
          kind: "switchback",
          goingMm,
          flightWidthMm,
          footMm,
          n1,
          n2,
          landingDepthMm,
          arrivalMm,
          fits,
        },
      };
    }
  }
  return best?.layout ?? null;
}

/**
 * Rank a layout: fewest doors onto steps or into the well first, then a
 * flight that fits, then the deepest landings with doors close to them.
 */
function scoreLayout(layout: Layout, doors: StairDoorHints): { plan: StairPlan; rank: number[] } {
  const inward = (p: Point2) => doorLandingPoint(layout, p);
  const lower = (doors.lower ?? []).map(inward);
  const upper = (doors.upper ?? []).map(inward);
  const blockedDoors =
    lower.filter((p) => !lowerFloorFree(layout, p)).length +
    upper.filter((p) => !upperFloorFree(layout, p)).length;
  const topMm =
    layout.kind === "straight" ? layout.runLenMm - layout.arrivalMm : layout.arrivalMm;
  // Walk from each door to the landing it serves.
  const footCentre = layout.footMm / 2;
  const arrivalCentre =
    layout.kind === "straight" ? (layout.arrivalMm + layout.runLenMm) / 2 : layout.arrivalMm / 2;
  const walkMm =
    lower.reduce((sum, p) => sum + Math.abs(p.x - footCentre), 0) +
    upper.reduce((sum, p) => sum + Math.abs(p.x - arrivalCentre), 0);
  const usable = layout.goingMm >= STAIR_MIN_GOING_MM - 1e-6 && layout.footMm >= 300 && topMm >= 300;
  const quality =
    Math.min(layout.footMm, STAIR_MIN_LANDING_MM) +
    Math.min(topMm, STAIR_MIN_LANDING_MM) -
    2 * Math.abs(layout.goingMm - STAIR_COMFORT_GOING_MM) -
    0.1 * walkMm +
    (layout.kind === "straight" ? 100 : 0);
  return {
    plan: { ...layout, blockedDoors },
    // A layout that meets the Code comes first. Among those that do not, one a person could really use (goings of at least the Code's 255 mm and
    // floor at both ends) comes ahead of a squeezed straight flight with next to no landing.
    rank: [-blockedDoors, layout.fits ? 1 : 0, usable ? 1 : 0, quality],
  };
}

function isBetter(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]! > b[i]! + 1e-6) return true;
    if (a[i]! < b[i]! - 1e-6) return false;
  }
  return false;
}

/**
 * Local (x = u, y = v) point 300 mm inside the room from a door centre on
 * its boundary: where someone stands right after walking through.
 */
function doorLandingPoint(layout: Layout, p: Point2): Point2 {
  const local = stairPlanToLocal(layout, p);
  const edges = [
    { d: Math.abs(local.x), at: { x: 300, y: local.y } },
    { d: Math.abs(layout.runLenMm - local.x), at: { x: layout.runLenMm - 300, y: local.y } },
    { d: Math.abs(local.y), at: { x: local.x, y: 300 } },
    { d: Math.abs(layout.widthMm - local.y), at: { x: local.x, y: layout.widthMm - 300 } },
  ];
  edges.sort((a, b) => a.d - b.d);
  const at = edges[0]!.at;
  return {
    x: Math.min(layout.runLenMm, Math.max(0, at.x)),
    y: Math.min(layout.widthMm, Math.max(0, at.y)),
  };
}

/** Lower floor a person can stand on: not on the steps, not under them. */
function lowerFloorFree(layout: Layout, p: Point2): boolean {
  if (p.x < layout.footMm) return true;
  if (layout.kind === "straight") return p.x >= layout.arrivalMm || p.y >= layout.flightWidthMm;
  // Switchback: beside the foot, under the arrival platform and the top of
  // the upper flight while there is still headroom.
  const vUpper = layout.widthMm - layout.flightWidthMm;
  const clearTreads = Math.max(0, Math.floor((layout.risers * layout.riserMm - STAIR_HEADROOM_MM) / layout.riserMm) - 1);
  return p.y >= vUpper - 100 && p.x < layout.arrivalMm + clearTreads * layout.goingMm;
}

/** Upper floor a person can stand on: outside the stairwell. */
function upperFloorFree(layout: Layout, p: Point2): boolean {
  if (layout.kind === "switchback") return p.x < layout.arrivalMm;
  return p.x <= layout.footMm || p.x >= layout.arrivalMm || p.y >= layout.flightWidthMm;
}

/** Plan-millimetre rect of the stairwell opening cut in the floor above. */
export function stairwellOpeningMm(plan: StairPlan): { x0: number; x1: number; y0: number; y1: number } | null {
  if (plan.kind === "straight") {
    // Open well over the flight only; the foot landing, the top landing and
    // any walkway beside the flight stay solid floor upstairs.
    if (plan.arrivalMm - plan.footMm < 400) return null;
    return localRectToPlan(plan, plan.footMm, Math.min(plan.arrivalMm, plan.runLenMm), 0, plan.flightWidthMm);
  }
  // Switchback: the whole bay is open well and the arrival platform (built
  // in 3D) is its only floor — a smaller hole would double-cover the slab.
  return localRectToPlan(plan, 0, plan.runLenMm, 0, plan.widthMm);
}

function localRectToPlan(
  plan: StairPlan,
  u0: number,
  u1: number,
  v0: number,
  v1: number,
): { x0: number; x1: number; y0: number; y1: number } {
  const a = stairLocalToPlan(plan, u0, v0);
  const b = stairLocalToPlan(plan, u1, v1);
  return { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), y0: Math.min(a.y, b.y), y1: Math.max(a.y, b.y) };
}

/** Local (u = run, v = width) → plan millimetres, honouring axis and mirroring. */
export function stairLocalToPlan(
  plan: Pick<StairPlan, "alongX" | "flipU" | "flipV" | "runLenMm" | "widthMm" | "x0" | "y0">,
  uMm: number,
  vMm: number,
): { x: number; y: number } {
  const u = plan.flipU ? plan.runLenMm - uMm : uMm;
  const v = plan.flipV ? plan.widthMm - vMm : vMm;
  return plan.alongX ? { x: plan.x0 + u, y: plan.y0 + v } : { x: plan.x0 + v, y: plan.y0 + u };
}

/** Plan millimetres → local (x = u, y = v); inverse of stairLocalToPlan. */
export function stairPlanToLocal(
  plan: Pick<StairPlan, "alongX" | "flipU" | "flipV" | "runLenMm" | "widthMm" | "x0" | "y0">,
  p: Point2,
): Point2 {
  const u = plan.alongX ? p.x - plan.x0 : p.y - plan.y0;
  const v = plan.alongX ? p.y - plan.y0 : p.x - plan.x0;
  return { x: plan.flipU ? plan.runLenMm - u : u, y: plan.flipV ? plan.widthMm - v : v };
}

/** How far from a guard line a flight's first riser may sit and still count as starting there. */
const GUARD_ENTRY_REACH_MM = 200;

/**
 * Pieces of a stairwell guard that runs across the run (constant local `u`,
 * from `v0` to `v1`) once every flight starting on that floor has its way in.
 * Stacked stairs start the next flight right at this edge; a rail there
 * would bar the steps.
 */
export function guardSpansClearOf(
  plan: StairPlan,
  u: number,
  v0: number,
  v1: number,
  next: readonly StairPlan[],
): Array<[number, number]> {
  let spans: Array<[number, number]> = [[Math.min(v0, v1), Math.max(v0, v1)]];
  for (const flight of next) {
    const a = stairPlanToLocal(plan, stairLocalToPlan(flight, flight.footMm, 0));
    const b = stairPlanToLocal(plan, stairLocalToPlan(flight, flight.footMm, flight.flightWidthMm));
    if (Math.abs(a.x - u) > GUARD_ENTRY_REACH_MM || Math.abs(b.x - u) > GUARD_ENTRY_REACH_MM) continue;
    const lo = Math.min(a.y, b.y);
    const hi = Math.max(a.y, b.y);
    spans = spans.flatMap(([s0, s1]): Array<[number, number]> => {
      if (hi <= s0 || lo >= s1) return [[s0, s1]];
      return [[s0, lo], [hi, s1]].filter(([p, q]) => q - p > 1) as Array<[number, number]>;
    });
  }
  return spans;
}
