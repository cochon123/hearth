import { mm2ToM2 } from "@/core/geometry/units";
import type { WindowElement } from "@/core/model/elements";

/**
 * Budget rates in US dollars, installed. They are deliberately assembly
 * rates (a square metre of finished wall, a hung door) so each line is
 * priced once and nothing is counted twice further down the sheet.
 */
export const ARCH_RATES_USD = {
  /** Framed, insulated, clad and lined exterior wall, per m² of face. */
  externalWallM2: 210,
  /** Stud partition with lining both sides, per m² of face. */
  internalWallM2: 85,
  /** Strip footing and slab edge under the ground-floor exterior walls, per m. */
  foundationM: 240,
  /** Slab on grade with floor finish, per m² of room. */
  groundFloorM2: 115,
  /** Framed suspended floor with finish, per m² of room. */
  upperFloorM2: 125,
  pitchedRoofM2: 165,
  flatRoofM2: 195,
  stairFlight: 4200,
  door: {
    exterior: 1450,
    single: 480,
    double: 950,
    sliding: 720,
    opening: 190,
  },
  /** Windows: fixed cost per unit plus glazed area. */
  windowBase: 260,
  windowPerM2: 420,
} as const;

export type DoorClass = keyof typeof ARCH_RATES_USD.door;

export const DOOR_CLASS_LABEL: Record<DoorClass, string> = {
  exterior: "Exterior door, hung",
  single: "Interior door, hung",
  double: "Double door, hung",
  sliding: "Sliding door",
  opening: "Cased opening (framing and trim)",
};

export function windowUnitCostUsd(win: Pick<WindowElement, "widthMm" | "heightMm">): number {
  const areaM2 = mm2ToM2(win.widthMm * win.heightMm);
  return Math.round(ARCH_RATES_USD.windowBase + ARCH_RATES_USD.windowPerM2 * areaM2);
}

