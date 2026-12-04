import { addToGroup } from "@/systems/groups";
import { distance, type Point2 } from "@/core/geometry/points";
import { projectPointOnSegment } from "@/core/geometry/segments";
import { isHostedOpening } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";
import { houseClimate, type ClimatePreset } from "@/core/model/settings";
import { tradeContextIn } from "./router";
import { zoneRule, type ServiceTrade } from "./rules";
import { serviceSpace, type ServiceSpace } from "./space";

export interface Riser {
  point: Point2;
  /** Unit direction of the host wall, for setting pipes side by side. */
  along: Point2;
}

/** Keep a riser clear of wall ends and door or window jambs. */
const JAMB_CLEAR_MM = 150;

/**
 * Where a vertical run can climb between storeys: inside a wall that stands
 * on every storey it passes, clear of doors and windows, in a wall the trade
 * may use (no water in a cold outside wall). Nearest to `near`.
 */
export function riserPoint(
  model: HouseModel,
  levelIds: readonly string[],
  trade: ServiceTrade,
  near: Point2,
  /** Points already taken in a wall (a stack, another riser): keep this far clear of them. */
  avoid: readonly Point2[] = [],
  avoidMm = 250,
): Riser | null {
  if (levelIds.length === 0) return null;
  const openings = new Map<string, [number, number][]>();
  for (const el of Object.values(model.elements)) {
    if (!isHostedOpening(el)) continue;
    addToGroup(openings, el.wallId, [el.offsetMm - JAMB_CLEAR_MM, el.offsetMm + el.widthMm + JAMB_CLEAR_MM]);
  }
  const climate = houseClimate(model.settings);
  return riserPointIn(levelIds.map((id) => serviceSpace(model, id)), climate, openings, trade, near, avoid, avoidMm);
}

/**
 * `riserPoint` on plain facts: the spaces of the storeys the run passes (lowest first), the climate, and the stretches of each wall (along it, jamb clearance included) that a door or window
 * takes. The old house and the compiled building both make them.
 */
export function riserPointIn(
  spaces: readonly ServiceSpace[],
  climate: ClimatePreset,
  openings: ReadonlyMap<string, readonly (readonly [number, number])[]>,
  trade: ServiceTrade,
  near: Point2,
  avoid: readonly Point2[] = [],
  avoidMm = 250,
): Riser | null {
  if (spaces.length === 0) return null;
  const contexts = spaces.map((space) => tradeContextIn(climate, space, trade));
  const lawful = (p: Point2) =>
    avoid.every((q) => distance(p, q) >= avoidMm) &&
    spaces.every((space, k) => {
      const band = space.wallAt(p);
      if (!band) return false;
      const along = projectPointOnSegment(p, band.wall.a, band.wall.b).offsetMm;
      if ((openings.get(band.wall.id) ?? []).some(([lo, hi]) => along > lo && along < hi)) return false;
      const zone = { kind: "wall" as const, wall: band.wall, external: band.wall.wallRole === "external" };
      const rule = zoneRule(trade, zone, contexts[k]!);
      return rule.cost !== null && !rule.flag;
    });

  let best: Riser | null = null;
  let bestD = Infinity;
  for (const space of spaces) {
    for (const { wall } of space.walls) {
      const length = distance(wall.a, wall.b);
      if (length < JAMB_CLEAR_MM * 2) continue;
      const along = projectPointOnSegment(near, wall.a, wall.b).offsetMm;
      const cuts = [along, along - avoidMm - 50, along + avoidMm + 50, ...(openings.get(wall.id) ?? []).flat()];
      for (const cut of cuts) {
        const offset = Math.min(length - JAMB_CLEAR_MM, Math.max(JAMB_CLEAR_MM, cut));
        const t = offset / length;
        const p = { x: wall.a.x + (wall.b.x - wall.a.x) * t, y: wall.a.y + (wall.b.y - wall.a.y) * t };
        const d = distance(p, near);
        if (d < bestD && lawful(p)) {
          best = { point: p, along: { x: (wall.b.x - wall.a.x) / length, y: (wall.b.y - wall.a.y) / length } };
          bestD = d;
        }
      }
    }
  }
  return best;
}

/** Storeys a vertical run passes between two storeys, both included. */
export function levelsBetween(model: HouseModel, a: string, b: string): string[] {
  const ordered = [...model.levels].sort((x, y) => x.order - y.order).map((level) => level.id);
  const i = ordered.indexOf(a);
  const j = ordered.indexOf(b);
  if (i < 0 || j < 0) return [a, b].filter((id, k, all) => all.indexOf(id) === k);
  return ordered.slice(Math.min(i, j), Math.max(i, j) + 1);
}
