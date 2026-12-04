import { boundsOf, prismDistanceMm, prismsOverlap } from "./geometry";
import type {
  SpatialBody,
  SpatialHit,
  SpatialPairRule,
  SpatialScanResult,
} from "./types";

const DEFAULT_CELL_MM = 1500;

function cellsFor(body: SpatialBody, expandMm: number, cellMm: number): string[] {
  const b = boundsOf(body);
  const x0 = Math.floor((b.minX - expandMm) / cellMm);
  const x1 = Math.floor((b.maxX + expandMm) / cellMm);
  const y0 = Math.floor((b.minY - expandMm) / cellMm);
  const y1 = Math.floor((b.maxY + expandMm) / cellMm);
  const z0 = Math.floor((body.zMinMm - expandMm) / cellMm);
  const z1 = Math.floor((body.zMaxMm + expandMm) / cellMm);
  const out: string[] = [];
  for (let x = x0; x <= x1; x += 1) {
    for (let y = y0; y <= y1; y += 1) {
      for (let z = z0; z <= z1; z += 1) out.push(`${x}:${y}:${z}`);
    }
  }
  return out;
}

function categorySet(values: readonly string[]): ReadonlySet<string> {
  return new Set(values);
}

/** Uniform-grid broad phase followed by exact polygon/prism checks. */
export function scanSpatialRules(
  bodies: readonly SpatialBody[],
  rules: readonly SpatialPairRule[],
  cellMm = DEFAULT_CELL_MM,
): SpatialScanResult {
  const hits = new Map<string, SpatialHit>();
  let candidatePairs = 0;
  let exactChecks = 0;

  for (const rule of rules) {
    const aCategories = categorySet(rule.categoriesA);
    const bCategories = categorySet(rule.categoriesB);
    const left = bodies.filter((body) => aCategories.has(body.category));
    const right = bodies.filter((body) => bCategories.has(body.category));
    const grid = new Map<string, SpatialBody[]>();
    for (const body of right) {
      for (const cell of cellsFor(body, 0, cellMm)) {
        const list = grid.get(cell);
        if (list) list.push(body);
        else grid.set(cell, [body]);
      }
    }

    const reach = rule.mode === "clearance" ? Math.max(0, rule.clearanceMm ?? 0) : 0;
    const seenBodyPairs = new Set<string>();
    for (const a of left) {
      const nearby = new Set<SpatialBody>();
      for (const cell of cellsFor(a, reach, cellMm)) {
        for (const body of grid.get(cell) ?? []) nearby.add(body);
      }
      for (const b of nearby) {
        if (a.id === b.id || a.elementId === b.elementId) continue;
        const bodyKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
        if (seenBodyPairs.has(bodyKey)) continue;
        seenBodyPairs.add(bodyKey);
        candidatePairs += 1;
        exactChecks += 1;

        const distanceMm = prismDistanceMm(a, b);
        const matched = rule.mode === "collision"
          ? prismsOverlap(a, b, rule.toleranceMm ?? 0)
          : distanceMm + (rule.toleranceMm ?? 0) < (rule.clearanceMm ?? 0);
        if (!matched) continue;

        const elementPair = a.elementId < b.elementId
          ? `${a.elementId}|${b.elementId}`
          : `${b.elementId}|${a.elementId}`;
        const hitKey = `${rule.id}|${elementPair}`;
        const previous = hits.get(hitKey);
        if (!previous || distanceMm < previous.distanceMm) {
          hits.set(hitKey, { ruleId: rule.id, severity: rule.severity, a, b, distanceMm });
        }
      }
    }
  }

  return {
    hits: [...hits.values()],
    stats: { bodies: bodies.length, candidatePairs, exactChecks },
  };
}
