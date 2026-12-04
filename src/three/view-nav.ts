import { Box3, Vector3 } from "three";
import { modelBounds } from "@/core/model/queries";
import { sortedLevels, type HouseModel } from "@/core/model/types";
import type { Profile } from "@/shell/layout";
import { planToWorld } from "./geometry";

/** Full sphere: look straight down or up from under a floor or roof. */
export const CAMERA_MIN_POLAR = 0;
export const CAMERA_MAX_POLAR = Math.PI;
/** Closest standoff in metres — just outside the perspective near plane. */
export const CAMERA_MIN_DISTANCE_M = 0.5;
/** Site-scale pullback. The camera far plane must stay ahead of this. */
export const CAMERA_MAX_DISTANCE_M = 3000;

/** A bounded view stops this short of the point the view turns around, instead of creeping ever closer. */
const SIMPLE_MIN_DISTANCE_M = 1.5;
/** A bounded view stays just above the horizon: the lawn is always underfoot. */
const SIMPLE_MAX_POLAR = (88 * Math.PI) / 180;
/** How far past the whole-house view a bounded view may pull back. */
const SIMPLE_PULLBACK = 3;
/** Metres of lawn around the house a bounded view may still centre on. */
const SIMPLE_AIM_MARGIN_M = 2;

export interface ViewLimits {
  /** Where the point the view turns around may go; null leaves it free. */
  aim: Box3 | null;
  minDistance: number;
  maxDistance: number;
  maxPolar: number;
}

/**
 * A free camera goes under the floors and out to site scale. A bounded one
 * keeps the house in reach, so nobody ends up lost under the lawn, turning
 * around a far corner of the lot, or kilometres away.
 */
export function viewLimits(house: Box3 | null, wholeHouseDistance: number, camera: Profile["camera"], underground: boolean): ViewLimits {
  if (camera === "free" || !house) {
    return { aim: null, minDistance: CAMERA_MIN_DISTANCE_M, maxDistance: CAMERA_MAX_DISTANCE_M, maxPolar: CAMERA_MAX_POLAR };
  }
  const aim = house.clone().expandByScalar(SIMPLE_AIM_MARGIN_M);
  // With every floor showing, a basement lies under the lawn: aim at the house above it.
  if (!underground) aim.min.y = Math.min(Math.max(aim.min.y, 0), aim.max.y);
  return {
    aim,
    minDistance: SIMPLE_MIN_DISTANCE_M,
    maxDistance: Math.min(CAMERA_MAX_DISTANCE_M, Math.max(wholeHouseDistance * SIMPLE_PULLBACK, 20)),
    maxPolar: SIMPLE_MAX_POLAR,
  };
}

/** World-space box of the whole house, for zoom-extents. */
export function houseWorldBox(model: HouseModel): Box3 | null {
  const bounds = modelBounds(model);
  if (!bounds) return null;
  const box = new Box3();
  for (const level of sortedLevels(model)) {
    const a = planToWorld(bounds.minX, bounds.minY, level.elevationMm);
    const b = planToWorld(bounds.maxX, bounds.maxY, level.elevationMm + level.heightMm);
    box.expandByPoint(new Vector3(a[0], a[1], a[2]));
    box.expandByPoint(new Vector3(b[0], b[1], b[2]));
  }
  return box.isEmpty() ? null : box;
}
