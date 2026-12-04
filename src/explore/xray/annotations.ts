/**
 * Annotations stay in plan millimetres until the walkthrough draws them.
 * This is the conversion, independent of whether x-ray is on.
 */

import { type Units } from "@hearth/compiler";
import { xrayLength, type VisitBuilding } from "@hearth/scene";
import { polygonArea } from "@/core/geometry/polygons";

import type { ExploreAnnotation, PlanPoint } from "@/explore/contracts";
import { planToWorld } from "@/three/geometry";
import { roomVisualCentre } from "./specs";

export const ZONE_HEIGHT_MM = 2100;

export type World = readonly [number, number, number];

/** Plan millimetres, plus height above that storey's floor, in world metres. */
export function planPointToWorld(
  model: VisitBuilding,
  point: PlanPoint,
  fallbackLevelId: string | null,
): World {
  const levelId = point.levelId ?? fallbackLevelId;
  const level = levelId ? model.levels.find(l => l.id === levelId) : model.levels[0];
  const elevation = (level?.elevationMm ?? 0) + (point.heightMm ?? 0);
  return planToWorld(point.x, point.y, elevation);
}

export interface MeasureWorld {
  id: string;
  a: World;
  b: World;
  label: string;
  lengthMm: number;
}

/** A measure string. The length is the straight distance, unless a label was given. */
export function measureWorld(
  model: VisitBuilding,
  from: PlanPoint,
  to: PlanPoint,
  label: string | undefined,
  fallbackLevelId: string | null,
  id: string,
  units: Units = "metric",
): MeasureWorld {
  const a = planPointToWorld(model, from, fallbackLevelId);
  const b = planPointToWorld(model, to, fallbackLevelId);
  const lengthMm = Math.hypot((b[0] - a[0]) * 1000, (b[1] - a[1]) * 1000, (b[2] - a[2]) * 1000);
  const written = label?.trim();
  return {
    id,
    a,
    b,
    lengthMm,
    label: written ? written : xrayLength(lengthMm, units),
  };
}

export interface ZoneWorld {
  id: string;
  levelId: string;
  polygon: readonly { x: number; y: number }[];
  /** Floor elevation, millimetres above the ground. */
  baseMm: number;
  heightMm: number;
  color?: string;
  label?: string;
  labelAt: World;
}

/** Keep clearance zones on their named floor, including concave outlines. */
export function zoneWorld(
  model: VisitBuilding,
  zone: Extract<ExploreAnnotation, { type: "zone" }>,
): ZoneWorld | null {
  if (zone.polygon.length < 3 || polygonArea(zone.polygon) < 1) return null;
  const level = model.levels.find(l => l.id === zone.levelId);
  if (!level) return null;
  const baseMm = level?.elevationMm ?? 0;
  const heightMm = Math.max(1, zone.heightMm ?? ZONE_HEIGHT_MM);
  const centre = roomVisualCentre(zone.polygon);
  return {
    id: zone.id,
    levelId: zone.levelId,
    polygon: zone.polygon,
    baseMm,
    heightMm,
    color: zone.color,
    label: zone.label,
    labelAt: planToWorld(centre.x, centre.y, baseMm + heightMm * 0.55),
  };
}
