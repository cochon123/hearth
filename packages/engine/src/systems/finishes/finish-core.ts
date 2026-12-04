/**
 * The parts of resolving a finish that are pure measurement: which room each stretch of a wall face looks into, how near a shower or a splash is, what Hearth picks where nothing is chosen, and
 * how the layers of a face stack up. They take plain facts (walls, rooms, points), so the old house (`resolve.ts`) and the compiled building (`@hearth/compiler`'s finishes product) share one definition.
 */
import type { Point2 } from "../../core/geometry/points";
import { pointInPolygon } from "../../core/geometry/polygons";
import { projectPointOnSegment } from "../../core/geometry/segments";
import type { RoomType } from "../../core/model/defaults";
import { FINISH_MATERIALS, type FinishMaterialId } from "./catalog";
import { BACKSPLASH_FROM_MM, BACKSPLASH_TO_MM, WET_WALL_BAND_MM, SHOWER_WALL_BAND_MM, isWetRoom } from "./defaults";
import { wallLeftNormal, type FinishStack, type ResolvedFinish, type WallSide } from "./types";

/** The wall a face belongs to, as the measurements need it. */
export interface FaceWall {
  id: string;
  a: Point2;
  b: Point2;
  thicknessMm: number;
  levelId: string;
}
/** The room a face may look into. */
export interface FaceRoom {
  id: string;
  polygon: readonly Point2[];
}

/** Sample just past the face so a room drawn to the inner face still contains the point. */
const FACE_INSET_MM = 60;
const SAMPLE_T = [0.2, 0.5, 0.8] as const;

export interface BandDraft {
  materialId: FinishMaterialId;
  color: string;
  upToMm?: number;
  rotationDeg?: number;
  source: ResolvedFinish["source"];
  finishId?: string;
}


function facePoint(wall: FaceWall, side: WallSide, t: number): { x: number; y: number } {
  const n = wallLeftNormal(wall.a, wall.b);
  const sign = side === "left" ? 1 : -1;
  const dist = wall.thicknessMm / 2 + FACE_INSET_MM;
  return {
    x: wall.a.x + (wall.b.x - wall.a.x) * t + n.x * dist * sign,
    y: wall.a.y + (wall.b.y - wall.a.y) * t + n.y * dist * sign,
  };
}


/** Partition a face wherever its inset line crosses a room boundary. */
export function wallFaceSpansIn(rooms: readonly FaceRoom[], wall: FaceWall, side: WallSide): { fromMm: number; toMm: number; roomId: string | null }[] {
  const a = facePoint(wall, side, 0), b = facePoint(wall, side, 1);
  const dx = b.x - a.x, dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length < 1) return [];
  const cuts = [0, 1];
  for (const room of rooms) for (let i = 0; i < room.polygon.length; i++) {
    const c = room.polygon[i]!, d = room.polygon[(i + 1) % room.polygon.length]!;
    const ex = d.x - c.x, ey = d.y - c.y;
    const det = dx * ey - dy * ex;
    if (Math.abs(det) < 1e-8) continue;
    const cx = c.x - a.x, cy = c.y - a.y;
    const t = (cx * ey - cy * ex) / det, u = (cx * dy - cy * dx) / det;
    if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t);
  }
  const sorted = [...new Set(cuts)].sort((a, b) => a - b);
  const spans: { fromMm: number; toMm: number; roomId: string | null }[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const from = sorted[i]!, to = sorted[i + 1]!;
    if ((to - from) * length < 0.5) continue;
    const point = facePoint(wall, side, (from + to) / 2);
    const roomId = rooms.find(room => pointInPolygon(point, room.polygon))?.id ?? null;
    const previous = spans[spans.length - 1];
    if (previous && previous.roomId === roomId) previous.toMm = to * length;
    else spans.push({ fromMm: from * length, toMm: to * length, roomId });
  }
  // Tiny spaces at mitered corners inherit the adjacent room rather than
  // becoming narrow stripes of an unrelated default finish.
  const filled: typeof spans = [];
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i]!;
    const before = spans[i - 1]?.roomId, after = spans[i + 1]?.roomId;
    if (span.roomId === null && span.toMm - span.fromMm <= wall.thicknessMm + 200) {
      if (before && after && before !== after) {
        const middle = (span.fromMm + span.toMm) / 2;
        filled.push({ ...span, toMm: middle, roomId: before }, { ...span, fromMm: middle, roomId: after });
        continue;
      }
      span.roomId = before ?? after ?? null;
    }
    filled.push(span);
  }
  const merged: typeof spans = [];
  for (const span of filled) {
    const previous = merged[merged.length - 1];
    if (previous && previous.roomId === span.roomId) previous.toMm = span.toMm;
    else merged.push({ ...span });
  }
  return merged;
}


