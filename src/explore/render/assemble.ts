import { BufferAttribute, BufferGeometry } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { ExploreMaterialKey, ExplorePiece, ExplorePieceLayer } from "../contracts";
import { materialKeyString } from "../contracts";
import type { FinishSurface } from "@/systems/finishes/types";
import { keepMergeAttributes } from "../build/uv";
import { releaseBatchBvh } from "./bvh";

/**
 * One element's triangles inside a merged mesh.
 * Ranges are sorted by `start` so a raycast face index can binary-search them.
 */
export interface PieceRange {
  start: number;
  end: number;
  elementId: string;
  surface?: FinishSurface;
  layer: ExplorePieceLayer;
  levelId: string | null;
}

export interface MergedBatch {
  motion?: ExplorePiece["motion"];
  id: string;
  levelId: string | null;
  materialKey: ExploreMaterialKey;
  castShadow: boolean;
  receiveShadow: boolean;
  transparent: boolean;
  /** Walls, ceilings, roofs and vertical slab edges fade in x-ray. */
  ghost: boolean;
  /** Furniture and fixtures desaturate in x-ray but stay solid. */
  prop: boolean;
  /** Thin edges drawn over ghosted walls. */
  outline: boolean;
  geometry: BufferGeometry;
  ranges: PieceRange[];
}

const GLASS_LOOKS = new Set(["glass-window", "glass-clear", "glass-frosted", "water"]);
const GHOST_LAYERS = new Set<ExplorePieceLayer>(["wall", "ceiling", "roof"]);
const PROP_LAYERS = new Set<ExplorePieceLayer>(["furniture", "fixture", "device"]);

export function isTransparentPiece(piece: ExplorePiece): boolean {
  return piece.layer === "glass" || GLASS_LOOKS.has(piece.material.look);
}

/** Furniture-only batches, not fixtures or appliances — the lived-in / empty switch. */
export function isFurnitureBatch(batch: MergedBatch): boolean {
  return batch.ranges.length > 0 && batch.ranges.every((range) => range.layer === "furniture");
}

export function isGhostPiece(piece: ExplorePiece): boolean {
  if (GHOST_LAYERS.has(piece.layer)) return true;
  if (piece.layer !== "floor") return false;
  if (piece.surface === "floor") return false;
  return mostlyVertical(piece.geometry);
}

function mostlyVertical(geometry: BufferGeometry): boolean {
  const normal = geometry.getAttribute("normal");
  if (!normal || normal.count === 0) return false;
  const step = Math.max(1, Math.floor(normal.count / 24));
  let samples = 0;
  let vertical = 0;
  for (let i = 0; i < normal.count; i += step) {
    samples += 1;
    if (Math.abs(normal.getY(i)) < 0.45) vertical += 1;
  }
  return samples > 0 && vertical / samples > 0.6;
}

function asMergeable(geometry: BufferGeometry): BufferGeometry | null {
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  if (source !== geometry) geometry.dispose();
  keepMergeAttributes(source);
  const position = source.getAttribute("position");
  if (!position || position.count < 3) {
    source.dispose();
    return null;
  }
  if (!source.getAttribute("normal")) source.computeVertexNormals();
  if (!source.getAttribute("uv")) {
    source.setAttribute("uv", new BufferAttribute(new Float32Array(position.count * 2), 2));
  }
  return source;
}

/**
 * Group pieces that can share one draw, and remember which triangles
 * belong to which element so a click still names the surface.
 */
