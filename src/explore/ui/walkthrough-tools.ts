import type { VisitBuilding } from "@hearth/scene";
import type { ExploreAnnotation, ExploreHit, PlanPoint } from "../contracts";
import { pickInWalkthrough } from "../pick";
import { useExploreStore, type WalkthroughTool } from "../store";
import { roomAt, visitRoomName } from "./labels";

export type { WalkthroughTool };

export const WALK_NOTE_PREFIX = "walk-note-";
export const WALK_MEASURE_PREFIX = "walk-measure-";
export const WALK_MEASURE_DRAFT_ID = "walk-measure-draft";
export const WALKTHROUGH_ASK_EVENT = "hearth:walkthrough-ask";

/** Snap onto the first surface when the two hits mostly share a facing. */
const TAPE_SNAP_DOT = 0.75;

/** Plan millimetres for a click in the walkthrough. */
export function hitToPlanPoint(visit: VisitBuilding, hit: ExploreHit, fallbackLevelId: string | null): PlanPoint {
  const levelId = visit.thingOf(hit.elementId)?.levelId ?? fallbackLevelId ?? undefined;
  const level = levelId ? visit.levels.find((l) => l.id === levelId) : visit.levels[0];
  return {
    x: hit.point[0] * 1000,
    y: hit.point[2] * 1000,
    heightMm: hit.point[1] * 1000 - (level?.elevationMm ?? 0),
    levelId,
  };
}

/** Keep a floor (or wall) tape on that surface instead of jumping through the room. */
export function snapTape(from: ExploreHit, hover: ExploreHit): ExploreHit {
  const n = from.normal;
  if (!n) return hover;
  const len = Math.hypot(n[0], n[1], n[2]);
  if (len < 1e-6) return hover;
  const ux = n[0] / len;
  const uy = n[1] / len;
  const uz = n[2] / len;
  if (hover.normal) {
    const [hx, hy, hz] = hover.normal;
    const hlen = Math.hypot(hx, hy, hz);
    if (hlen > 1e-6 && (hx * ux + hy * uy + hz * uz) / hlen < TAPE_SNAP_DOT) return hover;
  }
  const dist =
    (hover.point[0] - from.point[0]) * ux +
    (hover.point[1] - from.point[1]) * uy +
    (hover.point[2] - from.point[2]) * uz;
  return {
    ...hover,
    point: [hover.point[0] - dist * ux, hover.point[1] - dist * uy, hover.point[2] - dist * uz],
    normal: from.normal,
  };
}

export function tapeLengthMm(from: ExploreHit, to: ExploreHit): number {
  const snapped = snapTape(from, to);
  return Math.hypot(
    (snapped.point[0] - from.point[0]) * 1000,
    (snapped.point[1] - from.point[1]) * 1000,
    (snapped.point[2] - from.point[2]) * 1000,
  );
}

/** Physical endpoints. The walkthrough lifts them only when drawing. */
export function tapeMeasure(
  visit: VisitBuilding,
  from: ExploreHit,
  to: ExploreHit,
  id: string,
  fallbackLevelId: string | null = null,
): Extract<ExploreAnnotation, { type: "measure" }> {
  const snapped = snapTape(from, to);
  return {
    id,
    type: "measure",
    from: hitToPlanPoint(visit, from, fallbackLevelId),
    to: hitToPlanPoint(visit, snapped, fallbackLevelId),
  };
}

/** Arm the tape, or put it away when it is already out. A measuring click is not a choice of surface, so the card steps aside. */
export function toggleTape(): void {
  const explore = useExploreStore.getState();
  explore.setTool("measure");
  if (useExploreStore.getState().tool !== "select") pickInWalkthrough(null);
}

/** Drop a half-stretched tape but keep measuring armed; false when there was none. */
export function cancelOpenTape(): boolean {
  const explore = useExploreStore.getState();
  if (!explore.measureFrom) return false;
  explore.setMeasureFrom(null);
  explore.setMeasureHover(null);
  return true;
}

/** True when the click was used by measure or note, so it must not select. */
export function applyWalkthroughClick(visit: VisitBuilding, hit: ExploreHit): boolean {
  const explore = useExploreStore.getState();
  if (explore.tool !== "measure" && explore.tool !== "note") return false;
  if (explore.tool === "measure") {
    const from = explore.measureFrom;
    if (!from) {
      explore.setMeasureFrom(hit);
      pickInWalkthrough(null);
      return true;
    }
    explore.addAnnotations([tapeMeasure(visit, from, hit, `${WALK_MEASURE_PREFIX}${crypto.randomUUID()}`, explore.pose?.levelId ?? null)]);
    explore.setMeasureFrom(null);
    explore.setMeasureHover(null);
    pickInWalkthrough(null);
    return true;
  }
  explore.setNoteDraft(hitToPlanPoint(visit, hit, explore.pose?.levelId ?? null));
  pickInWalkthrough(null);
  return true;
}

export function placeNote(visit: VisitBuilding | null, at: PlanPoint, text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const note: Extract<ExploreAnnotation, { type: "label" }> = {
    id: `${WALK_NOTE_PREFIX}${crypto.randomUUID()}`,
    type: "label",
    at,
    text: trimmed,
    tone: "info",
  };
  const explore = useExploreStore.getState();
  explore.addAnnotations([note]);
  explore.setNoteDraft(null);
  askHearth(notesMessage(visit, [note]));
  return true;
}

/** A note the person pinned to a spot (the design partner's notes anchor to elements). */
type PersonNote = Extract<ExploreAnnotation, { type: "label" }> & { at: PlanPoint };

export function personNotes(annotations: readonly ExploreAnnotation[]): PersonNote[] {
  return annotations.filter((item): item is PersonNote =>
    item.type === "label" && item.id.startsWith(WALK_NOTE_PREFIX) && !("elementId" in item.at),
  );
}

export function notesMessage(visit: VisitBuilding | null, annotations: readonly ExploreAnnotation[]): string {
  const notes = personNotes(annotations).map((note) => ({
    text: note.text,
    where: placeName(visit, note.at.levelId ?? null, note.at.x, note.at.y),
  }));
  if (notes.length === 0) return "";
  if (notes.length === 1) return `While walking: ${notes[0]!.where} — ${notes[0]!.text}`;
  return `While walking I left notes:\n${notes.map((note) => `• ${note.where}: ${note.text}`).join("\n")}`;
}

export function askHearth(text: string): void {
  if (typeof window === "undefined" || !text.trim()) return;
  window.dispatchEvent(new CustomEvent(WALKTHROUGH_ASK_EVENT, { detail: { text } }));
}

function placeName(visit: VisitBuilding | null, levelId: string | null, x: number, y: number): string {
  const room = visit && levelId ? roomAt(visit, levelId, { x, y }) : null;
  if (room) return visitRoomName(room);
  const level = visit && levelId ? visit.levels.find((l) => l.id === levelId) : null;
  return level?.name?.trim() || "this spot";
}
