import type { Lintel } from "@/core/model/elements";
import { minBeamDepthMm } from "./sizing";

/** Openings wider than this in a load-bearing wall need a header of their own. */
export const LINTEL_REQUIRED_OVER_MM = 1200;
/** A header rests at least this far on the wall at each side of the opening. */
export const LINTEL_MIN_BEARING_MM = 150;

/**
 * Rough, conservative header depth for a plan: a header is sized like a beam
 * that carries a floor and the roof, over the opening plus its bearing.
 * Not a substitute for the engineer's calculation.
 */
export function minLintelDepthMm(material: Lintel["material"], openingWidthMm: number): number {
  return minBeamDepthMm(material, openingWidthMm + LINTEL_MIN_BEARING_MM, "floor");
}

/** A header sized for an opening, with the usual bearing. */
export function sizedLintel(openingWidthMm: number, material: Lintel["material"] = "lvl"): Lintel {
  return { material, depthMm: minLintelDepthMm(material, openingWidthMm), bearingMm: LINTEL_MIN_BEARING_MM };
}
