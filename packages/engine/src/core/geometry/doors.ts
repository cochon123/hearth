import { type Point2 } from "./points";
import { pointAlongSegment, segmentDirection } from "./segments";

/** Plan-view swing is a quarter-circle around the hinge. */
const DOOR_PLAN_SWING_RAD = Math.PI / 2;

interface DoorSwingLayout {
  hinge: Point2;
  latch: Point2;
  /** Open leaf tip; a radius from the hinge. */
  leafTip: Point2;
  radiusMm: number;
  /**
   * SVG elliptical-arc sweep-flag for the leafTip → latch arc so the
   * implied center is the hinge (not the opposite corner of the square).
   */
  sweepFlag: 0 | 1;
}

/**
 * Hinge-centered swing graphic for a single (or the hinge-side of a) door.
 * `offsetMm` is the hinge-side of the opening; the leaf rotates about that point
 * with radius = opening width, from the wall plane to `openRad`.
 */
export function doorSwingLayout(
  wallA: Point2,
  wallB: Point2,
  door: { offsetMm: number; widthMm: number; swing: "left" | "right" },
  openRad = DOOR_PLAN_SWING_RAD,
): DoorSwingLayout {
  const radiusMm = door.widthMm;
  const hinge = pointAlongSegment(wallA, wallB, door.offsetMm);
  const latch = pointAlongSegment(wallA, wallB, door.offsetMm + door.widthMm);
  const dir = segmentDirection(wallA, wallB);
  const side = door.swing === "left" ? 1 : -1;
  const closedAngle = Math.atan2(dir.y, dir.x);
  const openAngle = closedAngle + side * openRad;
  const leafTip = {
    x: hinge.x + Math.cos(openAngle) * radiusMm,
    y: hinge.y + Math.sin(openAngle) * radiusMm,
  };
  return {
    hinge,
    latch,
    leafTip,
    radiusMm,
    sweepFlag: svgSweepAroundCenter(hinge, leafTip, latch),
  };
}

export function doorSwingSvgPath(layout: DoorSwingLayout): string {
  const { hinge, leafTip, latch, radiusMm, sweepFlag } = layout;
  return `M ${hinge.x} ${hinge.y} L ${leafTip.x} ${leafTip.y} A ${radiusMm} ${radiusMm} 0 0 ${sweepFlag} ${latch.x} ${latch.y}`;
}

/**
 * SVG sweep-flag (y-down, positive angle toward +y) so the minor arc from
 * `from` to `to` is centered on `center`.
 */
function svgSweepAroundCenter(center: Point2, from: Point2, to: Point2): 0 | 1 {
  const vsx = from.x - center.x;
  const vsy = from.y - center.y;
  const vex = to.x - center.x;
  const vey = to.y - center.y;
  return vsx * vey - vsy * vex > 0 ? 1 : 0;
}

/**
 * Endpoint-to-center conversion for a circular SVG arc (x-axis-rotation 0).
 * Used to prove the sweep flag places the circle on the hinge.
 */
export function svgArcCenter(
  from: Point2,
  to: Point2,
  radiusMm: number,
  largeArc: 0 | 1,
  sweep: 0 | 1,
): Point2 {
  const x1p = (from.x - to.x) / 2;
  const y1p = (from.y - to.y) / 2;
  const r2 = radiusMm * radiusMm;
  const num = r2 * r2 - r2 * y1p * y1p - r2 * x1p * x1p;
  const den = r2 * y1p * y1p + r2 * x1p * x1p;
  const sq = den <= 0 ? 0 : Math.sqrt(Math.max(0, num / den));
  const sign = largeArc === sweep ? -1 : 1;
  const cxp = sign * sq * y1p;
  const cyp = sign * sq * -x1p;
  return { x: cxp + (from.x + to.x) / 2, y: cyp + (from.y + to.y) / 2 };
}
