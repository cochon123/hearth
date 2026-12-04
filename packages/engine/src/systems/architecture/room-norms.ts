import { distanceToPolygonBoundary, poleOfInaccessibility } from "@/core/geometry/polygons";
import { ROOM_TYPE_LABELS, type RoomType } from "@/core/model/defaults";
import type { RoomElement } from "@/core/model/elements";
import table from "./room-norms.json";

/**
 * Real-world room norms, measured from open floor-plan datasets by
 * `scripts/norms/build-room-norms.py` and shipped as `room-norms.json`.
 *
 * These are not code minimums. They flag rooms outside what at least 99 in
 * 100 real homes do in every source region, so the design partner hears
 * "an architect would raise an eyebrow here" before anyone else does.
 */
interface NormBand {
  /** 1st percentile of the more lenient source. */
  low: number;
  /** Median, sources weighted equally. */
  typical: number;
  /** 99th percentile of the more lenient source. */
  high: number;
}

export interface RoomNorm {
  samples: number;
  areaM2?: NormBand;
  clearWidthM?: NormBand;
  elongation?: NormBand;
}

export interface RoomNormsTable {
  version: number;
  homes: number;
  sources: { name: string; license: string; url: string; homes: number }[];
  rooms: Partial<Record<RoomType, RoomNorm>>;
}

export const ROOM_NORMS = table as RoomNormsTable;

/** Width of the widest clear spot in the room — a rectangle's short side. */
export function roomClearWidthMm(polygon: RoomElement["polygon"]): number {
  if (polygon.length < 3) return 0;
  const pole = poleOfInaccessibility(polygon, 100);
  return 2 * distanceToPolygonBoundary(pole, polygon);
}

const fmt = (value: number) => (value >= 10 ? value.toFixed(0) : value.toFixed(1));

const NOUNS: Partial<Record<RoomType, string>> = { living: "living room", dining: "dining room" };

function noun(type: RoomType): string {
  return NOUNS[type] ?? ROOM_TYPE_LABELS[type].toLowerCase();
}

function plural(type: RoomType): string {
  const word = noun(type);
  return word.endsWith("s") ? word : `${word}s`;
}

/** One line of real-home sizes for the design partner's checklist. */
export function roomNormsDigest(norms: RoomNormsTable = ROOM_NORMS): string {
  const parts: string[] = [];
  for (const [type, norm] of Object.entries(norms.rooms) as [RoomType, RoomNorm][]) {
    const floor = [
      norm.areaM2 ? `${fmt(norm.areaM2.low)} m²` : "",
      norm.clearWidthM ? `${fmt(norm.clearWidthM.low)} m wide` : "",
    ].filter(Boolean).join(" and ");
    const typical = norm.areaM2 ? ` (typical ${fmt(norm.areaM2.typical)} m²)` : "";
    parts.push(`${plural(type)} at least ${floor}${typical}`);
  }
  return parts.join("; ");
}

