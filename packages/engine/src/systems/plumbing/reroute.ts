import type { Point2 } from "@/core/geometry/points";
import type { HouseModel } from "@/core/model/types";
import { routeService, type ServiceTrade } from "@/systems/services";
import type { RunType } from "./catalog";
import { isPlumbingFixture, isPlumbingRun, isPlumbingStack, type PlumbingRunElement } from "./elements";

export function plumbingTrade(runType: RunType): ServiceTrade {
  if (runType === "drain") return "drain";
  if (runType === "vent") return "vent";
  return "water";
}

/** Where the run meets its element on this storey, else where it was drawn to. */
function terminal(model: HouseModel, run: PlumbingRunElement, id: string | undefined, drawn: Point2): Point2 {
  const el = id ? model.elements[id] : undefined;
  if (el && (isPlumbingFixture(el) || isPlumbingStack(el)) && el.levelId === run.levelId) return el.position;
  return drawn;
}

const cache = new WeakMap<HouseModel, Map<string, Point2[] | null>>();

/** Lawful path between the run's two ends, or null when none exists. */
export function reroutedRunPoints(model: HouseModel, runId: string): Point2[] | null {
  let byId = cache.get(model);
  if (!byId) {
    byId = new Map();
    cache.set(model, byId);
  }
  if (byId.has(runId)) return byId.get(runId)!;
  const run = model.elements[runId];
  let points: Point2[] | null = null;
  if (run && isPlumbingRun(run) && run.points.length >= 2) {
    const from = terminal(model, run, run.fromId, run.points[0]!);
    const to = terminal(model, run, run.toId, run.points[run.points.length - 1]!);
    points = routeService(model, run.levelId, plumbingTrade(run.runType), from, to, {
      depthMm: run.diameterMm,
      ignoreIds: [run.id],
    });
  }
  byId.set(runId, points);
  return points;
}
