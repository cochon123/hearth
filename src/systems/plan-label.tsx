import type { ReactNode } from "react";

/** Theme-aware via `--plan-*` set on the plan SVG. */
export const PLAN_LABEL_FILL = "var(--plan-label)";
/** Secondary mono / area text. */
export const PLAN_DIM_FILL = "var(--plan-dim)";
/** Dimension / accent labels. */
export const PLAN_ACCENT_FILL = "var(--plan-accent)";

export function PlanLabelGroup({
  x,
  y,
  pixelsPerMm,
  children,
}: {
  x: number;
  y: number;
  pixelsPerMm: number;
  children: ReactNode;
}) {
  const k = 1 / Math.max(pixelsPerMm, 1e-6);
  return (
    <g transform={`translate(${x} ${y}) scale(${k})`} style={{ pointerEvents: "none" }}>
      {children}
    </g>
  );
}

export function PlanLabel({
  x,
  y,
  pixelsPerMm,
  children,
  fill = PLAN_LABEL_FILL,
  fontSize = 11,
  fontFamily,
  fontWeight,
  letterSpacing,
  textAnchor = "middle",
  dy = 0,
}: {
  x: number;
  y: number;
  pixelsPerMm: number;
  children: ReactNode;
  fill?: string;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: number | string;
  letterSpacing?: string;
  textAnchor?: "start" | "middle" | "end";
  dy?: number;
}) {
  return (
    <PlanLabelGroup x={x} y={y} pixelsPerMm={pixelsPerMm}>
      <text
        y={dy}
        textAnchor={textAnchor}
        fill={fill}
        fontSize={fontSize}
        fontFamily={fontFamily ?? "var(--font-geist-sans), system-ui, sans-serif"}
        fontWeight={fontWeight}
        style={letterSpacing ? { letterSpacing } : undefined}
      >
        {children}
      </text>
    </PlanLabelGroup>
  );
}

export function PlanDimLabel({
  x,
  y,
  pixelsPerMm,
  children,
  fill = PLAN_ACCENT_FILL,
  fontSize = 10,
}: {
  x: number;
  y: number;
  pixelsPerMm: number;
  children: ReactNode;
  fill?: string;
  fontSize?: number;
}) {
  return (
    <PlanLabel
      x={x}
      y={y}
      pixelsPerMm={pixelsPerMm}
      fill={fill}
      fontSize={fontSize}
      fontFamily="var(--font-geist-mono), ui-monospace, monospace"
    >
      {children}
    </PlanLabel>
  );
}
