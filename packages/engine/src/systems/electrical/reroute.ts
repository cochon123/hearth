import { distance, type Point2 } from "@/core/geometry/points";
import type { HouseModel } from "@/core/model/types";
import { routeServiceThrough } from "@/systems/services";
import { isElectricalDevice, isElectricalWireRun } from "./elements";
import { deviceWorldPosition } from "./position";

/** A drawn vertex this close to a device is where the cable feeds it. */
const DEVICE_TOUCH_MM = 30;

const cache = new WeakMap<HouseModel, Map<string, Point2[] | null>>();

/**
 * Lawful path for a cable that still visits every device it was drawn
 * through, in the same order. Null when no lawful path exists.
 */
export function reroutedWirePoints(model: HouseModel, wireId: string): Point2[] | null {
  let byId = cache.get(model);
  if (!byId) {
    byId = new Map();
    cache.set(model, byId);
  }
  if (byId.has(wireId)) return byId.get(wireId)!;
  const wire = model.elements[wireId];
  let points: Point2[] | null = null;
  if (wire && isElectricalWireRun(wire) && wire.points.length >= 2) {
    const devices = Object.values(model.elements)
      .filter(isElectricalDevice)
      .filter((d) => d.levelId === wire.levelId && (!wire.circuitId || d.circuitId === wire.circuitId))
      .map((d) => deviceWorldPosition(d, model));
    const inner = wire.points
      .slice(1, -1)
      .filter((p) => devices.some((d) => distance(d, p) <= DEVICE_TOUCH_MM));
    const waypoints = [wire.points[0]!, ...inner, wire.points[wire.points.length - 1]!];
    points = routeServiceThrough(model, wire.levelId, "power", waypoints);
  }
  byId.set(wireId, points);
  return points;
}
