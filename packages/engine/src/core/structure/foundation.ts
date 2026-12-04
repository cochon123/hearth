import type { Point2 } from "@/core/geometry/points";
import { houseClimate, type ClimatePreset } from "@/core/model/settings";
import type { HouseModel } from "@/core/model/types";
import { SOIL_BEARING_KPA, siteFoundation, siteSoil, type FoundationType, type SoilType } from "@/core/site";
import { analyzeFraming, storeysAboveCtx, type FramingAnalysis } from "./framing";

/**
 * What the ground floor stands on, derived from the walls and posts alone.
 *
 * Concept-stage sizes from simple rules, for a plan to show and a builder
 * to price: the engineer confirms them against the actual ground.
 * Millimetres.
 */

/**
 * How deep the underside of a footing sits below the ground, by climate:
 * below the depth the ground freezes (about 1.2 m in a cold climate, less
 * where frost is mild), never less than 450 mm to reach firm soil below the
 * topsoil.
 */
export const FROST_DEPTH_MM: Record<ClimatePreset, number> = {
  cold: 1200,
  mixed: 750,
  "hot-humid": 450,
  "hot-dry": 450,
};

/** A strip footing sticks out at least this far on each side of its wall. */
const STRIP_PROJECTION_MM = 150;

/** Steps that footing sizes round up to. */
const FOOTING_STEP_MM = 50;

/** Bearing the footing tables are written for, kPa. */
const REFERENCE_BEARING_KPA = 100;

/**
 * Strip width by storeys carried on firm ground: 400 for one, 500 for two,
 * 600 for three or more. Softer ground spreads the same load wider.
 */
export function minStripWidthMm(storeysCarried: number, bearingKPa = REFERENCE_BEARING_KPA): number {
  const base = storeysCarried <= 1 ? 400 : storeysCarried === 2 ? 500 : 600;
  if (bearingKPa >= REFERENCE_BEARING_KPA) return base;
  return Math.ceil((base * REFERENCE_BEARING_KPA) / bearingKPa / FOOTING_STEP_MM) * FOOTING_STEP_MM;
}

/**
 * Pad footing side under a post: each storey carried loads roughly a 3 m x
 * 3 m share of floor and roof at about 7 kPa, spread over the ground's
 * bearing (100 kPa unless the soil is known). Never less than the post
 * plus 150 mm each side.
 */
export function padSideMm(storeysCarried: number, postSizeMm: number, bearingKPa = REFERENCE_BEARING_KPA): number {
  const areaM2 = (3 * 3 * 7 * Math.max(1, storeysCarried)) / Math.max(50, bearingKPa);
  const forLoad = Math.sqrt(areaM2) * 1000;
  const raw = Math.max(forLoad, postSizeMm + 2 * STRIP_PROJECTION_MM);
  return Math.ceil(raw / FOOTING_STEP_MM) * FOOTING_STEP_MM;
}

function footingThicknessMm(storeysCarried: number): number {
  return storeysCarried >= 3 ? 300 : 250;
}

export function frostDepthMm(model: HouseModel): number {
  return FROST_DEPTH_MM[houseClimate(model.settings)];
}

/** Bearing the footings are sized for: the soil's presumed value, firm ground when it is unknown. */
function soilBearingKPa(model: HouseModel): number {
  return SOIL_BEARING_KPA[siteSoil(model.settings?.site)] ?? REFERENCE_BEARING_KPA;
}

/**
 * How deep footings go: below frost, and below a floor that is itself
 * under the ground (a basement), with 300 mm for the slab and footing.
 */
function footingDepthMm(model: HouseModel, lowestElevationMm: number): number {
  const frost = frostDepthMm(model);
  return lowestElevationMm < 0 ? Math.max(frost, -lowestElevationMm + 300) : frost;
}

/** A continuous footing under a wall on the lowest storey. */
export interface StripFooting {
  /** Stable: `fnd_strip_<wallId>`. */
  id: string;
  wallId: string;
  levelId: string;
  /** Centreline: the same ends as the wall it carries. */
  a: Point2;
  b: Point2;
  widthMm: number;
  /** Depth of the concrete itself. */
  thicknessMm: number;
  /** Depth of the underside below ground level. */
  depthBelowGradeMm: number;
  /** Storeys resting on it, the lowest one included. */
  storeysCarried: number;
  /** "bearing" carries the floor or roof above; "perimeter" is an outside wall that carries nothing but still needs frost protection. */
  reason: "bearing" | "perimeter";
}

/** A square pad footing under a post on the lowest storey. */
export interface PadFooting {
  /** Stable: `fnd_pad_<postId>`. */
  id: string;
  postId: string;
  levelId: string;
  position: Point2;
  sideMm: number;
  thicknessMm: number;
  depthBelowGradeMm: number;
  storeysCarried: number;
}

export interface FoundationPlan {
  strips: StripFooting[];
  pads: PadFooting[];
  /** Depth of frost the footings are set below. */
  frostDepthMm: number;
  /** Ground the footings are sized for. */
  soil: SoilType;
  bearingKPa: number;
  foundation: FoundationType;
}

const stripFootingId = (wallId: string) => `fnd_strip_${wallId}`;
export const padFootingId = (postId: string) => `fnd_pad_${postId}`;

/**
 * Footings for the whole house: a strip under every wall on the lowest
 * storey that carries load (marked, or required to be) and under every
 * outside wall there, and a pad under every post on that storey. Ids are
 * stable per source element so drawings and the 3D model can point at them.
 */
export function deriveFoundation(model: HouseModel, analysis: FramingAnalysis = analyzeFraming(model)): FoundationPlan {
  const { ctx, bearingWallIds } = analysis;
  const lowest = ctx.levels[0];
  const site = model.settings?.site;
  const soilKPa = soilBearingKPa(model);
  const depth = lowest ? footingDepthMm(model, lowest.elevationMm) : frostDepthMm(model);
  const plan: FoundationPlan = {
    strips: [],
    pads: [],
    frostDepthMm: depth,
    soil: siteSoil(site),
    bearingKPa: soilKPa,
    foundation: siteFoundation(site),
  };
  if (!lowest) return plan;
  const storeysCarried = 1 + storeysAboveCtx(ctx, lowest.id);

  for (const wall of ctx.walls.get(lowest.id) ?? []) {
    const bearing = bearingWallIds.has(wall.id);
    if (!bearing && wall.wallRole !== "external") continue;
    const carried = bearing ? storeysCarried : 1;
    const width = Math.max(
      minStripWidthMm(carried, soilKPa),
      Math.ceil((wall.thicknessMm + 2 * STRIP_PROJECTION_MM) / FOOTING_STEP_MM) * FOOTING_STEP_MM,
    );
    plan.strips.push({
      id: stripFootingId(wall.id),
      wallId: wall.id,
      levelId: lowest.id,
      a: wall.a,
      b: wall.b,
      widthMm: width,
      thicknessMm: footingThicknessMm(carried),
      depthBelowGradeMm: depth,
      storeysCarried: carried,
      reason: bearing ? "bearing" : "perimeter",
    });
  }

  for (const post of ctx.posts.get(lowest.id) ?? []) {
    plan.pads.push({
      id: padFootingId(post.id),
      postId: post.id,
      levelId: lowest.id,
      position: post.position,
      sideMm: padSideMm(storeysCarried, post.sizeMm, soilKPa),
      thicknessMm: footingThicknessMm(storeysCarried),
      depthBelowGradeMm: depth,
      storeysCarried,
    });
  }

  return plan;
}
