import type { Point2 } from "../geometry/points";
import { distanceToSegment, intersectLines } from "../geometry/segments";
import { polygonBounds, signedPolygonArea } from "../geometry/polygons";

/**
 * Where the house stands: the lot it sits on, which side faces the street,
 * which way is north, how far it must stay from the lot lines, what the
 * ground is like and where water and waste go. All optional, so someone
 * sketching can ignore it; the drawings say what is still unknown.
 *
 * Lot corners are plan millimetres in the same frame as the walls.
 */

export const SOIL_TYPES = ["unknown", "rock", "gravel", "sand", "clay", "silt", "fill"] as const;
export type SoilType = (typeof SOIL_TYPES)[number];

export const SOIL_LABELS: Record<SoilType, string> = {
  unknown: "Not known yet",
  rock: "Rock",
  gravel: "Gravel",
  sand: "Sand",
  clay: "Clay",
  silt: "Silt",
  fill: "Made ground or fill",
};

/** Presumed safe bearing pressure, kPa. Fill has none that can be presumed. */
export const SOIL_BEARING_KPA: Record<SoilType, number | null> = {
  unknown: 100,
  rock: 300,
  gravel: 200,
  sand: 150,
  clay: 75,
  silt: 75,
  fill: null,
};

export const FOUNDATION_TYPES = ["slab", "crawlspace", "basement"] as const;
export type FoundationType = (typeof FOUNDATION_TYPES)[number];

export const FOUNDATION_LABELS: Record<FoundationType, string> = {
  slab: "Slab on the ground",
  crawlspace: "Raised floor over a crawlspace",
  basement: "Basement",
};

export const WATER_SOURCES = ["mains", "well"] as const;
export type WaterSource = (typeof WATER_SOURCES)[number];
export const WASTE_OUTLETS = ["sewer", "septic"] as const;
export type WasteOutlet = (typeof WASTE_OUTLETS)[number];

export const WATER_LABELS: Record<WaterSource, string> = { mains: "Town water", well: "Private well" };
export const WASTE_LABELS: Record<WasteOutlet, string> = { sewer: "Town sewer", septic: "Septic system" };

export interface Setbacks {
  frontMm: number;
  sideMm: number;
  rearMm: number;
}

/** Common suburban minimums, used until the local rules are known. */
export const DEFAULT_SETBACKS: Setbacks = { frontMm: 6000, sideMm: 1500, rearMm: 6000 };

export interface HouseSite {
  /** Lot corners, plan millimetres. Three or more. */
  boundary?: Point2[];
  /** Edge `i` runs from corner `i` to the next one. The street side. */
  streetEdge?: number;
  /** Degrees clockwise from the top of the plan to true north. 0 means up is north. */
  northDeg?: number;
  setbacks?: Partial<Setbacks>;
  soil?: SoilType;
  foundation?: FoundationType;
  water?: WaterSource;
  waste?: WasteOutlet;
  /**
   * The town the house stands in, as named in the climate table.
   * Absent until someone says. Older houses have no such field.
   */
  locality?: string;
}

export function hasLot(site: HouseSite | undefined): site is HouseSite & { boundary: Point2[] } {
  return Array.isArray(site?.boundary) && site.boundary.length >= 3;
}

export function siteSetbacks(site: HouseSite | undefined): Setbacks {
  return { ...DEFAULT_SETBACKS, ...(site?.setbacks ?? {}) };
}

export function siteFoundation(site: HouseSite | undefined): FoundationType {
  return site?.foundation ?? "slab";
}

export function siteSoil(site: HouseSite | undefined): SoilType {
  return site?.soil ?? "unknown";
}

export function siteNorthDeg(site: HouseSite | undefined): number {
  const raw = site?.northDeg;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 0;
  return ((raw % 360) + 360) % 360;
}

export type LotSide = "front" | "side" | "rear";

export interface LotEdge {
  index: number;
  a: Point2;
  b: Point2;
  side: LotSide;
}

/**
 * Each lot line with the side it counts as: the street edge is the front,
 * the edge farthest from it is the rear, everything else is a side. A lot
 * with no street edge set takes its edge nearest the bottom of the plan.
 */
