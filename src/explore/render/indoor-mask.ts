import type { Point2 } from "@/core/geometry/points";
import type { VisitBuilding } from "@hearth/scene";

/**
 * Which surfaces are inside the house: a top-down map of the rooms, one band
 * per storey. Indoor surfaces take their soft light from the room around
 * them; only outdoor surfaces see the open sky.
 */
export interface IndoorMask {
  /** One byte per texel, 255 inside a room. Bands stacked from the lowest storey up. */
  data: Uint8Array;
  width: number;
  height: number;
  /** Rows per storey, without the empty row above and below each band. */
  band: number;
  /** World x/z of texel (0, 0) and the world size the band covers, metres. */
  origin: [number, number];
  size: [number, number];
  /** World heights bounding each storey, metres. */
  floors: number[];
  tops: number[];
}

export const MAX_MASK_LEVELS = 8;
const TEXEL_M = 0.05;
const MAX_TEXELS = 1024;
const MARGIN_M = 1;
/** Room outlines run along the inner wall faces; grow them so corners read fully indoors. */
const GROW_M = 0.12;

export function buildIndoorMask(visit: VisitBuilding): IndoorMask | null {
  const levels = visit.levels.slice(0, MAX_MASK_LEVELS);
  const rooms = visit.rooms.filter((room) => room.polygon.length >= 3);
  if (!levels.length || !rooms.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const room of rooms) for (const p of room.polygon) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  const origin: [number, number] = [minX / 1000 - MARGIN_M, minY / 1000 - MARGIN_M];
  const size: [number, number] = [(maxX - minX) / 1000 + MARGIN_M * 2, (maxY - minY) / 1000 + MARGIN_M * 2];
  const scale = Math.min(1 / TEXEL_M, MAX_TEXELS / Math.max(size[0], size[1]));
  const width = Math.max(2, Math.ceil(size[0] * scale));
  const band = Math.max(2, Math.ceil(size[1] * scale));
  const height = levels.length * (band + 2);
  const data = new Uint8Array(width * height);
  const grow = Math.max(1, Math.round(GROW_M * scale));
  levels.forEach((level, index) => {
    const row0 = index * (band + 2) + 1;
    for (const room of rooms) if (room.levelId === level.id) {
      fillPolygon(data, width, row0, band, room.polygon.map((p) => ({ x: (p.x / 1000 - origin[0]) / size[0] * width, y: (p.y / 1000 - origin[1]) / size[1] * band })));
      for (const hole of room.holes) fillPolygon(data, width, row0, band, hole.map(p => ({ x: (p.x / 1000 - origin[0]) / size[0] * width, y: (p.y / 1000 - origin[1]) / size[1] * band })), 0);
    }
    dilate(data, width, row0, band, grow);
  });
  return {
    data, width, height, band, origin, size,
    floors: levels.map((level) => level.elevationMm / 1000),
    tops: levels.map((level) => (level.elevationMm + level.heightMm) / 1000),
  };
}

/** Even-odd scanline fill at texel centres, in texel coordinates of one band. */
function fillPolygon(data: Uint8Array, width: number, row0: number, rows: number, polygon: readonly Point2[], value = 255): void {
  const crossings: number[] = [];
  for (let row = 0; row < rows; row++) {
    const y = row + 0.5;
    crossings.length = 0;
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i]!, b = polygon[(i + 1) % polygon.length]!;
      if ((a.y <= y) === (b.y <= y)) continue;
      crossings.push(a.x + (y - a.y) / (b.y - a.y) * (b.x - a.x));
    }
    crossings.sort((p, q) => p - q);
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const from = Math.max(0, Math.ceil(crossings[i]! - 0.5)), to = Math.min(width - 1, Math.floor(crossings[i + 1]! - 0.5));
      for (let x = from; x <= to; x++) data[(row0 + row) * width + x] = value;
    }
  }
}

/** Square max filter within one band, run separably. */
function dilate(data: Uint8Array, width: number, row0: number, rows: number, radius: number): void {
  const line = new Uint8Array(Math.max(width, rows));
  for (let row = 0; row < rows; row++) {
    const at = (row0 + row) * width;
    line.set(data.subarray(at, at + width));
    for (let x = 0; x < width; x++) {
      let value = 0;
      for (let k = Math.max(0, x - radius); k <= Math.min(width - 1, x + radius) && value < 255; k++) value = Math.max(value, line[k]!);
      data[at + x] = value;
    }
  }
  for (let x = 0; x < width; x++) {
    for (let row = 0; row < rows; row++) line[row] = data[(row0 + row) * width + x]!;
    for (let row = 0; row < rows; row++) {
      let value = 0;
      for (let k = Math.max(0, row - radius); k <= Math.min(rows - 1, row + radius) && value < 255; k++) value = Math.max(value, line[k]!);
      data[(row0 + row) * width + x] = value;
    }
  }
}
