import { mm2ToM2 } from "@/core/geometry/units";
import { polygonArea } from "@/core/geometry/polygons";
import type { DoorElement, RoofElement, WallElement, WindowElement } from "@/core/model/elements";
import { isRoof, isRoom, isWall } from "@/core/model/guards";
import { openingsOnWall, roomAreaMm2, wallLengthOf } from "@/core/model/queries";
import type { HouseModel } from "@/core/model/types";
import type { QuantityLine } from "@/core/quantities";
import { finishMaterial, type FinishMaterialId } from "@/systems/finishes/catalog";
import { createFinishResolver } from "@/systems/finishes/resolve";
import type { FinishStack } from "@/systems/finishes/types";

/**
 * Finish schedule in square metres, per material and surface.
 *
 * Architecture already prices a finished wall (clad and lined, one face),
 * a floor "and finish", a roof covering, and a stair flight. Those areas are
 * listed here so the schedule says what actually gets built, with
 * `priced: false` so the money is not added twice. A chosen finish that costs
 * more than Hearth's pick is priced only for the difference.
 *
 * Ceilings are not in the architecture sheet, so they are priced in full at
 * the catalogue rate. Stair treads stay with the flight (reference), and an
 * upgrade on them is still the difference.
 *
 * Wall areas count each face, minus openings. That is more surface than the
 * architecture wall line, which counts one face of the assembly.
 */

type SurfaceClass = "wall" | "floor" | "ceiling" | "roof";

const CLASS_LABEL: Record<SurfaceClass, string> = {
  wall: "walls",
  floor: "floors",
  ceiling: "ceilings",
  roof: "roof",
};

const CLASS_ORDER: SurfaceClass[] = ["wall", "floor", "ceiling", "roof"];

interface Bucket {
  mm2: number;
  elementIds: string[];
  unitCostUsd: number;
  priced: boolean;
  materialId: FinishMaterialId;
  cls: SurfaceClass;
  upgrade: boolean;
}

export function finishesQuantities(model: HouseModel): QuantityLine[] {
  const resolved = createFinishResolver(model);
  const baseline = createFinishResolver(withoutFinishes(model));
  const buckets = new Map<string, Bucket>();

  const add = (
    cls: SurfaceClass,
    materialId: FinishMaterialId,
    mm2: number,
    elementIds: string[],
    priced: boolean,
    unitCostUsd: number,
    upgrade: boolean,
  ) => {
    if (mm2 <= 0) return;
    const key = `${upgrade ? "up" : "qty"}:${cls}:${materialId}:${unitCostUsd}`;
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.mm2 += mm2;
      for (const id of elementIds) if (!bucket.elementIds.includes(id)) bucket.elementIds.push(id);
      return;
    }
    buckets.set(key, { mm2, elementIds: [...elementIds], unitCostUsd, priced, materialId, cls, upgrade });
  };

  for (const el of Object.values(model.elements)) {
    if (isWall(el)) addWall(el, model, resolved, baseline, add);
    else if (isRoom(el)) {
      const area = roomAreaMm2(el);
      contribute(resolved.surface(el.id, "floor"), baseline.surface(el.id, "floor"), "floor", area, [el.id], true, add);
      contribute(resolved.surface(el.id, "ceiling"), baseline.surface(el.id, "ceiling"), "ceiling", area, [el.id], false, add);
    } else if (isRoof(el)) {
      const mm2 = slopedAreaMm2(polygonArea(el.polygon), el.pitchDeg, el.roofType);
      contribute(resolved.surface(el.id, "covering"), baseline.surface(el.id, "covering"), "roof", mm2, [el.id], true, add);
    }
  }

  const lines: QuantityLine[] = [];
  const ordered = [...buckets.values()].sort((a, b) => {
    const classDelta = CLASS_ORDER.indexOf(a.cls) - CLASS_ORDER.indexOf(b.cls);
    if (classDelta !== 0) return classDelta;
    if (a.upgrade !== b.upgrade) return a.upgrade ? 1 : -1;
    return a.materialId < b.materialId ? -1 : 1;
  });
  for (const bucket of ordered) {
    const quantity = Math.round(mm2ToM2(bucket.mm2) * 10) / 10;
    if (quantity < 0.05) continue;
    const material = finishMaterial(bucket.materialId);
    const where = CLASS_LABEL[bucket.cls];
    lines.push({
      id: bucket.upgrade
        ? `finishes.upgrade.${bucket.cls}.${bucket.materialId}.${bucket.unitCostUsd}`
        : `finishes.qty.${bucket.cls}.${bucket.materialId}`,
      systemId: "finishes",
      kind: bucket.upgrade ? "finish-upgrade" : "finish",
      label: bucket.upgrade ? `${material.label} — ${where}, above the usual finish` : `${material.label} — ${where}`,
      quantity,
      unit: "m²",
      unitCostUsd: bucket.unitCostUsd,
      ...(bucket.priced ? {} : { priced: false }),
      elementIds: bucket.elementIds,
    });
  }
  return lines;
}

