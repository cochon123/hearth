import type { Point2 } from "../geometry/points";
import { pointInPolygon, polygonArea } from "../geometry/polygons";
import { isRoof } from "../model/guards";
import type { RoofElement } from "../model/elements";
import { houseClimate, type ClimatePreset } from "../model/settings";
import type { HouseModel } from "../model/types";

/**
 * Gutters and downpipes, designed by rule of thumb the way the structure is:
 * each roof's rain from its plan area, its slope and the climate's design
 * storm, then the smallest gutter that carries it with a downpipe at least
 * every 12 m of gutter. Concept-stage sizes for a plan to show and a
 * builder to price; the roofer confirms them.
 * Millimetres, litres per second.
 */

/**
 * Short, heavy design storm by climate, mm/h: about a 5-minute storm that
 * comes once in a few years. Tropical downpours are far heavier than cold
 * or temperate rain.
 */
export const DESIGN_RAIN_MM_PER_H: Record<ClimatePreset, number> = {
  cold: 75,
  mixed: 100,
  "hot-dry": 100,
  "hot-humid": 175,
};

/** Half-round gutters, a level run to one outlet, and the downpipe each takes. */
export const GUTTER_SIZES = [
  { gutterMm: 100, downpipeMm: 68, capacityLps: 0.8 },
  { gutterMm: 125, downpipeMm: 80, capacityLps: 1.5 },
  { gutterMm: 150, downpipeMm: 100, capacityLps: 2.6 },
] as const;

/** A flat roof's outlet with its 100 mm downpipe carries about this much. */
const FLAT_OUTLET_LPS = 3;
const FLAT_OUTLET_DOWNPIPE_MM = 100;

/** One downpipe for at most this much gutter. */
export const MAX_GUTTER_PER_DOWNPIPE_MM = 12000;

/** Gutters fall toward their downpipes at least this much: 1 in 500. */
export const GUTTER_FALL = 500;

/** Flat roofs are laid to fall toward their outlets at least 1 in 40. */
export const FLAT_ROOF_FALL = 40;

/** Edges shorter than this carry no gutter of their own. */
const MIN_EAVE_MM = 300;

/** How far past an edge to look for what is on the other side. */
const PROBE_MM = 300;

/** A gable or hip side counts as along the ridge when within 30° of it. */
const ALONG_COS = Math.cos(Math.PI / 6);

export interface Eave {
  a: Point2;
  b: Point2;
  lengthMm: number;
  /** Gutter runs here; or the edge meets another roof (a valley) or a taller wall. */
  meets: "open" | "roof" | "wall";
}

export interface RoofDrainage {
  roofId: string;
  roofName?: string;
  levelId: string;
  /** Gutters along the eaves, or outlets in a flat roof's edge. */
  kind: "gutter" | "outlet";
  planAreaM2: number;
  /** Plan area plus half the slope's rise, for rain driven onto the slope. */
  rainAreaM2: number;
  flowLps: number;
  /** Half-round gutter size; null on a flat roof. */
  gutterMm: number | null;
  downpipeMm: number;
  /** Rough downpipe positions on the plan, one per downpipe. */
  downpipes: Point2[];
  /** Total gutter length, or the edge length the outlets sit along. */
  gutterRunMm: number;
  eaves: Eave[];
  /** Why Hearth could not drain it; set means no drainage was designed. */
  problem?: string;
}

export interface DrainagePlan {
  climate: ClimatePreset;
  rainMmPerH: number;
  roofs: RoofDrainage[];
  /** Where the downpipes discharge, in plain words. */
  discharge: string;
}

function principalAxes(points: readonly Point2[]): { long: Point2; cross: Point2 } {
  const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const cy = points.reduce((s, p) => s + p.y, 0) / points.length;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (const p of points) {
    xx += (p.x - cx) ** 2;
    yy += (p.y - cy) ** 2;
    xy += (p.x - cx) * (p.y - cy);
  }
  const angle = Math.abs(xy) < 1e-8 && Math.abs(xx - yy) < 1e-8 ? 0 : 0.5 * Math.atan2(2 * xy, xx - yy);
  const long = { x: Math.cos(angle), y: Math.sin(angle) };
  return { long, cross: { x: -long.y, y: long.x } };
}