export function lotEdges(site: HouseSite & { boundary: Point2[] }): LotEdge[] {
  const pts = site.boundary;
  const n = pts.length;
  const edges = pts.map((a, i) => ({ index: i, a, b: pts[(i + 1) % n]! }));
  const mid = (e: { a: Point2; b: Point2 }) => ({ x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 });
  let street = typeof site.streetEdge === "number" && site.streetEdge >= 0 && site.streetEdge < n ? site.streetEdge : -1;
  if (street < 0) {
    street = edges.reduce((best, e) => (mid(e).y > mid(edges[best]!).y ? e.index : best), 0);
  }
  const front = mid(edges[street]!);
  let rear = -1;
  let far = -Infinity;
  for (const e of edges) {
    if (e.index === street) continue;
    const m = mid(e);
    const d = Math.hypot(m.x - front.x, m.y - front.y);
    if (d > far) {
      far = d;
      rear = e.index;
    }
  }
  return edges.map((e) => ({ ...e, side: e.index === street ? "front" : e.index === rear && n > 3 ? "rear" : "side" }));
}

export function setbackFor(side: LotSide, setbacks: Setbacks): number {
  return side === "front" ? setbacks.frontMm : side === "rear" ? setbacks.rearMm : setbacks.sideMm;
}

/** Shortest distance from a point to a lot edge. */
export function distanceToLotEdge(p: Point2, edge: LotEdge): number {
  return distanceToSegment(p, edge.a, edge.b);
}

/**
 * A rectangular lot around a footprint: `widthMm` along the street at the
 * bottom of the plan, `depthMm` back from it, with the house centred
 * across and set at the front setback.
 */
export function rectangularLot(
  footprint: { minX: number; minY: number; maxX: number; maxY: number },
  widthMm: number,
  depthMm: number,
  setbacks: Setbacks = DEFAULT_SETBACKS,
): Pick<HouseSite, "boundary" | "streetEdge"> {
  const cx = (footprint.minX + footprint.maxX) / 2;
  // Plan y grows down the screen, so the street sits below the house.
  const bottom = Math.round(footprint.maxY + setbacks.frontMm);
  const top = bottom - Math.round(depthMm);
  const left = Math.round(cx - widthMm / 2);
  const right = left + Math.round(widthMm);
  // The street edge (bottom) is edge 0.
  return {
    boundary: [
      { x: left, y: bottom },
      { x: right, y: bottom },
      { x: right, y: top },
      { x: left, y: top },
    ],
    streetEdge: 0,
  };
}

export function lotAreaMm2(site: HouseSite & { boundary: Point2[] }): number {
  return Math.abs(signedPolygonArea(site.boundary));
}

/** Width along the street and depth back from it, for a rough lot description. */
export function lotSize(site: HouseSite & { boundary: Point2[] }): { widthMm: number; depthMm: number } {
  const b = polygonBounds(site.boundary);
  if (!b) return { widthMm: 0, depthMm: 0 };
  return { widthMm: b.max.x - b.min.x, depthMm: b.max.y - b.min.y };
}

/** The lot shrunk edge by edge by each edge's setback: where the house may stand. Convex lots only. */
export function buildableOutline(lot: HouseSite & { boundary: Point2[] }): Point2[] | null {
  const edges = lotEdges(lot);
  const setbacks = siteSetbacks(lot);
  const ccw = signedPolygonArea(lot.boundary) > 0;
  const lines = edges.map((e) => {
    const dx = e.b.x - e.a.x;
    const dy = e.b.y - e.a.y;
    const len = Math.hypot(dx, dy) || 1;
    // Inward normal: left of the edge for a counter-clockwise lot (y down flips the sense).
    const sign = ccw ? 1 : -1;
    const n = { x: (-dy / len) * sign, y: (dx / len) * sign };
    const d = setbackFor(e.side, setbacks);
    return { p: { x: e.a.x + n.x * d, y: e.a.y + n.y * d }, r: { x: dx, y: dy } };
  });
  const out: Point2[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const prev = lines[(i - 1 + lines.length) % lines.length]!;
    const cur = lines[i]!;
    const hit = intersectLines(prev.p, prev.r, cur.p, cur.r);
    if (!hit) return null;
    out.push(hit);
  }
  return out;
}
