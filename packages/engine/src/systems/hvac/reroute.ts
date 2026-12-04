import type { Point2 } from "@/core/geometry/points";
import type { HouseModel } from "@/core/model/types";
import { routeService } from "@/systems/services";
import { isHvacDuct, type HvacDuctElement } from "./elements";

/** How much ceiling depth the duct takes. */
export function ductDepthMm(duct: Pick<HvacDuctElement, "shape" | "sizeMm" | "diameterMm">): number {
  if (duct.shape === "rectangular" && duct.sizeMm) return duct.sizeMm[1];
  return duct.diameterMm ?? duct.sizeMm?.[1] ?? 150;
}

/** How much ceiling width the duct takes in plan. */
export function ductWidthMm(duct: Pick<HvacDuctElement, "shape" | "sizeMm" | "diameterMm">): number {
  if (duct.shape === "rectangular" && duct.sizeMm) return duct.sizeMm[0];
  return duct.diameterMm ?? duct.sizeMm?.[0] ?? 150;
}

const cache = new WeakMap<HouseModel, Map<string, Point2[] | null>>();

/** Lawful path between the duct's two ends, or null when none exists. */
export function reroutedDuctPoints(model: HouseModel, ductId: string): Point2[] | null {
  let byId = cache.get(model);
  if (!byId) {
    byId = new Map();
    cache.set(model, byId);
  }
  if (byId.has(ductId)) return byId.get(ductId)!;
  const duct = model.elements[ductId];
  let points: Point2[] | null = null;
  if (duct && isHvacDuct(duct) && duct.points.length >= 2) {
    points = routeService(model, duct.levelId, "duct", duct.points[0]!, duct.points[duct.points.length - 1]!, {
      depthMm: ductDepthMm(duct),
      widthMm: ductWidthMm(duct),
      ignoreIds: [duct.id],
    });
  }
  byId.set(ductId, points);
  return points;
}