function addWall(
  wall: WallElement,
  model: HouseModel,
  resolved: ReturnType<typeof createFinishResolver>,
  baseline: ReturnType<typeof createFinishResolver>,
  add: AddFn,
): void {
  const openings = openingsOnWall(model, wall.id);
  const length = wallLengthOf(wall);
  for (const side of ["left", "right"] as const) {
    const spans = resolved.wallSegments(wall.id, side);
    for (const faceSpan of spans) {
      const midPoint = { x: wall.a.x + (wall.b.x - wall.a.x) * (faceSpan.fromMm + faceSpan.toMm) / (2 * length), y: wall.a.y + (wall.b.y - wall.a.y) * (faceSpan.fromMm + faceSpan.toMm) / (2 * length) };
      const stack = faceSpan.stack;
      const base = baseline.surface(wall.id, side, midPoint);
      const cuts = cutsOf(stack, base, wall.heightMm);
      for (let i = 0; i < cuts.length - 1; i += 1) {
        const from = cuts[i]!;
        const to = cuts[i + 1]!;
        let mm2 = (faceSpan.toMm - faceSpan.fromMm) * (to - from);
        for (const opening of openings) {
          const verticalSpan = openingSpan(opening);
          mm2 -= overlap(faceSpan.fromMm, faceSpan.toMm, opening.offsetMm, opening.offsetMm + opening.widthMm) * overlap(from, to, verticalSpan[0], verticalSpan[1]);
        }
        const mid = (from + to) / 2;
        contributeSlice(stack, "wall", Math.max(0, mm2), [wall.id], true, materialAt(stack, mid), materialAt(base, mid), add);
      }
    }
  }
}

type AddFn = (
  cls: SurfaceClass,
  materialId: FinishMaterialId,
  mm2: number,
  elementIds: string[],
  priced: boolean,
  unitCostUsd: number,
  upgrade: boolean,
) => void;

function contribute(
  stack: FinishStack,
  base: FinishStack,
  cls: SurfaceClass,
  mm2: number,
  elementIds: string[],
  reference: boolean,
  add: AddFn,
): void {
  const height = 1;
  const cuts = cutsOf(stack, base, height);
  for (let i = 0; i < cuts.length - 1; i += 1) {
    const from = cuts[i]!;
    const to = cuts[i + 1]!;
    const share = mm2 * ((to - from) / height);
    const mid = (from + to) / 2;
    contributeSlice(stack, cls, share, elementIds, reference, materialAt(stack, mid), materialAt(base, mid), add);
  }
}

function contributeSlice(
  stack: FinishStack,
  cls: SurfaceClass,
  mm2: number,
  elementIds: string[],
  reference: boolean,
  materialId: FinishMaterialId,
  baselineId: FinishMaterialId,
  add: AddFn,
): void {
  const ids = [...elementIds];
  for (const band of stack) if (band.finishId && !ids.includes(band.finishId)) ids.push(band.finishId);
  const cost = finishMaterial(materialId).costPerM2Usd;
  if (!reference) {
    add(cls, materialId, mm2, ids, true, cost, false);
    return;
  }
  add(cls, materialId, mm2, ids, false, cost, false);
  const delta = cost - finishMaterial(baselineId).costPerM2Usd;
  if (delta > 0) add(cls, materialId, mm2, ids, true, delta, true);
}

function cutsOf(stack: FinishStack, base: FinishStack, span: number): number[] {
  const points = [0, span];
  for (const band of [...stack, ...base]) {
    if (band.upToMm !== undefined && band.upToMm > 0 && band.upToMm < span) points.push(band.upToMm);
  }
  points.sort((a, b) => a - b);
  const unique: number[] = [];
  for (const point of points) {
    if (unique.length === 0 || point - unique[unique.length - 1]! > 0.5) unique.push(point);
  }
  return unique;
}

function materialAt(stack: FinishStack, y: number): FinishMaterialId {
  for (const band of stack) {
    if (band.upToMm === undefined || y < band.upToMm) return band.materialId;
  }
  return stack[stack.length - 1]!.materialId;
}

function openingSpan(opening: DoorElement | WindowElement): [number, number] {
  if (opening.kind === "window") return [opening.sillHeightMm, opening.sillHeightMm + opening.heightMm];
  return [0, opening.heightMm];
}

function overlap(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

/** Same slope factor as the architecture roof quantity, so the areas describe one surface. */
function slopedAreaMm2(footprintMm2: number, pitchDeg: number, roofType: RoofElement["roofType"]): number {
  if (roofType === "flat" || pitchDeg <= 0) return footprintMm2;
  const pitch = (Math.min(Math.max(pitchDeg, 0), 75) * Math.PI) / 180;
  return footprintMm2 / Math.cos(pitch);
}

function withoutFinishes(model: HouseModel): HouseModel {
  const elements: HouseModel["elements"] = {};
  for (const [id, el] of Object.entries(model.elements)) {
    if (el.kind === "finishes.finish") continue;
    elements[id] = el;
  }
  return { ...model, elements };
}
