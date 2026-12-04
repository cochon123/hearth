import { midpoint, type Point2 } from "@/core/geometry/points";
import { isWall } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";

export const SNAP_SCREEN_PX = 8;

export type AnchorKind = "endpoint" | "midpoint";

export interface SnapAnchor {
  point: Point2;
  kind: AnchorKind;
  wallId: string;
}

export interface SnapAnchorHit {
  point: Point2;
  kind: AnchorKind;
  wallId: string;
  distanceMm: number;
}

/** Collect wall endpoints and midpoints on a level for CAD-style snapping. */
export function collectWallAnchors(model: HouseModel, levelId: string): SnapAnchor[] {
  const out: SnapAnchor[] = [];
  for (const el of Object.values(model.elements)) {
    if (!isWall(el) || el.levelId !== levelId) continue;
    out.push({ point: el.a, kind: "endpoint", wallId: el.id });
    out.push({ point: el.b, kind: "endpoint", wallId: el.id });
    out.push({ point: midpoint(el.a, el.b), kind: "midpoint", wallId: el.id });
  }
  return out;
}

/**
 * Snap to the nearest wall endpoint or midpoint within `thresholdMm`.
 * Closest wins. Endpoints beat midpoints when distances are equal.
 */
export function snapToAnchors(
  world: Point2,
  anchors: readonly SnapAnchor[],
  thresholdMm: number,
): SnapAnchorHit | null {
  if (thresholdMm <= 0 || anchors.length === 0) return null;
  let best: SnapAnchorHit | null = null;
  for (const a of anchors) {
    const distanceMm = Math.hypot(world.x - a.point.x, world.y - a.point.y);
    if (distanceMm > thresholdMm) continue;
    if (
      !best ||
      distanceMm < best.distanceMm - 0.01 ||
      (Math.abs(distanceMm - best.distanceMm) <= 0.01 && a.kind === "endpoint" && best.kind !== "endpoint")
    ) {
      best = { point: a.point, kind: a.kind, wallId: a.wallId, distanceMm };
    }
  }
  return best;
}

export function screenPxToMm(px: number, scale: number): number {
  if (scale <= 0) return px;
  return px / scale;
}
