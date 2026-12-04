import { visitHighlight as elementHighlight } from "@hearth/scene";
export { visitHighlight as elementHighlight } from "@hearth/scene";
import type { VisitBuilding } from "@hearth/scene";
import type { Units } from "@hearth/compiler";
import type { ExploreAnnotation, XraySpec } from "@/explore/contracts";


import { measureWorld, planPointToWorld, zoneWorld, type World, type ZoneWorld } from "./annotations";
import type { XrayPaint } from "./paint";
import { toneColor } from "./paint";

export interface SceneLabel {
  id: string;
  position: World;
  text: string;
  color: string;
  size: number;
  animate?: boolean;
  rotation?: World;
  surface?: boolean;
  depthTest?: boolean;
  opacity?: number;
  distanceFade?: boolean;
  outlineWidth?: string;
}

export interface SceneDimension {
  normal?: World;
  a: World;
  b: World;
  extA?: World;
  extB?: World;
}

export interface HighlightBox {
  id: string;
  position: World;
  size: World;
  color: string;
}

export interface AnnotationScene {
  labels: SceneLabel[];
  measures: SceneDimension[];
  highlights: HighlightBox[];
  zones: ZoneWorld[];
}

/** Walking changes the current storey without rebuilding for every camera position. */
export function scopedLevelIds(model: VisitBuilding, spec: Pick<XraySpec, "scope">, poseLevelId: string | null, activeLevelId: string): string[] {
  if (spec.scope === "all") return model.levels.map((level) => level.id);
  const id = [poseLevelId, activeLevelId, model.levels[0]?.id].find((candidate) => model.levels.some((level) => level.id === candidate));
  return id ? [id] : [];
}

const TAPE_DRAW_LIFT_M = 0.018;

/** Float a measure off the surface for drawing, without changing the named length. */
export function liftDrawnMeasure(a: World, b: World): { a: World; b: World; normal: World } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const alongFloor = Math.hypot(dx, dz) > Math.abs(dy) * 2;
  const horizontal = Math.hypot(dx, dz);
  const normal: World = alongFloor ? [0, 1, 0] : horizontal < 1e-6 ? [1, 0, 0] : [-dz / horizontal, 0, dx / horizontal];
  const lift = (point: World): World => [
    point[0] + normal[0] * TAPE_DRAW_LIFT_M,
    point[1] + normal[1] * TAPE_DRAW_LIFT_M,
    point[2] + normal[2] * TAPE_DRAW_LIFT_M,
  ];
  return { a: lift(a), b: lift(b), normal };
}

/** Annotations are independent of the X-ray switch, scope and focused elements. */
export function buildAnnotationScene(model: VisitBuilding, annotations: readonly ExploreAnnotation[], levelId: string | null, paint: XrayPaint, units: Units = "metric"): AnnotationScene {
  const result: AnnotationScene = { labels: [], measures: [], highlights: [], zones: [] };
  for (const annotation of annotations) {
    if (annotation.type === "label") {
      let position: World;
      if ("elementId" in annotation.at) {
        const box = elementHighlight(model, [annotation.at.elementId], paint.info, annotation.id);
        if (!box) continue;
        position = [box.position[0], box.position[1] + box.size[1] / 2 + 0.12, box.position[2]];
      } else position = planPointToWorld(model, annotation.at, levelId);
      result.labels.push({ id: annotation.id, position, text: annotation.text, color: toneColor(paint, annotation.tone), size: 0.095, animate: true });
    } else if (annotation.type === "measure") {
      const measure = measureWorld(model, annotation.from, annotation.to, annotation.label, levelId, annotation.id, units);
      const drawn = liftDrawnMeasure(measure.a, measure.b);
      result.measures.push({ a: drawn.a, b: drawn.b, normal: drawn.normal });
      result.labels.push({
        id: annotation.id,
        position: [(drawn.a[0] + drawn.b[0]) / 2, (drawn.a[1] + drawn.b[1]) / 2 + 0.04, (drawn.a[2] + drawn.b[2]) / 2],
        text: measure.label,
        color: paint.info,
        size: 0.075,
        animate: annotation.id !== "walk-measure-draft",
      });
    } else if (annotation.type === "highlight") {
      const box = elementHighlight(model, annotation.elementIds, annotation.color ?? paint.info, annotation.id);
      if (!box) continue;
      result.highlights.push(box);
      if (annotation.label) result.labels.push({ id: `${annotation.id}:label`, position: [box.position[0], box.position[1] + box.size[1] / 2 + 0.12, box.position[2]], text: annotation.label, color: box.color, size: 0.095, animate: true });
    } else {
      const zone = zoneWorld(model, annotation);
      if (!zone) continue;
      result.zones.push(zone);
      if (zone.label) result.labels.push({ id: `${zone.id}:label`, position: zone.labelAt, text: zone.label, color: zone.color ?? paint.zone, size: 0.095, animate: true });
    }
  }
  return result;
}

/** One segment buffer includes dimension baselines, extension lines and diagonal ticks. */
export function dimensionSegments(lines: readonly SceneDimension[]): [number, number, number][] {
  const points: [number, number, number][] = [];
  const add = (a: World, b: World) => { points.push([a[0], a[1], a[2]], [b[0], b[1], b[2]]); };
  for (const line of lines) {
    const dx = line.b[0] - line.a[0];
    const dy = line.b[1] - line.a[1];
    const dz = line.b[2] - line.a[2];
    const length = Math.hypot(dx, dy, dz);
    if (length < 0.0001) continue;
    // Surface tapes leave a small break beneath the number.
    if (line.normal && length > 0.8) {
      const gap = Math.min(0.3, length * 0.2) / length;
      const at = (t: number): World => [line.a[0] + dx * t, line.a[1] + dy * t, line.a[2] + dz * t];
      add(line.a, at(0.5 - gap)); add(at(0.5 + gap), line.b);
    } else add(line.a, line.b);
    if (line.extA) add(line.extA, line.a);
    if (line.extB) add(line.extB, line.b);
    // A perpendicular in the measurement plane; vertical measures use world X.
    const horizontal = Math.hypot(dx, dz);
    const px = horizontal > 1e-6 ? -dz / horizontal : 1;
    const pz = horizontal > 1e-6 ? dx / horizontal : 0;
    const tx = line.normal ? (line.normal[1] * dz - line.normal[2] * dy) / length * 0.03 : (dx / length + px) * 0.04;
    const ty = line.normal ? (line.normal[2] * dx - line.normal[0] * dz) / length * 0.03 : dy / length * 0.04;
    const tz = line.normal ? (line.normal[0] * dy - line.normal[1] * dx) / length * 0.03 : (dz / length + pz) * 0.04;
    for (const end of [line.a, line.b]) add([end[0] - tx, end[1] - ty, end[2] - tz], [end[0] + tx, end[1] + ty, end[2] + tz]);
  }
  return points;
}