export function roomOnFace<R extends FaceRoom>(rooms: readonly R[], wall: FaceWall, side: WallSide): R | null {
  const votes = new Map<string, number>();
  let centerId: string | null = null;
  for (let i = 0; i < SAMPLE_T.length; i += 1) {
    const point = facePoint(wall, side, SAMPLE_T[i]!);
    for (const room of rooms) {
      if (!pointInPolygon(point, room.polygon)) continue;
      votes.set(room.id, (votes.get(room.id) ?? 0) + 1);
      if (i === 1) centerId = room.id;
    }
  }
  let bestId: string | null = null;
  let bestN = 0;
  for (const [id, n] of votes) {
    if (n > bestN || (n === bestN && id === centerId)) {
      bestId = id;
      bestN = n;
    }
  }
  if (!bestId) return null;
  return rooms.find((room) => room.id === bestId) ?? null;
}


export function nearFace(
  wall: FaceWall,
  side: WallSide,
  items: readonly { levelId: string; x: number; y: number }[],
  levelId: string,
  reachMm: number,
): boolean {
  const n = wallLeftNormal(wall.a, wall.b);
  const sign = side === "left" ? 1 : -1;
  for (const item of items) {
    if (item.levelId !== levelId) continue;
    const proj = projectPointOnSegment(item, wall.a, wall.b);
    if (!proj.onSegment) continue;
    const vx = item.x - proj.point.x;
    const vy = item.y - proj.point.y;
    const alongNormal = vx * n.x * sign + vy * n.y * sign;
    if (alongNormal < 0) continue;
    const faceDist = Math.max(0, proj.distanceMm - wall.thicknessMm / 2);
    if (faceDist <= reachMm) return true;
  }
  return false;
}


export function wallDefaultBands(roomType: RoomType | undefined, shower: boolean, backsplash: boolean): BandDraft[] {
  if (roomType && isWetRoom(roomType)) {
    return [partial("tile-subway", shower ? SHOWER_WALL_BAND_MM : WET_WALL_BAND_MM, "default"), full("paint-satin", "default")];
  }
  if (roomType === "kitchen") {
    if (!backsplash) return [full("paint-eggshell", "default")];
    return [
      partial("paint-eggshell", BACKSPLASH_FROM_MM, "default"),
      partial("tile-subway", BACKSPLASH_TO_MM, "default"),
      full("paint-eggshell", "default"),
    ];
  }
  return [full("paint-matte", "default")];
}


export function clipLayers(layers: BandDraft[][]): FinishStack {
  let cursor = 0;
  const out: BandDraft[] = [];
  for (const layer of layers) {
    if (!Number.isFinite(cursor)) break;
    for (const band of layer) {
      const top = band.upToMm;
      if (top !== undefined && top <= cursor + 0.5) continue;
      if (top === undefined) {
        out.push(open(band));
        cursor = Number.POSITIVE_INFINITY;
        break;
      }
      out.push({ ...band, upToMm: top });
      cursor = top;
    }
  }
  if (out.length === 0) out.push(full("paint-matte", "default"));
  const last = out[out.length - 1]!;
  if (last.upToMm !== undefined) out[out.length - 1] = open(last);
  return mergeBands(out);
}


