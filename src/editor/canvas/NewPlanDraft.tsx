"use client";

import { memo } from "react";
import { formatModelLength } from "@/core/geometry/units";
import { midpoint } from "@/core/geometry/points";
import type { HouseModel } from "@/core/model/types";
import { PLAN_ACCENT_FILL, PlanDimLabel } from "@/systems/plan-label";
import type { ToolDraft } from "@/systems/contract";
import type { Preview } from "./new-plan-preview";

const ACCENT = "var(--plan-accent)";

/**
 * The marks of a gesture in progress on the compiler's plan: where the wall being drawn starts and ends and how long it is, the corners of a room being drawn and what closing it would
 * enclose, the place a door or window would take on its wall. They are the person's own marks, drawn in the accent on top of the drawing and the same size on screen at every zoom, and they
 * are drawn from the gesture alone, so they follow the pointer however large the house is. What the gesture would build (the wall with its poché, the room named and measured, the door cut into its
 * wall) is the drawing underneath, when the house is small enough for the compiler to keep up (`new-plan-preview.ts`). Not interactive.
 */
export const NewPlanDraft = memo(function NewPlanDraft({
  model,
  draft,
  opening,
  fixture,
  device,
  pixelsPerMm,
}: {
  model: HouseModel;
  draft: ToolDraft | null;
  opening: Preview["opening"] | null;
  /** The plumbing fixture about to be placed. */
  fixture?: Preview["fixture"] | null;
  /** The electrical device about to be placed. */
  device?: Preview["device"] | null;
  pixelsPerMm: number;
}) {
  const dot = (p: { x: number; y: number }, key: string | number, fill = ACCENT) => <circle key={key} cx={p.x} cy={p.y} r={5 / pixelsPerMm} fill={fill} />;
  const stroke = 2 / pixelsPerMm;
  const marks: React.ReactNode[] = [];
  if (draft?.toolId === "wall" && draft.points.length >= 1) {
    const [a, b] = draft.points;
    if (!b) marks.push(dot(a!, "a"));
    else {
      const len = Math.hypot(b.x - a!.x, b.y - a!.y);
      const mid = midpoint(a!, b);
      marks.push(
        <line key="line" x1={a!.x} y1={a!.y} x2={b.x} y2={b.y} stroke={ACCENT} strokeWidth={stroke} strokeDasharray={`${8 / pixelsPerMm} ${5 / pixelsPerMm}`} />,
        dot(a!, "a"),
        dot(b, "b"),
        <PlanDimLabel key="len" x={mid.x} y={mid.y - 120} pixelsPerMm={pixelsPerMm} fill={PLAN_ACCENT_FILL}>
          {formatModelLength(model, len)}
        </PlanDimLabel>,
      );
    }
  } else if (draft?.toolId === "room" && draft.points.length >= 1) {
    const pts = draft.points.map((p) => `${p.x},${p.y}`).join(" ");
    if (draft.points.length >= 3) marks.push(<polygon key="fill" points={pts} fill="color-mix(in srgb, var(--plan-accent) 14%, transparent)" stroke="none" />);
    if (draft.points.length >= 2) marks.push(<polyline key="line" points={pts} fill="none" stroke={ACCENT} strokeWidth={stroke} strokeDasharray={`${8 / pixelsPerMm} ${4 / pixelsPerMm}`} />);
    draft.points.forEach((p, i) => marks.push(dot(p, i, i === 0 ? "var(--plan-label)" : ACCENT)));
  }
  if (draft?.toolId === "run" && draft.points.length >= 1) {
    const hover = (draft.meta as { hover?: { x: number; y: number } } | undefined)?.hover;
    const pts = hover ? [...draft.points, hover] : draft.points;
    if (pts.length === 1) marks.push(dot(pts[0]!, "a"));
    else {
      const a = pts[pts.length - 2]!, b = pts[pts.length - 1]!;
      const mid = midpoint(a, b);
      marks.push(
        <polyline key="run" points={pts.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke={ACCENT} strokeWidth={stroke * 1.5} strokeDasharray={`${8 / pixelsPerMm} ${5 / pixelsPerMm}`} strokeLinecap="round" strokeLinejoin="round" />,
        ...pts.map((p, i) => dot(p, i, i === 0 ? "#fff" : ACCENT)),
        <PlanDimLabel key="runlen" x={mid.x} y={mid.y - 100} pixelsPerMm={pixelsPerMm} fill={PLAN_ACCENT_FILL}>
          {formatModelLength(model, Math.hypot(b.x - a.x, b.y - a.y))}
        </PlanDimLabel>,
      );
    }
  }
  if ((draft?.toolId === "electrical.wire" || draft?.toolId === "duct") && draft.points.length >= 1) {
    const meta = (draft.meta ?? {}) as { hoverX?: number; hoverY?: number };
    const pts = typeof meta.hoverX === "number" && typeof meta.hoverY === "number" ? [...draft.points, { x: meta.hoverX, y: meta.hoverY }] : draft.points;
    if (pts.length >= 2) marks.push(<polyline key="wire" points={pts.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke={ACCENT} strokeWidth={stroke * 1.5} strokeDasharray={`${8 / pixelsPerMm} ${4 / pixelsPerMm}`} strokeLinecap="round" strokeLinejoin="round" />);
    pts.forEach((p, i) => marks.push(dot(p, `w${i}`, i === 0 ? "#fff" : ACCENT)));
  }
  if (device) marks.push(<circle key="device" cx={device.position.x} cy={device.position.y} r={9 / pixelsPerMm} fill="color-mix(in srgb, var(--plan-accent) 18%, transparent)" stroke={ACCENT} strokeWidth={stroke} />);
  if (fixture) {
    marks.push(
      <rect
        key="fixture"
        x={-fixture.depthMm / 2}
        y={-fixture.widthMm / 2}
        width={fixture.depthMm}
        height={fixture.widthMm}
        transform={`translate(${fixture.position.x} ${fixture.position.y}) rotate(${fixture.rotation})`}
        fill="color-mix(in srgb, var(--plan-accent) 14%, transparent)"
        stroke={ACCENT}
        strokeWidth={stroke}
        strokeDasharray={`${6 / pixelsPerMm} ${4 / pixelsPerMm}`}
      />,
    );
  }
  if (opening) {
    const wall = model.elements[opening.wallId] as { a: { x: number; y: number }; b: { x: number; y: number }; thicknessMm: number } | undefined;
    if (wall) {
      const len = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) || 1;
      const u = { x: (wall.b.x - wall.a.x) / len, y: (wall.b.y - wall.a.y) / len };
      const n = { x: -u.y, y: u.x };
      const half = wall.thicknessMm / 2 + 60;
      const at = (d: number, k: number) => ({ x: wall.a.x + u.x * d + n.x * k, y: wall.a.y + u.y * d + n.y * k });
      const end = Math.min(len, opening.offsetMm + opening.widthMm);
      const ring = [at(opening.offsetMm, -half), at(end, -half), at(end, half), at(opening.offsetMm, half)];
      marks.push(<polygon key="opening" points={ring.map((p) => `${p.x},${p.y}`).join(" ")} fill="color-mix(in srgb, var(--plan-accent) 18%, transparent)" stroke={ACCENT} strokeWidth={stroke} />);
    }
  }
  if (marks.length === 0) return null;
  return (
    <g data-hearth-new-plan-draft="true" pointerEvents="none">
      {marks}
    </g>
  );
});
