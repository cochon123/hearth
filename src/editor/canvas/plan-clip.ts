import type { Point2 } from "@/core/geometry/points";

export interface PlanClipRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Clip before SVG tessellates dashes on a potentially kilometre-long lot edge. */
export function clippedOutline(points: readonly Point2[], clip: PlanClipRect) {
  const segments: Array<{ a: Point2; b: Point2; offset: number }> = [];
  let distance = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    let start = 0;
    let end = 1;
    let visible = length > 0;
    for (const [p, q] of [
      [-dx, a.x - clip.minX], [dx, clip.maxX - a.x],
      [-dy, a.y - clip.minY], [dy, clip.maxY - a.y],
    ] as const) {
      if (p === 0) {
        if (q < 0) visible = false;
      } else if (p < 0) {
        start = Math.max(start, q / p);
      } else {
        end = Math.min(end, q / p);
      }
    }
    if (visible && start < end) segments.push({
      a: { x: a.x + dx * start, y: a.y + dy * start },
      b: { x: a.x + dx * end, y: a.y + dy * end },
      offset: distance + length * start,
    });
    distance += length;
  }
  return segments;
}