export function mergeBands(bands: BandDraft[]): FinishStack {
  const merged: BandDraft[] = [];
  for (const band of bands) {
    const prev = merged[merged.length - 1];
    if (prev && prev.materialId === band.materialId && prev.color === band.color &&
      (prev.rotationDeg ?? 0) === (band.rotationDeg ?? 0) &&
      prev.source === band.source && prev.finishId === band.finishId) {
      if (band.upToMm === undefined) delete prev.upToMm;
      else prev.upToMm = band.upToMm;
      continue;
    }
    merged.push({ ...band });
  }
  return merged.map(publish);
}

export function publish(band: BandDraft): ResolvedFinish {
  return {
    materialId: band.materialId,
    color: band.color,
    ...(band.upToMm !== undefined ? { upToMm: band.upToMm } : {}),
    ...(band.rotationDeg !== undefined ? { rotationDeg: band.rotationDeg } : {}),
    source: band.source,
    ...(band.finishId ? { finishId: band.finishId } : {}),
  };
}

export function open(band: BandDraft): BandDraft {
  const next = { ...band };
  delete next.upToMm;
  return next;
}

export function colorOf(materialId: FinishMaterialId, color?: string): string {
  return (color ?? FINISH_MATERIALS[materialId].defaultColor).toLowerCase();
}

export function full(materialId: FinishMaterialId, source: ResolvedFinish["source"], color?: string): BandDraft {
  return { materialId, color: colorOf(materialId, color), source };
}

export function partial(
  materialId: FinishMaterialId,
  upToMm: number,
  source: ResolvedFinish["source"],
): BandDraft {
  return { materialId, color: colorOf(materialId), upToMm, source };
}


/**
 * Outermost cladding: render → smooth render, timber cladding → horizontal boards. A masonry wall with no cladding layer reads as buff brick. Anything else (no cladding and no masonry) is smooth
 * render, the usual outside skin.
 */
export function envelopeWallBand(layers: readonly { material: string }[]): BandDraft {
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    const material = layers[i]!.material;
    if (material === "render") return full("render-smooth", "envelope");
    if (material === "timber-cladding") return full("timber-horizontal", "envelope");
  }
  const masonry = layers.some((layer) => layer.material === "concrete-block" || layer.material === "clay-block");
  return full(masonry ? "brick-buff" : "render-smooth", "envelope");
}

/** Whether the bands from the floor up are water-resistant for the first `mm` millimetres. */
export function resistantUpTo(stack: readonly { materialId: FinishMaterialId; upToMm?: number }[], mm: number): boolean {
  let y = 0;
  for (const band of stack) {
    const top = band.upToMm ?? Number.POSITIVE_INFINITY;
    if (top <= y) continue;
    if (!FINISH_MATERIALS[band.materialId].waterResistant) return false;
    y = top;
    if (y >= mm) return true;
  }
  return y >= mm;
}

/** What a ceiling is finished in where nothing is chosen: satin paint in a wet room, matte elsewhere. */
export function defaultCeilingMaterial(roomType: RoomType): FinishMaterialId {
  return isWetRoom(roomType) ? "paint-satin" : "paint-matte";
}

/**
 * A roof's covering where nothing is chosen. A build-up that names a covering (gravel ballast) wins. A generic "roof covering" layer does not name a product, so the roof's shape and the climate decide:
 * flat gravel, hot clay tile, cold standing seam, else shingles.
 */
export function defaultRoofMaterial(envelope: { climate: string; roofLayers: readonly { material: string }[] }, roof: { flat: boolean }): { materialId: FinishMaterialId; source: ResolvedFinish["source"] } {
  for (let i = envelope.roofLayers.length - 1; i >= 0; i -= 1) {
    if (envelope.roofLayers[i]!.material === "gravel") return { materialId: "roof-gravel", source: "envelope" };
  }
  if (roof.flat) return { materialId: "roof-gravel", source: "default" };
  if (envelope.climate === "hot-humid" || envelope.climate === "hot-dry") return { materialId: "roof-clay-tile", source: "default" };
  if (envelope.climate === "cold") return { materialId: "roof-standing-seam", source: "default" };
  return { materialId: "roof-shingle", source: "default" };
}
