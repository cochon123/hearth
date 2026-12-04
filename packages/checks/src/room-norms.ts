import { formatNumber } from "@hearth/words";
import { formatModelArea, formatModelLength, roomAreaMm2, type CheckContext, type RoomFact } from './context';
import { distanceToPolygonBoundary, poleOfInaccessibility } from '@hearth/engine/src/core/geometry/polygons';
import { ROOM_TYPE_LABELS, type RoomType } from '@hearth/engine/src/core/model/defaults';
import type { Issue } from '@hearth/engine/src/core/validation/types';
import table from '@hearth/engine/src/systems/architecture/room-norms.json';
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
export function roomClearWidthMm(polygon: RoomFact["polygon"]): number {
  if (polygon.length < 3) return 0;
  const pole = poleOfInaccessibility(polygon, 100);
  return 2 * distanceToPolygonBoundary(pole, polygon);
}

const fmt = (value: number) => (value >= 10 ? value.toFixed(0) : value.toFixed(1));
// a finding's sentence, read by the AI in English
const homesLabel = (homes: number) => `${formatNumber(Math.floor(homes / 1000), { lang: "en" })},000`;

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

export function validateRoomNorms(model: CheckContext, norms: RoomNormsTable = ROOM_NORMS): Issue[] {
  const issues: Issue[] = [];
  const rooms = model.rooms;
  const homes = homesLabel(norms.homes);
  const area2 = (m2: number) => formatModelArea(model, m2 * 1e6, m2 >= 10 ? 0 : 1);
  const across = (m: number) => formatModelLength(model, m * 1000, m >= 10 ? 0 : 1);

  for (const room of rooms) {
    const norm = norms.rooms[room.roomType];
    if (!norm || room.polygon.length < 3) continue;
    const area = roomAreaMm2(room) / 1e6;
    if (area <= 0) continue;
    const width = roomClearWidthMm(room.polygon) / 1000;
    const name = room.name ?? ROOM_TYPE_LABELS[room.roomType];
    const kind = noun(room.roomType);
    const kinds = plural(room.roomType);
    const base = {
      systemId: "architecture",
      severity: "warning" as const,
      levelId: room.levelId,
      roomId: room.id,
      elementIds: [room.id],
    };

    if (norm.areaM2 && area < norm.areaM2.low) {
      issues.push({
        ...base,
        id: `arch.norms.room.small.${room.id}`,
        code: "arch.norms.room.small",
        title: `Small ${kind} “${name}”`,
        message: `“${name}” is ${area2(area)}. Across ${homes} real homes, at least 99 in 100 ${kinds} are bigger than ${area2(norm.areaM2.low)}; a typical one is about ${area2(norm.areaM2.typical)}.`,
        suggestion: `Grow “${name}” past ${area2(norm.areaM2.low)}, or give the space a use that suits its size.`,
      });
    }

    if (norm.clearWidthM && width > 0 && width < norm.clearWidthM.low) {
      issues.push({
        ...base,
        id: `arch.norms.room.narrow.${room.id}`,
        code: "arch.norms.room.narrow",
        title: `Narrow ${kind} “${name}”`,
        message: `“${name}” is only ${across(width)} wide. Across ${homes} real homes, at least 99 in 100 ${kinds} are wider than ${across(norm.clearWidthM.low)}; a typical one is about ${across(norm.clearWidthM.typical)}.`,
        suggestion: `Widen “${name}” to at least ${across(norm.clearWidthM.low)} so furniture and a clear path both fit.`,
      });
    }

    const elongation = width > 0 ? area / (width * width) : 0;
    if (norm.elongation && elongation > norm.elongation.high) {
      issues.push({
        ...base,
        id: `arch.norms.room.elongated.${room.id}`,
        code: "arch.norms.room.elongated",
        title: `Long, thin ${kind} “${name}”`,
        message: `“${name}” is about ${fmt(elongation)} times longer than it is wide. Across ${homes} real homes, at least 99 in 100 ${kinds} stay under ${fmt(norm.elongation.high)} to 1; long, thin rooms are hard to furnish and feel like corridors.`,
        suggestion: `Bring “${name}” closer to a square, or split off the far end as its own space.`,
      });
    }
  }

  issues.push(...programIssues(rooms));
  return issues;
}

/** Whole-home program: a home with bedrooms has a kitchen and a bathroom. */
function programIssues(rooms: RoomFact[]): Issue[] {
  const bedrooms = rooms.filter((r) => r.roomType === "bedroom");
  if (bedrooms.length === 0) return [];
  const issues: Issue[] = [];
  const count = `${bedrooms.length} bedroom${bedrooms.length === 1 ? "" : "s"}`;
  const elementIds = bedrooms.map((r) => r.id).slice(0, 4);

  if (!rooms.some((r) => r.roomType === "kitchen")) {
    issues.push({
      id: "arch.norms.kitchen.missing",
      code: "arch.norms.kitchen.missing",
      systemId: "architecture",
      severity: "warning",
      title: "This home has no kitchen",
      message: `The plan has ${count} but no kitchen. Practically every real home has one.`,
      suggestion: "Add a kitchen room, open to the living area or with its own door.",
      elementIds,
    });
  }

  if (!rooms.some((r) => r.roomType === "bathroom" || r.roomType === "powder")) {
    issues.push({
      id: "arch.norms.bath.missing",
      code: "arch.norms.bath.missing",
      systemId: "architecture",
      severity: "warning",
      title: "This home has no bathroom",
      message: `The plan has ${count} but no bathroom or toilet.`,
      suggestion: "Add a bathroom off a hall, close to the bedrooms.",
      elementIds,
    });
  }
  return issues;
}