function dot(a: Point2, b: Point2): number {
  return a.x * b.x + a.y * b.y;
}

function isFlat(roof: RoofElement): boolean {
  return roof.roofType === "flat" || roof.pitchDeg <= 0;
}

/** What is just past an edge: open air, another roof at the same height (a valley), or a taller part of the house. */
function edgeMeets(model: HouseModel, roof: RoofElement, a: Point2, b: Point2, roofs: readonly RoofElement[]): Eave["meets"] {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const n = { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
  const left = { x: mid.x + n.x * PROBE_MM, y: mid.y + n.y * PROBE_MM };
  const right = { x: mid.x - n.x * PROBE_MM, y: mid.y - n.y * PROBE_MM };
  const out = pointInPolygon(left, roof.polygon) ? right : left;
  const elevation = (levelId: string) => model.levels.find((l) => l.id === levelId)?.elevationMm ?? 0;
  const own = elevation(roof.levelId);
  let meets: Eave["meets"] = "open";
  for (const other of roofs) {
    if (other.id === roof.id || other.polygon.length < 3 || !pointInPolygon(out, other.polygon)) continue;
    const at = elevation(other.levelId);
    if (at > own) return "wall";
    if (at === own) meets = "roof";
  }
  return meets;
}

/** The edges rain runs off: both long sides of a gable, every side of a hip, the low side of a lean-to, any side of a flat roof. */
function eavesOf(model: HouseModel, roof: RoofElement, roofs: readonly RoofElement[]): Eave[] {
  const poly = roof.polygon;
  const { long, cross } = principalAxes(poly);
  const cs = poly.map((p) => dot(p, cross));
  const cMin = Math.min(...cs);
  const cMax = Math.max(...cs);
  const edges = poly.map((a, i) => ({ a, b: poly[(i + 1) % poly.length]! }))
    .map(({ a, b }) => ({ a, b, lengthMm: Math.hypot(b.x - a.x, b.y - a.y) }))
    .filter((e) => e.lengthMm >= MIN_EAVE_MM);
  const along = (e: { a: Point2; b: Point2; lengthMm: number }) =>
    Math.abs(dot({ x: (e.b.x - e.a.x) / e.lengthMm, y: (e.b.y - e.a.y) / e.lengthMm }, long)) >= ALONG_COS;
  let chosen = edges;
  if (!isFlat(roof) && roof.roofType === "gable") {
    const sides = edges.filter(along);
    if (sides.length) chosen = sides;
  } else if (!isFlat(roof) && roof.roofType === "shed") {
    // Falls toward the low cross side, as the roof plan draws it.
    const low = edges.filter((e) => along(e) && dot({ x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 }, cross) - cMin < (cMax - cMin) / 2);
    if (low.length) chosen = low;
  }
  return chosen.map((e) => ({ ...e, meets: edgeMeets(model, roof, e.a, e.b, roofs) }));
}

/** True when every eave on one side of a gable meets a taller wall. */
function slopesIntoWall(roof: RoofElement, eaves: readonly Eave[]): boolean {
  const { cross } = principalAxes(roof.polygon);
  const cs = roof.polygon.map((p) => dot(p, cross));
  const mid = (Math.min(...cs) + Math.max(...cs)) / 2;
  const side = (e: Eave) => dot({ x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 }, cross) < mid;
  return [true, false].some((low) => {
    const own = eaves.filter((e) => side(e) === low);
    return own.length > 0 && own.every((e) => e.meets === "wall");
  });
}

/** Points spaced evenly along a run of edges, each in the middle of its share. */
function spaced(eaves: readonly Eave[], count: number): Point2[] {
  const total = eaves.reduce((s, e) => s + e.lengthMm, 0);
  const out: Point2[] = [];
  for (let i = 0; i < count; i++) {
    let at = ((i + 0.5) / count) * total;
    for (const e of eaves) {
      if (at <= e.lengthMm) {
        const t = at / e.lengthMm;
        out.push({ x: Math.round(e.a.x + (e.b.x - e.a.x) * t), y: Math.round(e.a.y + (e.b.y - e.a.y) * t) });
        break;
      }
      at -= e.lengthMm;
    }
  }
  return out;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

function drainRoof(model: HouseModel, roof: RoofElement, roofs: readonly RoofElement[], rain: number): RoofDrainage {
  const planAreaM2 = polygonArea(roof.polygon) / 1e6;
  const flat = isFlat(roof);
  const slope = flat ? 0 : Math.tan((Math.min(roof.pitchDeg, 70) * Math.PI) / 180);
  const rainAreaM2 = planAreaM2 * (1 + slope / 2);
  const flowLps = (rainAreaM2 * rain) / 3600;
  const eaves = eavesOf(model, roof, roofs);
  const open = eaves.filter((e) => e.meets === "open");
  const base = {
    roofId: roof.id,
    roofName: roof.name,
    levelId: roof.levelId,
    kind: flat ? ("outlet" as const) : ("gutter" as const),
    planAreaM2: round1(planAreaM2),
    rainAreaM2: round1(rainAreaM2),
    flowLps: round2(flowLps),
    eaves,
  };
  const none = { gutterMm: null, downpipeMm: 0, downpipes: [], gutterRunMm: 0 };
  if (!open.length) {
    return {
      ...base,
      ...none,
      problem: flat
        ? "Every edge meets another roof or a taller wall, so there is no edge for its outlets."
        : "Every edge it slopes down to meets another roof or a taller wall, so there is nowhere for a gutter.",
    };
  }
  if (!flat && roof.roofType === "gable" && slopesIntoWall(roof, eaves)) {
    // That side needs a hidden gutter against the wall, which the plan does not have.
    return { ...base, ...none, problem: "One side slopes down into a taller wall, so the rain on that side has nowhere to go." };
  }
  const openMm = open.reduce((s, e) => s + e.lengthMm, 0);
  if (flat) {
    const count = Math.max(planAreaM2 < 10 ? 1 : 2, Math.ceil(flowLps / FLAT_OUTLET_LPS));
    return {
      ...base,
      gutterMm: null,
      downpipeMm: FLAT_OUTLET_DOWNPIPE_MM,
      downpipes: spaced(open, count),
      gutterRunMm: Math.round(openMm),
    };
  }
  // Rain splits across the open eaves by length; valleys pass theirs on.
  const runs = open.map((e) => ({ eave: e, flow: (flowLps * e.lengthMm) / openMm, spacing: Math.ceil(e.lengthMm / MAX_GUTTER_PER_DOWNPIPE_MM) }));
  const size =
    GUTTER_SIZES.find((g) => runs.every((r) => Math.ceil(r.flow / g.capacityLps) <= r.spacing)) ??
    GUTTER_SIZES[GUTTER_SIZES.length - 1]!;
  const downpipes = runs.flatMap((r) => spaced([r.eave], Math.max(r.spacing, Math.ceil(r.flow / size.capacityLps))));
  return {
    ...base,
    gutterMm: size.gutterMm,
    downpipeMm: size.downpipeMm,
    downpipes,
    gutterRunMm: Math.round(openMm),
  };
}

/** Gutters and downpipes for every roof on the house, sized for the climate's rain. */
export function deriveDrainage(model: HouseModel): DrainagePlan {
  const climate = houseClimate(model.settings);
  const rainMmPerH = DESIGN_RAIN_MM_PER_H[climate];
  const roofs = Object.values(model.elements).filter(isRoof).filter((r) => r.polygon.length >= 3 && polygonArea(r.polygon) > 0);
  const waste = model.settings?.site?.waste;
  const discharge =
    waste === "septic"
      ? "Downpipes discharge to a soakaway or a rain tank, never into the septic system."
      : waste === "sewer"
        ? "Downpipes discharge to the storm drain or a soakaway, as the building office allows. Not into the foul sewer."
        : "Downpipes discharge to a soakaway or the storm drain, away from the footings.";
  return { climate, rainMmPerH, roofs: roofs.map((roof) => drainRoof(model, roof, roofs, rainMmPerH)), discharge };
}

/** Roofs Hearth could not drain, for readiness. */
export function undrainedRoofs(plan: DrainagePlan): RoofDrainage[] {
  return plan.roofs.filter((roof) => roof.problem);
}
