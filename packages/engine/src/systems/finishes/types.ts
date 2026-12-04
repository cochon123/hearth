import type { BaseElement } from "@/core/model/elements";
import type { Point2 } from "@/core/geometry/points";
import type { FinishMaterialId } from "./catalog";

/**
 * Which surface of a host element a finish covers.
 *
 * - wall: `left` / `right` faces. Left is the side on your left hand when
 *   walking from `a` to `b` on the plan as drawn (x right, y down), i.e. the
 *   side the normal `(dy, -dx)` points to. Use `wallSideToward` to pick one.
 * - room: `floor`, `ceiling`, and `walls` (every wall face bounding the room,
 *   unless that face has its own finish).
 * - door: `leaf`, `frame`. window: `frame`.
 * - roof: `covering`.
 * - furnishings, fixtures: `body` (main material) and `accent` (legs, handles, trim).
 */
export const FINISH_SURFACES = [
  "left",
  "right",
  "floor",
  "ceiling",
  "walls",
  "leaf",
  "frame",
  "covering",
  "body",
  "accent",
] as const;

export type FinishSurface = (typeof FINISH_SURFACES)[number];

export type WallSide = "left" | "right";

export interface FinishElement extends BaseElement {
  kind: "finishes.finish";
  systemId: "finishes";
  /** The element whose surface this covers. Deleting it deletes the finish. */
  hostId: string;
  surface: FinishSurface;
  materialId: FinishMaterialId;
  /** `#rrggbb`. Omitted: the material's natural colour. */
  color?: string;
  /**
   * Wall faces and room walls only: the finish runs from the floor up to
   * this height (tile to 1200, shower tile to 2100). Above it the next finish
   * in the chain shows. Omitted: full height.
   */
  upToMm?: number;
  /** Floors: lay direction of planks or tiles, degrees on the plan. */
  rotationDeg?: number;
}

declare module "@/core/model/elements" {
  interface ElementKindMap {
    "finishes.finish": FinishElement;
  }
}

export interface ResolvedFinish {
  materialId: FinishMaterialId;
  /** Always resolved: chosen colour or the material's natural colour. */
  color: string;
  /** Top of this band above the surface's own floor, mm. Omitted: to the top. */
  upToMm?: number;
  rotationDeg?: number;
  /**
   * chosen: a finish on this exact surface. room: the room's `walls` finish.
   * envelope: the house build-up (cladding, roof covering). default: Hearth's
   * pick for the room type.
   */
  source: "chosen" | "room" | "envelope" | "default";
  finishId?: string;
}

/** Bands from the floor up. Never empty; the last band has no `upToMm`. */
export type FinishStack = ResolvedFinish[];

export interface FinishResolver {
  surface(hostId: string, surface: FinishSurface, at?: Point2): FinishStack;
  wallSegments?(wallId: string, side: WallSide): { fromMm: number; toMm: number; roomId: string | null; stack: FinishStack }[];
}

/** Left-hand unit normal of a→b on the plan (y down). */
export function wallLeftNormal(a: Point2, b: Point2): Point2 {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: dy / len, y: -dx / len };
}

/** The face of wall a→b that looks toward `point` (plan mm). */
export function wallSideToward(a: Point2, b: Point2, point: Point2): WallSide {
  const n = wallLeftNormal(a, b);
  return (point.x - a.x) * n.x + (point.y - a.y) * n.y >= 0 ? "left" : "right";
}
