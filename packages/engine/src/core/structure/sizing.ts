/**
 * Concept-stage structural sizing for a house.
 *
 * Everything here is a conservative rule of thumb for ordinary residential
 * timber-frame construction: it tells a plan whether a member is plausibly
 * big enough, not what an engineer would finally specify. Nothing here is a
 * calculation, and no caller may present a member as "verified" because it
 * passes these numbers. Millimetres throughout.
 */

type StructuralMaterial = "timber" | "lvl" | "steel" | "concrete";

/** What a beam or header carries: only the roof, or a floor (and everything above it). */
export type BeamLoad = "roof" | "floor";

/**
 * Floor joists, 45 x 240 mm at 400 mm centres under a normal home floor
 * (about 1.5 kPa living load): span tables land at 4.4 to 4.8 m, the low end
 * is used so the plan stays safe for ordinary timber. Engineered joists
 * reach further, but the plan does not assume them.
 */
export const MAX_JOIST_SPAN_MM = 4500;

/**
 * Ceiling joists and flat or shed roof joists carry no living load, so they
 * reach a little further than floor joists at the same size.
 */
export const MAX_CEILING_JOIST_SPAN_MM = 4800;

/**
 * Pitched (gable or hip) roofs are assumed to be prefabricated trusses,
 * which span wall to wall without help from inside walls up to about 9 m in
 * a house. Beyond that a truss needs special design, so a bearing wall or
 * beam must break the span.
 */
export const MAX_PITCHED_ROOF_SPAN_MM = 9000;

/**
 * How far a roof may overhang the nearest support: about a quarter of a
 * 4.8 m back-span, the usual limit for a joist cantilever.
 */
export const MAX_ROOF_OVERHANG_MM = 1200;

/**
 * An opening cut in a floor (a stairwell) interrupts the joists: the edge
 * that carries the cut joists is doubled up, and beyond this run it needs
 * a support under it.
 */
export const MAX_OPENING_EDGE_MM = MAX_JOIST_SPAN_MM;

/** Longest a beam may run between supports, whatever its depth. */
export const MAX_BEAM_SPAN_MM: Record<"timber" | "lvl" | "steel", number> = {
  timber: 3600,
  lvl: 6000,
  steel: 8000,
};

/** Narrowest section worth calling a beam. */
export const MIN_BEAM_WIDTH_MM: Record<"timber" | "lvl" | "steel", number> = {
  timber: 45,
  lvl: 45,
  steel: 60,
};

/**
 * Span-to-depth rules of thumb for a beam or header: a beam that carries a
 * floor also carries the walls and roof above it, so it needs more depth than
 * one under the roof alone. A header over a door or window counts as "floor".
 */
const SPAN_PER_DEPTH: Record<BeamLoad, Record<StructuralMaterial, number>> = {
  floor: { timber: 10, lvl: 12, steel: 20, concrete: 10 },
  roof: { timber: 14, lvl: 16, steel: 24, concrete: 12 },
};

const MIN_BEAM_DEPTH_MM: Record<StructuralMaterial, number> = {
  timber: 140,
  lvl: 140,
  steel: 100,
  concrete: 150,
};

/** How far a span-to-depth rule is rounded up, so depths come out in buildable steps. */
const DEPTH_STEP_MM = 10;

/** Shallowest beam or header of this material for an unsupported span. */
export function minBeamDepthMm(material: StructuralMaterial, spanMm: number, carries: BeamLoad): number {
  const raw = Math.ceil(spanMm / SPAN_PER_DEPTH[carries][material] / DEPTH_STEP_MM) * DEPTH_STEP_MM;
  return Math.max(MIN_BEAM_DEPTH_MM[material], raw);
}

/** The longest span limit for any beam of this material, however deep. */
export function absoluteMaxBeamSpanMm(material: "timber" | "lvl" | "steel"): number {
  return MAX_BEAM_SPAN_MM[material];
}

/** Slenderness: a post taller than this many times its width buckles first. */
const POST_SLENDERNESS: Record<"timber" | "steel", number> = { timber: 20, steel: 35 };

/** Post size for a light load, then extra width for each storey above. */
const POST_BASE_MM: Record<"timber" | "steel", { base: number; perStorey: number }> = {
  timber: { base: 90, perStorey: 50 },
  steel: { base: 80, perStorey: 20 },
};

/**
 * Smallest square post that stands up. `storeysAbove` counts the floors above
 * the post's storey: 0 is a post under the roof only. A taller post needs a
 * wider section whatever it carries.
 */
export function minPostSizeMm(material: "timber" | "steel", heightMm: number, storeysAbove: number): number {
  const { base, perStorey } = POST_BASE_MM[material];
  const forLoad = base + perStorey * Math.max(0, Math.floor(storeysAbove));
  const forHeight = Math.ceil(heightMm / POST_SLENDERNESS[material] / 10) * 10;
  return Math.max(forLoad, forHeight);
}

/** Roof span limit for a roof type: trusses for a pitched roof, joists otherwise. */
export function maxRoofSpanMm(roofType: "gable" | "hip" | "flat" | "shed"): number {
  return roofType === "gable" || roofType === "hip" ? MAX_PITCHED_ROOF_SPAN_MM : MAX_CEILING_JOIST_SPAN_MM;
}
