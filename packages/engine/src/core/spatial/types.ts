import type { Point2 } from "@/core/geometry/points";
import type { IssueSeverity } from "@/core/validation/types";

/** A vertical prism in world millimetres. The footprint may be concave. */
export interface SpatialBody {
  id: string;
  elementId: string;
  levelId: string;
  category: string;
  label: string;
  footprint: readonly Point2[];
  zMinMm: number;
  zMaxMm: number;
}

export interface SpatialPairRule {
  id: string;
  categoriesA: readonly string[];
  categoriesB: readonly string[];
  mode: "collision" | "clearance";
  severity: IssueSeverity;
  /** Required 3D separation for clearance rules. */
  clearanceMm?: number;
  /** Small penetrations below this depth are treated as drawing noise. */
  toleranceMm?: number;
}

export interface SpatialHit {
  ruleId: string;
  severity: IssueSeverity;
  a: SpatialBody;
  b: SpatialBody;
  /** Zero for an intersection; otherwise the shortest approximate 3D gap. */
  distanceMm: number;
}

export interface SpatialScanStats {
  bodies: number;
  candidatePairs: number;
  exactChecks: number;
}

export interface SpatialScanResult {
  hits: SpatialHit[];
  stats: SpatialScanStats;
}
