import { distance, type Point2 } from "@/core/geometry/points";
import { projectPointOnSegment } from "@/core/geometry/segments";
import { snapPoint, snapToCandidates } from "@/core/geometry/snap";
import type { HouseModel } from "@/core/model/types";
import type { WallElement } from "@/core/model/elements";
import { DRAIN_ELEVATION_MM, SUPPLY_ELEVATION_MM, WALL_SNAP_MM } from "./catalog";
import { isPlumbingFixture, isPlumbingRun, isPlumbingStack, type PlumbingRunElement } from "./elements";
import { closestWall, inwardNormal, rotationFromVector } from "@/systems/wall-snap";

export function dedupePoints(points: readonly Point2[], eps = 1): Point2[] {
  const out: Point2[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && distance(last, p) <= eps) continue;
    out.push({ x: p.x, y: p.y });
  }
  return out;
}

export function manhattanRoute(
  from: Point2,
  to: Point2,
  prefer: "h-first" | "v-first" = "h-first",
): Point2[] {
  if (distance(from, to) < 1) return [{ x: from.x, y: from.y }];
  if (Math.abs(from.x - to.x) < 1 || Math.abs(from.y - to.y) < 1) {
    return dedupePoints([from, to]);
  }
  const corner =
    prefer === "h-first" ? { x: to.x, y: from.y } : { x: from.x, y: to.y };
  return dedupePoints([from, corner, to]);
}

export function straightenOrthogonal(points: readonly Point2[]): Point2[] {
  if (points.length === 0) return [];
  const out: Point2[] = [{ x: points[0]!.x, y: points[0]!.y }];
  for (let i = 1; i < points.length; i += 1) {
    const prev = out[out.length - 1]!;
    const p = points[i]!;
    if (Math.abs(prev.x - p.x) < 1 || Math.abs(prev.y - p.y) < 1) {
      out.push({ x: p.x, y: p.y });
      continue;
    }
    out.push({ x: p.x, y: prev.y });
    out.push({ x: p.x, y: p.y });
  }
  return dedupePoints(out);
}

export function wallIsHorizontal(wall: WallElement): boolean {
  return Math.abs(wall.a.y - wall.b.y) <= Math.abs(wall.a.x - wall.b.x);
}

export function snapFixturePlacement(
  model: HouseModel,
  levelId: string,
  point: Point2,
  depthMm: number,
  opts?: { preferExternal?: boolean },
): {
  position: Point2;
  rotation: number;
  wallId?: string;
  offsetMm?: number;
} {
  const preferExternal = opts?.preferExternal ?? false;
  const snap =
    (preferExternal
      ? closestWall(model, levelId, point, WALL_SNAP_MM, (w) => w.wallRole === "external")
      : null) ?? closestWall(model, levelId, point, WALL_SNAP_MM);
  if (!snap) {
    return { position: point, rotation: 0 };
  }
  const inset = snap.wall.thicknessMm / 2 + depthMm / 2;
  const proj = projectPointOnSegment(point, snap.wall.a, snap.wall.b);
  const onWall = proj.onSegment ? proj.point : {
    x: snap.wall.a.x + (snap.wall.b.x - snap.wall.a.x) * 0.5,
    y: snap.wall.a.y + (snap.wall.b.y - snap.wall.a.y) * 0.5,
  };
  const inward = inwardNormal(snap.wall, point);
  return {
    position: {
      x: onWall.x + inward.x * inset,
      y: onWall.y + inward.y * inset,
    },
    rotation: rotationFromVector(inward),
    wallId: snap.wallId,
    offsetMm: snap.offsetMm,
  };
}

export function plumbingSnapPoint(
  model: HouseModel,
  levelId: string,
  world: Point2,
  gridMm: number,
  thresholdMm = 180,
): Point2 {
  const candidates: Point2[] = [];
  for (const el of Object.values(model.elements)) {
    if (el.levelId !== levelId) continue;
    if (isPlumbingFixture(el) || isPlumbingStack(el)) candidates.push(el.position);
    if (isPlumbingRun(el)) {
      for (const p of el.points) candidates.push(p);
    }
  }
  const snapped = snapToCandidates(world, candidates, thresholdMm);
  if (distance(snapped, world) <= thresholdMm && candidates.length > 0) {
    if (candidates.some((c) => distance(c, snapped) <= 0.5)) return snapped;
  }
  return snapPoint(world, gridMm);
}

export function elbowCount(points: readonly Point2[]): number {
  return Math.max(0, points.length - 2);
}

/**
 * Centre-line height of a pipe at each of its points, millimetres above its
 * storey's datum. Drains start under the floor and fall at their slope the
 * whole way; water and vents stay level. Houses saved before pipes had a
 * depth kept drains at 0 (on the floor) and water at 300 (in the room air):
 * those read as the under-floor defaults.
 */
export function pipeProfileMm(run: Pick<PlumbingRunElement, "runType" | "points" | "elevationMm" | "slopePercent">): number[] {
  let start = run.elevationMm;
  if (run.runType === "drain" && start === 0) start = DRAIN_ELEVATION_MM;
  if ((run.runType === "supply-hot" || run.runType === "supply-cold") && start === 300) start = SUPPLY_ELEVATION_MM;
  const slope = run.runType === "drain" ? (run.slopePercent ?? 0) / 100 : 0;
  const out: number[] = [];
  let travelled = 0;
  for (let i = 0; i < run.points.length; i += 1) {
    if (i > 0) travelled += distance(run.points[i - 1]!, run.points[i]!);
    out.push(start - travelled * slope);
  }
  return out;
}
