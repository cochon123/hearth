import type { Point2 } from "@/core/geometry/points";
import type { HouseModel } from "@/core/model/types";
import { TRADE_PLANE, type ServiceTrade } from "./rules";

/** A run already sitting in the framing another run wants to use. */
export interface CavityRun {
  id: string;
  points: readonly Point2[];
  halfWidthMm: number;
}

type Family = "duct" | "pipe";

/** A duct or a pipe as the framing sees it: where it runs, how wide it is, and (for a pipe) how high above its floor. */
export interface CavityRunFact {
  id: string;
  family: Family;
  levelId: string;
  points: readonly Point2[];
  halfWidthMm: number;
  /** A pipe's height above its floor; a duct hangs in the ceiling whatever this says. */
  elevationMm?: number;
}
/** The storeys, lowest first, with the height of each. */
export interface CavityLevel {
  id: string;
  heightMm: number;
}

interface RunLike {
  id: string;
  kind: string;
  levelId: string;
  points?: Point2[];
  elevationMm?: number;
  diameterMm?: number;
  shape?: string;
  sizeMm?: [number, number];
}

/** The ducts and pipes of the old house. */
export function cavityRunsOf(model: HouseModel): CavityRunFact[] {
  const out: CavityRunFact[] = [];
  for (const el of Object.values(model.elements) as unknown as RunLike[]) {
    if (!Array.isArray(el.points) || el.points.length < 2) continue;
    if (el.kind === "hvac.duct") {
      const width = el.shape === "rectangular" && el.sizeMm ? el.sizeMm[0] : (el.diameterMm ?? 150);
      out.push({ id: el.id, family: "duct", levelId: el.levelId, points: el.points, halfWidthMm: width / 2 });
    } else if (el.kind === "plumbing.run") {
      out.push({ id: el.id, family: "pipe", levelId: el.levelId, points: el.points, halfWidthMm: (el.diameterMm ?? 20) / 2, elevationMm: el.elevationMm ?? 0 });
    }
  }
  return out;
}

export function cavityLevelsOf(model: HouseModel): CavityLevel[] {
  return [...model.levels].sort((a, b) => a.order - b.order).map((level) => ({ id: level.id, heightMm: level.heightMm }));
}

/**
 * Runs in the ceiling framing of `levelId`: its ducts and high pipes (vents),
 * plus the drains and water lines of the storey above, which hang in the
 * same joists.
 */
function ceilingRuns(runs: readonly CavityRunFact[], levels: readonly CavityLevel[], levelId: string): (CavityRun & { family: Family })[] {
  const index = levels.findIndex((level) => level.id === levelId);
  const aboveId = levels[index + 1]?.id;
  const heightMm = levels[index]?.heightMm ?? 2700;
  const out: (CavityRun & { family: Family })[] = [];
  for (const run of runs) {
    if (run.points.length < 2) continue;
    if (run.family === "duct" && run.levelId === levelId) {
      out.push({ id: run.id, points: run.points, halfWidthMm: run.halfWidthMm, family: "duct" });
    } else if (run.family === "pipe") {
      const elevation = run.elevationMm ?? 0;
      const high = run.levelId === levelId && elevation >= heightMm / 2;
      const underFloorAbove = run.levelId === aboveId && elevation < heightMm / 2;
      if (high || underFloorAbove) out.push({ id: run.id, points: run.points, halfWidthMm: run.halfWidthMm, family: "pipe" });
    }
  }
  return out;
}

/**
 * Runs a new run of `trade` on `levelId` has to keep clear of in its framing:
 * a duct keeps clear of every other duct and pipe, a pipe of every duct.
 * Pipes may run side by side, and cables pass anywhere.
 */
export function cavityNeighboursIn(runs: readonly CavityRunFact[], levels: readonly CavityLevel[], levelId: string, trade: ServiceTrade): CavityRun[] {
  if (trade === "power") return [];
  const family: Family = trade === "duct" ? "duct" : "pipe";
  let cavityLevel: string | undefined = levelId;
  if (TRADE_PLANE[trade] === "floor") cavityLevel = levels[levels.findIndex((level) => level.id === levelId) - 1]?.id;
  if (!cavityLevel) return [];
  return ceilingRuns(runs, levels, cavityLevel).filter((run) => family === "duct" || run.family === "duct");
}

/** The same for the old house. */
export function cavityNeighbours(model: HouseModel, levelId: string, trade: ServiceTrade): CavityRun[] {
  if (trade === "power") return [];
  return cavityNeighboursIn(cavityRunsOf(model), cavityLevelsOf(model), levelId, trade);
}
