import type { HouseModel } from "@/core/model/types";
import { createFinishResolver } from "@/systems/finishes/resolve";
import { materialKeyString, objectMaterial, type ExploreMaterialKey, type ExplorePiece } from "../contracts";
import { assemblePieces, disposeBatch, extractTriangleRanges, type MergedBatch } from "./assemble";
import { buildBatchBvh } from "./bvh";
import { naturalColor } from "@hearth/look/textures";

const comparableKey = (key: ExploreMaterialKey) => materialKeyString({ ...key, color: key.color ?? naturalColor(key.look) });

/** Finishes that only change colour/material can reuse every architectural triangle. */
export function onlyFinishChanges(before: HouseModel, after: HouseModel): boolean {
  if (before.id !== after.id || before.levels !== after.levels || before.settings !== after.settings) return false;
  let changed = false;
  for (const id of new Set([...Object.keys(before.elements), ...Object.keys(after.elements)])) {
    const a = before.elements[id], b = after.elements[id];
    if (a === b) continue;
    if ((a && a.kind !== "finishes.finish") || (b && b.kind !== "finishes.finish")) return false;
    changed = true;
  }
  return changed;
}

export interface FinishUpdate { batches: MergedBatch[]; replaced: Set<MergedBatch>; created: MergedBatch[] }

/** Return null if band heights or UV rotation change: those edits need their builder. */
export function updateFinishBatches(before: HouseModel, after: HouseModel, batches: readonly MergedBatch[]): FinishUpdate | null {
  if (!onlyFinishChanges(before, after)) return null;
  const previous = createFinishResolver(before), next = createFinishResolver(after);
  // A shared wall can contain several room finishes within one triangle range.
  // Its builder retains the spatial information needed to update those spans.
  for (const element of Object.values(after.elements)) {
    if (element.kind === "wall" && (["left", "right"] as const).some(side => new Set(next.wallSegments(element.id, side).map(span => span.roomId)).size > 1)) return null;
  }
  const plans = new Map<MergedBatch, Map<number, ExploreMaterialKey>>();
  for (const batch of batches) {
    for (let i = 0; i < batch.ranges.length; i++) {
      const range = batch.ranges[i]!;
      if (!range.surface) continue;
      const a = previous.surface(range.elementId, range.surface), b = next.surface(range.elementId, range.surface);
      if (a.length !== b.length || a.some((band, j) => band.upToMm !== b[j]!.upToMm || band.rotationDeg !== b[j]!.rotationDeg)) return null;
      const contextual = (key: ExploreMaterialKey) => ["furniture", "fixture", "device", "stair", "opening"].includes(range.layer) ? objectMaterial(key) : key;
      const band = a.findIndex((value) => comparableKey(contextual({ look: value.materialId, color: value.color })) === comparableKey(batch.materialKey));
      if (band < 0) {
        // Default object roles can use several looks (a worktop and handles,
        // or bedding and its pillows). Rebuild to apply a newly chosen role
        // to all its parts instead of silently ignoring the finish change.
        if (a.some((value, index) => comparableKey({ look: value.materialId, color: value.color }) !== comparableKey({ look: b[index]!.materialId, color: b[index]!.color }))) return null;
        continue;
      }
      // Equal-looking bands share a batch; the builder knows which height each
      // occupies, so changing one of them requires its spatial information.
      if (a.some((value, index) => index !== band && comparableKey(contextual({ look: value.materialId, color: value.color })) === comparableKey(batch.materialKey) && comparableKey({ look: b[index]!.materialId, color: b[index]!.color }) !== comparableKey({ look: b[band]!.materialId, color: b[band]!.color }))) return null;
      const key = contextual({ look: b[band]!.materialId, color: b[band]!.color });
      if (comparableKey(key) === comparableKey(batch.materialKey)) continue;
      let plan = plans.get(batch);
      if (!plan) { plan = new Map(); plans.set(batch, plan); }
      plan.set(i, key);
    }
  }
  const replaced = new Set(plans.keys()), created: MergedBatch[] = [];
  try {
    for (const [batch, changes] of plans) {
      const pieces: ExplorePiece[] = [];
      for (let i = 0; i < batch.ranges.length; i++) {
        const range = batch.ranges[i]!;
        const geometry = extractTriangleRanges(batch.geometry, [range]);
        if (geometry) pieces.push({ ...range, motion: batch.motion, geometry, material: changes.get(i) ?? batch.materialKey, castShadow: batch.castShadow, receiveShadow: batch.receiveShadow });
      }
      const replacements = assemblePieces(pieces);
      for (const replacement of replacements) {
        replacement.id = `${replacement.id}:${replacement.geometry.uuid}`;
        buildBatchBvh(replacement.geometry);
        created.push(replacement);
      }
    }
    return { batches: [...batches.filter((batch) => !replaced.has(batch)), ...created], replaced, created };
  } catch (cause) {
    for (const batch of created) disposeBatch(batch);
    throw cause;
  }
}
