import type { Point2 } from "@/core/geometry/points";
import { signedPolygonArea } from "@/core/geometry/polygons";

/**
 * THREE.Shape lives in y-up. Plan polygons are y-down. Flip Y, then force a
 * positive (CCW in y-up) winding so extruded caps face world +Y after
 * rotateX(-π/2). Clockwise plan rooms were rendering floors that were only
 * lit from below.
 */
export function planPolygonForShape(polygon: readonly Point2[]): Point2[] {
  const flipped = polygon.map((p) => ({ x: p.x, y: -p.y }));
  if (flipped.length < 3) return flipped;
  if (signedPolygonArea(flipped) < 0) return flipped.slice().reverse();
  return flipped;
}
