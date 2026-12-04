/**
 * The old shape's measuring of the load path and of a beam's ends: what the auto framer and the readiness ledger read of a house drawn as elements. The editor's structure findings are not made
 * here: they are read off the building's structure product (`@hearth/checks`).
 */
import { distance } from "@/core/geometry/points";
import { distanceToSegment } from "@/core/geometry/segments";
import { isBeam, isPost, isWall } from "@/core/model/guards";
import { wallLengthOf } from "@/core/model/queries";
import { LOAD_PATH_SAMPLE_SPACING_MM, LOAD_PATH_TOLERANCE_MM, analyzeFraming, type FramingAnalysis } from "@/core/structure/framing";
import type { HouseModel } from "@/core/model/types";

export { LOAD_PATH_SAMPLE_SPACING_MM, LOAD_PATH_TOLERANCE_MM };

/** A post this far off its storey height is worth a look. */
export const POST_HEIGHT_TOLERANCE_MM = 100;

/**
 * What the load-path check measured about one bearing wall or post above the lowest
 * storey. `unsupportedMm` is the longest run of a wall with no support below within
 * `LOAD_PATH_TOLERANCE_MM`; for a post it is how far the nearest support below is
 * (0 when one is in reach). `unsupportedMm` over the tolerance is what the finding says.
 */
export interface LoadPathMeasure {
  elementId: string;
  kind: "wall" | "post";
  levelId: string;
  levelName: string;
  /** Wall: longest stretch with nothing in reach below. Post: distance to the nearest support, 0 when in reach. */
  unsupportedMm: number;
  /** For a wall, how long it is; for a post, 0. */
  lengthMm: number;
  /** Nothing at all on the level below could hold it. */
  nothingBelow: boolean;
  supported: boolean;
}

/**
 * Load-path check: every load-bearing wall or post above the ground floor
 * must land on structure below (a load-bearing wall, beam, or post within
 * tolerance). Floating structure is the fastest way to fail a structural
 * review. Lenient on purpose — 400 mm tolerance, no load math.
 *
 * This is the measuring half: the findings below are made from it.
 */
export function measureLoadPath(model: HouseModel, analysis: FramingAnalysis = analyzeFraming(model)): LoadPathMeasure[] {
  const out: LoadPathMeasure[] = [];
  const bearing = analysis.bearingWallIds;
  const sorted = [...model.levels].sort((a, b) => a.elevationMm - b.elevationMm);

  /** Distance from `p` to the nearest support on the level, measured to the face of a wall. */
  const nearestSupportMm = (levelId: string, p: { x: number; y: number }): number => {
    let nearest = Infinity;
    for (const el of Object.values(model.elements)) {
      if (el.levelId !== levelId) continue;
      if (isWall(el)) {
        if (!bearing.has(el.id)) continue;
        nearest = Math.min(nearest, distanceToSegment(p, el.a, el.b) - el.thicknessMm / 2);
      } else if (isBeam(el)) {
        nearest = Math.min(nearest, distanceToSegment(p, el.a, el.b));
      } else if (isPost(el)) {
        nearest = Math.min(nearest, distance(p, el.position));
      }
    }
    return nearest;
  };
  const supported = (levelId: string, p: { x: number; y: number }): boolean =>
    nearestSupportMm(levelId, p) <= LOAD_PATH_TOLERANCE_MM;

  for (let i = 1; i < sorted.length; i += 1) {
    const below = sorted[i - 1]!.id;
    const level = sorted[i]!;
    const anythingBelow = Object.values(model.elements).some(
      (el) => el.levelId === below && ((isWall(el) && bearing.has(el.id)) || isBeam(el) || isPost(el)),
    );
    for (const el of Object.values(model.elements)) {
      if (el.levelId !== level.id) continue;
      // This geometric check catches long gaps. It does not calculate loads
      // or verify joists, connections, or member capacity.
      if (isWall(el) && bearing.has(el.id)) {
        const length = wallLengthOf(el);
        if (length < 1) continue;
        const steps = Math.max(1, Math.ceil(length / LOAD_PATH_SAMPLE_SPACING_MM));
        const stepLength = length / steps;
        let unsupportedRun = 0;
        let maximumUnsupportedRun = 0;
        for (let sample = 0; sample < steps; sample += 1) {
          const distanceAlong = (sample + 0.5) * stepLength;
          const point = {
            x: el.a.x + ((el.b.x - el.a.x) * distanceAlong) / length,
            y: el.a.y + ((el.b.y - el.a.y) * distanceAlong) / length,
          };
          if (supported(below, point)) {
            unsupportedRun = 0;
          } else {
            unsupportedRun += stepLength;
            maximumUnsupportedRun = Math.max(maximumUnsupportedRun, unsupportedRun);
          }
        }
        out.push({
          elementId: el.id,
          kind: "wall",
          levelId: level.id,
          levelName: level.name,
          unsupportedMm: maximumUnsupportedRun,
          lengthMm: length,
          nothingBelow: !anythingBelow,
          supported: maximumUnsupportedRun <= LOAD_PATH_TOLERANCE_MM,
        });
      } else if (isPost(el)) {
        const gap = nearestSupportMm(below, el.position);
        out.push({
          elementId: el.id,
          kind: "post",
          levelId: level.id,
          levelName: level.name,
          unsupportedMm: gap <= LOAD_PATH_TOLERANCE_MM ? 0 : gap,
          lengthMm: 0,
          nothingBelow: !anythingBelow,
          supported: gap <= LOAD_PATH_TOLERANCE_MM,
        });
      }
    }
  }
  return out;
}


export function beamEndSupported(
  model: HouseModel,
  bearing: ReadonlySet<string>,
  beam: { id: string; levelId: string; widthMm: number; a: { x: number; y: number }; b: { x: number; y: number } },
  point: { x: number; y: number },
): boolean {
  return Object.values(model.elements).some((element) => {
    if (element.levelId !== beam.levelId || element.id === beam.id) return false;
    if (isPost(element)) return distance(point, element.position) <= LOAD_PATH_TOLERANCE_MM;
    if (isBeam(element)) return distanceToSegment(point, element.a, element.b) <= LOAD_PATH_TOLERANCE_MM + beam.widthMm / 2;
    return isWall(element) && bearing.has(element.id) &&
      distanceToSegment(point, element.a, element.b) <= LOAD_PATH_TOLERANCE_MM + element.thicknessMm / 2;
  });
}
