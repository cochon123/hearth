import { memo } from "react";
import { useEditorStore } from "@/editor/store";
import { clippedOutline, type PlanClipRect } from "./plan-clip";
import type { Point2 } from "@/core/geometry/points";
import { buildableOutline, hasLot, lotEdges, type HouseSite } from "@/core/site";
import { planHairMm } from "./plan-camera";

function points(list: readonly { x: number; y: number }[]): string {
  return list.map((p) => `${p.x},${p.y}`).join(" ");
}

/**
 * The lot under the plan: lot lines as a chain line, the setbacks the house
 * stays inside as a light dashed line, and the street named. Nothing when
 * no lot has been given.
 */
export function PlanSite({
  site,
  scale,
  line,
  setback,
  clip,
}: {
  site: HouseSite | undefined;
  scale: number;
  line: string;
  setback: string;
  clip?: PlanClipRect;
}) {
  if (!hasLot(site)) return null;
  const hair = planHairMm(scale);
  const inner = buildableOutline(site);
  const front = lotEdges(site).find((e) => e.side === "front");
  const centre = site.boundary.reduce(
    (s, p) => ({ x: s.x + p.x / site.boundary.length, y: s.y + p.y / site.boundary.length }),
    { x: 0, y: 0 },
  );
  let street: { x: number; y: number; angle: number } | null = null;
  if (front) {
    const mid = { x: (front.a.x + front.b.x) / 2, y: (front.a.y + front.b.y) / 2 };
    const away = { x: mid.x - centre.x, y: mid.y - centre.y };
    const len = Math.hypot(away.x, away.y) || 1;
    let angle = (Math.atan2(front.b.y - front.a.y, front.b.x - front.a.x) * 180) / Math.PI;
    if (angle > 90) angle -= 180;
    if (angle < -90) angle += 180;
    const gap = 24 * hair;
    street = { x: mid.x + (away.x / len) * gap, y: mid.y + (away.y / len) * gap, angle };
  }
  const size = 11 * hair;
  const outline = (polygon: readonly Point2[], stroke: string, width: number, dash: readonly number[]) => {
    const dasharray = dash.map((n) => n * hair).join(" ");
    if (!clip) return <polygon points={points(polygon)} fill="none" stroke={stroke} strokeWidth={width} strokeDasharray={dasharray} />;
    const period = dash.reduce((sum, n) => sum + n * hair, 0);
    return clippedOutline(polygon, clip).map(({ a, b, offset }, index) => (
      <line key={index} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={stroke} strokeWidth={width} strokeDasharray={dasharray} strokeDashoffset={-(offset % period)} />
    ));
  };
  const streetVisible = street && (!clip || (
    street.x + size * 5 >= clip.minX && street.x - size * 5 <= clip.maxX &&
    street.y + size * 5 >= clip.minY && street.y - size * 5 <= clip.maxY
  ));
  return (
    <g aria-hidden pointerEvents="none" data-hearth-plan-site>
      {inner ? outline(inner, setback, hair, [6, 4]) : null}
      {outline(site.boundary, line, hair * 1.5, [18, 4, 3, 4])}
      {street && streetVisible && (
        <text
          x={street.x}
          y={street.y}
          fontSize={size}
          letterSpacing={size * 0.3}
          textAnchor="middle"
          dominantBaseline="middle"
          fill={line}
          transform={`rotate(${street.angle} ${street.x} ${street.y})`}
        >
          STREET
        </text>
      )}
    </g>
  );
}


/** Only this lightweight layer follows the camera; the house stays untouched. */
export const ViewportPlanSite = memo(function ViewportPlanSite({ size, ...props }: Omit<Parameters<typeof PlanSite>[0], "clip"> & { size: { w: number; h: number } }) {
  const viewport = useEditorStore((s) => s.viewport);
  if (size.w <= 0 || size.h <= 0) return null;
  const scale = Math.max(viewport.scale, 0.001);
  // Overscan keeps line ends and street lettering outside the visible edge.
  const margin = 128;
  const clip = {
    minX: (-viewport.panX - margin) / scale,
    minY: (-viewport.panY - margin) / scale,
    maxX: (size.w - viewport.panX + margin) / scale,
    maxY: (size.h - viewport.panY + margin) / scale,
  };
  return <PlanSite {...props} clip={clip} />;
});
