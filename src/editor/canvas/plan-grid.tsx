import { useId } from "react";
import {
  PLAN_GRID_EXTENT_MM,
  PLAN_GRID_MAJOR_MM,
  PLAN_GRID_MINOR_MM,
  planGridFade,
  planHairMm,
} from "./plan-camera";

/**
 * One tiled pattern instead of a React `<line>` per cell. The camera can pan
 * without rebuilding grid nodes.
 */
export function PlanGrid({
  scale,
  minor,
  major,
}: {
  scale: number;
  minor: string;
  major: string;
}) {
  const uid = useId().replace(/:/g, "");
  const minorId = `plan-grid-minor-${uid}`;
  const majorId = `plan-grid-major-${uid}`;
  const { fade, minorFade } = planGridFade(scale);
  if (fade < 0.02) return <g aria-hidden />;

  const hair = planHairMm(scale);
  const extent = PLAN_GRID_EXTENT_MM;
  const size = extent * 2;

  return (
    <g aria-hidden pointerEvents="none">
      <defs>
        <pattern
          id={minorId}
          patternUnits="userSpaceOnUse"
          width={PLAN_GRID_MINOR_MM}
          height={PLAN_GRID_MINOR_MM}
        >
          <path
            d={`M ${PLAN_GRID_MINOR_MM} 0 L 0 0 0 ${PLAN_GRID_MINOR_MM}`}
            fill="none"
            stroke={minor}
            strokeWidth={hair}
          />
        </pattern>
        <pattern
          id={majorId}
          patternUnits="userSpaceOnUse"
          width={PLAN_GRID_MAJOR_MM}
          height={PLAN_GRID_MAJOR_MM}
        >
          <path
            d={`M ${PLAN_GRID_MAJOR_MM} 0 L 0 0 0 ${PLAN_GRID_MAJOR_MM}`}
            fill="none"
            stroke={major}
            strokeWidth={hair * 1.2}
          />
        </pattern>
      </defs>
      {minorFade >= 0.02 ? (
        <rect
          x={-extent}
          y={-extent}
          width={size}
          height={size}
          fill={`url(#${minorId})`}
          opacity={minorFade}
        />
      ) : null}
      <rect
        x={-extent}
        y={-extent}
        width={size}
        height={size}
        fill={`url(#${majorId})`}
        opacity={fade}
      />
    </g>
  );
}