export function assemblePieces(pieces: readonly ExplorePiece[]): MergedBatch[] {
  const groups = new Map<string, { piece: ExplorePiece; geometry: BufferGeometry; triangles: number }[]>();
  const order: string[] = [];

  for (const piece of pieces) {
    const geometry = asMergeable(piece.geometry);
    if (!geometry) continue;
    const triangles = geometry.getAttribute("position")!.count / 3;
    if (triangles < 1) {
      geometry.dispose();
      continue;
    }
    const transparent = isTransparentPiece(piece);
    const ghost = isGhostPiece(piece);
    const id = [
      piece.levelId ?? "site",
      piece.motion?.id ?? ((piece.material.look === "emissive-warm" || piece.material.look === "lampshade") ? piece.elementId : "static"),
      materialKeyString(piece.material),
      piece.castShadow ? "s" : "n",
      transparent ? "t" : "o",
      ghost ? "g" : "p",
      piece.layer === "furniture" ? "furniture" : PROP_LAYERS.has(piece.layer) ? "prop" : "arch",
      piece.layer === "wall" ? "edge" : "plain",
    ].join("|");
    let list = groups.get(id);
    if (!list) {
      list = [];
      groups.set(id, list);
      order.push(id);
    }
    list.push({ piece, geometry, triangles });
  }

  const batches: MergedBatch[] = [];
  for (const id of order) {
    const list = groups.get(id);
    if (!list || list.length === 0) continue;
    const ranges: PieceRange[] = [];
    let cursor = 0;
    const geometries: BufferGeometry[] = [];
    let receiveShadow = false;
    for (const item of list) {
      const count = item.triangles;
      ranges.push({
        start: cursor,
        end: cursor + count,
        elementId: item.piece.elementId,
        surface: item.piece.surface,
        layer: item.piece.layer,
        levelId: item.piece.levelId,
      });
      cursor += count;
      geometries.push(item.geometry);
      receiveShadow = receiveShadow || item.piece.receiveShadow;
    }
    const merged = mergeGeometries(geometries, false);
    for (const geometry of geometries) {
      if (geometry !== merged) geometry.dispose();
    }
    if (!merged) continue;
    const head = list[0]!.piece;
    batches.push({
      id,
      levelId: head.levelId,
      motion: head.motion,
      materialKey: head.material,
      castShadow: head.castShadow,
      receiveShadow,
      transparent: isTransparentPiece(head),
      ghost: isGhostPiece(head),
      prop: PROP_LAYERS.has(head.layer),
      outline: head.layer === "wall",
      geometry: merged,
      ranges,
    });
  }
  return batches;
}

/** Face index from a raycast → the piece that owns that triangle. */
export function lookupTriangle(ranges: readonly PieceRange[], faceIndex: number): PieceRange | null {
  if (!Number.isInteger(faceIndex) || faceIndex < 0 || ranges.length === 0) return null;
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const range = ranges[mid]!;
    if (faceIndex < range.start) hi = mid - 1;
    else if (faceIndex >= range.end) lo = mid + 1;
    else return range;
  }
  return null;
}

/** Copy the given triangle spans into a small overlay geometry. */
export function extractTriangleRanges(
  geometry: BufferGeometry,
  spans: readonly { start: number; end: number }[],
): BufferGeometry | null {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const uv = geometry.getAttribute("uv");
  if (!position || spans.length === 0) return null;
  let triangles = 0;
  for (const span of spans) triangles += Math.max(0, span.end - span.start);
  if (triangles < 1) return null;
  const verts = triangles * 3;
  const nextPos = new Float32Array(verts * 3);
  const nextNor = normal ? new Float32Array(verts * 3) : null;
  const nextUv = uv ? new Float32Array(verts * 2) : null;
  let write = 0;
  for (const span of spans) {
    for (let tri = span.start; tri < span.end; tri += 1) {
      for (let k = 0; k < 3; k += 1) {
        const src = geometry.index ? geometry.index.getX(tri * 3 + k) : tri * 3 + k;
        if (src >= position.count) continue;
        nextPos[write * 3] = position.getX(src);
        nextPos[write * 3 + 1] = position.getY(src);
        nextPos[write * 3 + 2] = position.getZ(src);
        if (nextNor && normal) {
          nextNor[write * 3] = normal.getX(src);
          nextNor[write * 3 + 1] = normal.getY(src);
          nextNor[write * 3 + 2] = normal.getZ(src);
        }
        if (nextUv && uv) {
          nextUv[write * 2] = uv.getX(src);
          nextUv[write * 2 + 1] = uv.getY(src);
        }
        write += 1;
      }
    }
  }
  if (write < 3) return null;
  const out = new BufferGeometry();
  out.setAttribute("position", new BufferAttribute(nextPos.subarray(0, write * 3), 3));
  if (nextNor) out.setAttribute("normal", new BufferAttribute(nextNor.subarray(0, write * 3), 3));
  if (nextUv) out.setAttribute("uv", new BufferAttribute(nextUv.subarray(0, write * 2), 2));
  return out;
}

export function disposeBatch(batch: MergedBatch): void {
  releaseBatchBvh(batch.geometry);
  batch.geometry.dispose();
}

export function batchTriangles(batches: readonly MergedBatch[]): number {
  let count = 0;
  for (const batch of batches) {
    const position = batch.geometry.getAttribute("position");
    if (position) count += position.count / 3;
  }
  return count;
}
