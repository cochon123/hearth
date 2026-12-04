import { Box3 } from "three";
import { buildGroundTriangles, buildSite, readVisit, type VisitBuilding } from "@hearth/scene";
import { sortedLevels, type HouseModel } from "@/core/model/types";
import { effectiveHiddenIds, filteredViewModel } from "@/editor/element-visibility";
import { buildArchitecture } from "../build/architecture";
import { buildProps } from "../props";
import { createFinishResolver } from "@/systems/finishes/resolve";
import type { ExplorePiece, ExploreQuality } from "../contracts";
import type { CompiledHouse } from "@/editor/compile-view";
import type { ExploreMaterialLibrary } from "../textures";
import { assemblePieces, batchTriangles, disposeBatch, type MergedBatch } from "./assemble";
import { buildBatchBvh } from "./bvh";
import { buildWalkWorld, type WalkWorld } from "./controls/world";
import { buildWindowLights, type RenderLight } from "./window-light";
import { fitRoomLights } from "./room-light";

export interface HouseBounds {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface ExploreBuild {
  visit: VisitBuilding;
  batches: MergedBatch[];
  lights: RenderLight[];
  walk: WalkWorld;
  bounds: HouseBounds;
  /** Milliseconds spent building, merging and uploading bounds. */
  ms: number;
}

export interface BuildRequest {
  model: HouseModel;
  quality: ExploreQuality;
  /** Drawn by the CPU: fewest triangles. */
  lite?: boolean;
  materials: ExploreMaterialLibrary;
  hiddenIds: readonly string[];
  /**
   * The compiler's building of `model` (`src/editor/compiled-house.ts`), which the walls and roofs are drawn from. Used only if it is the building of this very house version; absent, or of another
   * version, the house is compiled here.
   */
  compiled?: CompiledHouse | null;
  /** Null rebuilds every storey. */
  levels?: readonly string[] | null;
  site?: boolean;
  /** Reuse the previous site surface when rebuilding individual storeys. */
  groundTriangles?: Float32Array;
  signal?: AbortSignal;
  onProgress?: (label: string, fraction: number) => void;
}

const _box = new Box3();

/** The building of a house nobody has compiled for this build: the importer, then the compiler, loaded when they are first wanted. Null where the importer will not take the house. */
async function compileNow(model: HouseModel): Promise<CompiledHouse | null> {
  const [{ importHouse }, { compile }, { compileHouse }] = await Promise.all([import("@hearth/model/adapter"), import("@hearth/compiler"), import("@/editor/compile-view")]);
  try {
    return compileHouse({ importHouse, compile }, model);
  } catch {
    return null;
  }
}

/**
 * Resolve finishes, build each storey, merge, and accelerate picking.
 * Yields between storeys so the rest of the studio can still paint.
 */
export async function buildExploreHouse(request: BuildRequest): Promise<ExploreBuild> {
  const started = performance.now();
  const { model, quality, materials, signal } = request;
  const hidden = effectiveHiddenIds(model, request.hiddenIds);
  const view = filteredViewModel(model, hidden);
  const finishes = createFinishResolver(view);
  const wantLevels = request.levels === undefined ? null : request.levels;
  const wantSite = request.site !== false;
  request.onProgress?.("Mixing the paint", 0.04);
  await yieldToMain();
  throwIfAborted(signal);

  // the walls and roofs are drawn from the compiler's building of this very house version; a house the compiler cannot take has no shell
  const compiled = request.compiled && request.compiled.house === model ? request.compiled : await compileNow(model);

  if (!compiled) throw new Error("The house could not be prepared. Please try again.");
  const visit = readVisit(compiled);

  const pieces: ExplorePiece[] = [];
  const lights: RenderLight[] = [];
  const batches: MergedBatch[] = [];
  try {
  let groundTriangles = request.groundTriangles;
  if (wantSite) {
    const site = buildSite(visit, { quality, lite: request.lite, hiddenIds: hidden }).filter(piece => {
      if (!hidden.has(piece.elementId)) return true;
      piece.geometry.dispose();
      return false;
    });
    pieces.push(...site);
    groundTriangles = buildGroundTriangles(site);
    await yieldToMain();
  }
  const levels = sortedLevels(view).filter((level) => wantLevels == null || wantLevels.includes(level.id));
  lights.push(...buildWindowLights(visit).filter(light => !light.elementId || !hidden.has(light.elementId)).filter((light) => levels.some((level) => level.id === light.levelId)));
  const steps = Math.max(1, levels.length + (wantSite ? 1 : 0));
  let step = 0;

  for (const level of levels) {
    throwIfAborted(signal);
    request.onProgress?.("Raising the walls", 0.08 + (step / steps) * 0.55);
    const ctx = { model: view, level, finishes, quality, lite: request.lite };
    const architecture = compiled ? buildArchitecture({ ...ctx, compiled }) : [];
    for (const piece of architecture) if (!hidden.has(piece.elementId)) pieces.push(piece);
    else piece.geometry.dispose();
    request.onProgress?.("Furnishing the rooms", 0.12 + (step / steps) * 0.55);
    await yieldToMain();
    const props = buildProps({ ...ctx, compiled, hiddenIds: hidden, groundTriangles });
    for (const piece of props.pieces) if (!hidden.has(piece.elementId)) pieces.push(piece);
    else piece.geometry.dispose();
    for (const light of fitRoomLights(props.lights, architecture)) {
      if (!light.elementId || !hidden.has(light.elementId)) lights.push(light);
    }
    step += 1;
    await yieldToMain();
  }

  throwIfAborted(signal);
  request.onProgress?.("Setting the light", 0.82);
  const keys = pieces.map((piece) => piece.material);
  await materials.prepare(keys, (fraction) => request.onProgress?.("Setting the light", 0.82 + fraction * 0.1));
  throwIfAborted(signal);

  // Work on one storey at a time; merging and BVH creation never span the whole house.
  for (const levelId of [...levels.map((level) => level.id), null]) {
    throwIfAborted(signal);
    const group = pieces.filter((piece) => piece.levelId === levelId);
    const merged = assemblePieces(group);
    batches.push(...merged);
    for (const batch of merged) {
      buildBatchBvh(batch.geometry);
      await yieldToMain();
      throwIfAborted(signal);
    }
  }
  request.onProgress?.("Setting the light", 0.96);

  const ms = performance.now() - started;
  if (process.env.NODE_ENV !== "production") {
    console.info(
      `[explore] built in ${Math.round(ms)}ms`,
      `${batches.length} draws`,
      `${Math.round(batchTriangles(batches))} triangles`,
      `${lights.length} lamps`,
    );
  }

  return {
    visit,
    batches,
    lights,
    walk: { ...buildWalkWorld(model, hidden, undefined, compiled), groundTriangles },
    bounds: boundsOf(batches, model),
    ms,
  };
  } catch (cause) {
    for (const piece of pieces) piece.geometry.dispose();
    for (const batch of batches) disposeBatch(batch);
    throw cause;
  }
}

export function disposeBuild(build: Pick<ExploreBuild, "batches">): void {
  for (const batch of build.batches) disposeBatch(batch);
}

export function boundsOf(batches: readonly MergedBatch[], model: HouseModel): HouseBounds {
  _box.makeEmpty();
  for (const batch of batches) {
    const position = batch.geometry.getAttribute("position");
    if (!position || batch.levelId === null) continue;
    batch.geometry.computeBoundingBox();
    if (batch.geometry.boundingBox) _box.union(batch.geometry.boundingBox);
  }
  if (_box.isEmpty()) {
    const levels = sortedLevels(model);
    const top = levels[levels.length - 1];
    const height = ((top?.elevationMm ?? 0) + (top?.heightMm ?? 3000)) / 1000;
    return { minX: -8, minY: 0, minZ: -8, maxX: 8, maxY: height, maxZ: 8 };
  }
  return {
    minX: _box.min.x,
    minY: _box.min.y,
    minZ: _box.min.z,
    maxX: _box.max.x,
    maxY: _box.max.y,
    maxZ: _box.max.z,
  };
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
}

export function yieldToMain(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (typeof scheduler?.yield === "function") return scheduler.yield();
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}
