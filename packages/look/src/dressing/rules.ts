import type { MaterialKey } from "../ids";
import { unitHash } from "../hash";
import { along, pointInPolygon, segmentLength, signedArea, type Pt } from "../plan";

/**
 * What goes where in a lived-in house, as rules over plain facts (a room's type
 * and outline, a wall's two ends and thickness): which rooms get pictures,
 * curtains, a shelf of dishes or a rail of towels, the space kept clear, the
 * colours that sit well together. No renderer, no model: the 3D of the old app
 * and the rebuild's own read the same rules, so a house is dressed the same
 * wherever it is drawn.
 */

export type WallSide = "left" | "right";

export const LIVED_IN: ReadonlySet<string> = new Set(["living", "dining", "bedroom", "hall", "study", "office", "lobby"]);
/** Kitchens hold a shelf of dishes, bathrooms a rail of towels, in place of pictures. */
export const SHELVED: ReadonlySet<string> = new Set(["kitchen"]);
export const RAILED: ReadonlySet<string> = new Set(["bathroom", "powder"]);
export const CURTAINED: ReadonlySet<string> = new Set(["living", "dining", "bedroom", "study"]);
/** Rooms whose floor is dressed: a rug, plants, a lamp, and what sits on the furniture. */
export const DRESSED: ReadonlySet<string> = new Set(["living", "dining", "bedroom", "study", "office", "hall", "lobby", "kitchen", "bathroom", "powder"]);

/** Space kept clear of corners, openings and tall furniture, mm. */
export const MARGIN_MM = 320;
export const PICTURE_CENTRE_MM = 1500;

export const FRAMES: readonly MaterialKey[] = [
  { look: "paint-satin", color: "#26262a" },
  { look: "wood-oak" },
  { look: "paint-satin", color: "#f1ede6" },
];
export const MAT: MaterialKey = { look: "paint-matte", color: "#f4f1ea" };
export const CURTAIN_TONES = ["#d9d1c3", "#b9b3a6", "#c7bfb2", "#a9b0a4", "#cfc4b4"];
export const ROD: MaterialKey = { look: "paint-satin", color: "#2b2a28" };
/** Rugs come in a few colours: the field and its border. */
export const RUG_COLOURS: readonly [string, string][] = [["#c9b99f", "#a9967a"], ["#9fb0a0", "#7f9382"], ["#c98f73", "#a46f55"], ["#8e9fb0", "#6f8296"]];
export const PLATE_COLOURS = ["#efe9dc", "#33414b", "#b98f6a"];
export const TOWEL_TONES = ["#f1ede4", "#879b92", "#ded0be", "#909eac"];

export interface Run { start: number; end: number }

export interface RoomFact { id: string; roomType: string; polygon: readonly Pt[] }
export interface WallFact { a: Pt; b: Pt; thicknessMm: number }
export interface FacingSpan<R extends RoomFact> { start: number; end: number; room: R }

/** Unit normal of a wall's left or right face on the plan (x right, y down). */
export function sideNormal(wall: WallFact, side: WallSide): Pt {
  const len = segmentLength(wall.a, wall.b) || 1;
  const n = { x: (wall.b.y - wall.a.y) / len, y: -(wall.b.x - wall.a.x) / len };
  return side === "left" ? n : { x: -n.x, y: -n.y };
}

/**
 * The room a point stands in. A bathroom drawn inside a bedroom's outline puts
 * the point in both: it belongs to the smaller, the one nested within the other.
 */
export function roomAt<R extends RoomFact>(probe: Pt, rooms: readonly R[]): R | null {
  let best: R | null = null, area = Infinity;
  for (const candidate of rooms) {
    if (!pointInPolygon(probe, candidate.polygon)) continue;
    const size = Math.abs(signedArea(candidate.polygon));
    if (size < area) { best = candidate; area = size; }
  }
  return best;
}

/**
 * The stretches of a wall's face and the room each looks into. A long wall can
 * border several rooms, so the face is read every 200 mm — a point just past it,
 * looked up in the rooms of the storey — and consecutive readings of the same
 * room make one stretch.
 */
export function facingSpans<R extends RoomFact>(wall: WallFact, side: WallSide, rooms: readonly R[]): FacingSpan<R>[] {
  const n = sideNormal(wall, side);
  const length = segmentLength(wall.a, wall.b);
  const spans: FacingSpan<R>[] = [];
  const step = 200;
  for (let from = 0; from < length; from += step) {
    const to = Math.min(length, from + step);
    const at = along(wall.a, wall.b, (from + to) / 2);
    const room = roomAt({ x: at.x + n.x * (wall.thicknessMm / 2 + 120), y: at.y + n.y * (wall.thicknessMm / 2 + 120) }, rooms);
    if (!room) continue;
    const last = spans[spans.length - 1];
    if (last && last.room === room && last.end >= from - 1) last.end = to;
    else spans.push({ start: from, end: to, room });
  }
  return spans;
}

/** The free stretches of a wall once the blocked spans are taken out. */
export function freeRuns(from: number, to: number, blocked: readonly Run[]): Run[] {
  const sorted = [...blocked].sort((a, b) => a.start - b.start);
  const runs: Run[] = [];
  let cursor = from;
  for (const span of sorted) {
    // Only what stands inside this stretch cuts it; the end of a run is never past the stretch.
    if (span.end <= cursor) continue;
    if (span.start >= to) break;
    if (span.start - cursor > 0) runs.push({ start: cursor, end: Math.min(span.start, to) });
    cursor = Math.max(cursor, span.end);
  }
  if (to - cursor > 0) runs.push({ start: cursor, end: to });
  return runs;
}

/** What a stretch of free wall holds, by the room's kind. */
export type WallDressing = "pictures" | "shelf" | "rail" | null;
export function wallDressing(roomType: string): WallDressing {
  return LIVED_IN.has(roomType) ? "pictures" : SHELVED.has(roomType) ? "shelf" : RAILED.has(roomType) ? "rail" : null;
}

export interface FramePlan { at: number; widthMm: number; heightMm: number; centreMm: number; salt: number }

/** The pictures a free run of wall takes: one landscape or portrait, a pair, or a gallery of three. `roll` is the run's stable 0–1. */
export function pictureLayout(run: Run, roll: number): FramePlan[] {
  const span = run.end - run.start, mid = (run.start + run.end) / 2;
  const count = span >= 2800 && roll > 0.8 ? 3 : span >= 1500 && roll > 0.45 ? 2 : 1;
  if (count === 1) {
    const landscape = span >= 1500 && roll > 0.3;
    return [{ at: mid, widthMm: landscape ? 900 : 520, heightMm: landscape ? 600 : 720, centreMm: PICTURE_CENTRE_MM, salt: 20 }];
  }
  if (count === 2) return [-1, 1].map((dx) => ({ at: mid + dx * 330, widthMm: 520, heightMm: 720, centreMm: PICTURE_CENTRE_MM, salt: 30 }));
  return [-1, 0, 1].map((dx) => ({ at: mid + dx * 560, widthMm: dx === 0 ? 420 : 360, heightMm: dx === 0 ? 560 : 460, centreMm: PICTURE_CENTRE_MM + (dx === 0 ? 0 : 60), salt: 40 }));
}

/**
 * Where a wall's offsets sit on the plan's own axes, so that what hangs on a wall is worked out from the wall's line and not from the record that
 * happens to hold it (a wall cut in two by a new partition is still one line). `origin` is the plan position of offset 0 along the wall's canonical
 * direction (the one that points right, or down for a vertical wall), `sign` says whether offsets grow with it, `across` is where the line stands
 * across that direction, to 100 mm.
 */
export interface WallFrame { origin: number; sign: 1 | -1; across: number }

export function wallFrameOf(a: Pt, b: Pt): WallFrame {
  const len = segmentLength(a, b) || 1;
  const d = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const flip = d.x < -1e-9 || (Math.abs(d.x) <= 1e-9 && d.y < 0);
  const c = flip ? { x: -d.x, y: -d.y } : d;
  return { origin: a.x * c.x + a.y * c.y, sign: flip ? -1 : 1, across: Math.round((a.x * -c.y + a.y * c.x) / 100) * 100 };
}

/** One thing hung on a wall: where its centre is (mm along the wall), how big, and the stable text its looks are drawn from. */
export interface Hanging {
  at: number;
  widthMm: number;
  heightMm: number;
  centreMm: number;
  salt: number;
  /** Named by the room and the place on the plan, never by a wall record or a count. */
  id: string;
  /** The things hung together (a pair, a gallery): their paintings differ from each other. */
  group: string;
  /** False where something stands in the way: not drawn, and not offered, but its looks are still drawn so its neighbours keep theirs. */
  live: boolean;
}

/** The width of a bay along a wall, mm. Whatever hangs in one bay is laid out inside it, and no further. */
export const BAY_MM = 3200;
const BAY_EDGE_MM = 150;

/**
 * What hangs on one stretch of a wall face. The wall is cut into bays at fixed places along its line, so a cabinet, a door or a new partition in one bay
 * leaves every other bay exactly as it was, and a wall cut in two (or a room that grows) keeps what hangs where it hangs. Each bay is laid out as if nothing
 * stood in it. What something stands in the way of is dropped (the ends of the stretch, and the margin kept clear of them, stand in the way like anything else),
 * and a free run of the bay left without any of them is laid out again on its own, as a run of wall always was.
 */
export function wallHangings(
  dressing: Exclude<WallDressing, null>, stretch: Run, blocked: readonly Run[], frame: WallFrame, roomId: string,
): Hanging[] {
  const t = (offset: number) => frame.origin + frame.sign * offset;
  const offsetOf = (at: number) => (at - frame.origin) * frame.sign;
  if (stretch.end - stretch.start < 1000 + 2 * MARGIN_MM) return [];
  const stops: Run[] = [...blocked, { start: -Infinity, end: stretch.start + MARGIN_MM }, { start: stretch.end - MARGIN_MM, end: Infinity }];
  const tFrom = Math.min(t(stretch.start), t(stretch.end)), tTo = Math.max(t(stretch.start), t(stretch.end));
  const out: Hanging[] = [];
  const clear = (from: number, to: number) => !stops.some((span) => from < span.end && to > span.start);
  const place = (run: Run, roll: number, seed: string): Hanging[] => {
    const span = run.end - run.start, mid = (run.start + run.end) / 2;
    const plans: FramePlan[] = dressing === "pictures" ? pictureLayout(run, roll)
      : dressing === "shelf" ? [{ at: mid, widthMm: Math.min(1200, span - 200), heightMm: 0, centreMm: 0, salt: 0 }]
        : [{ at: mid, widthMm: Math.min(700, span - 200), heightMm: 0, centreMm: 0, salt: 0 }];
    return plans.map((p) => ({
      ...p, group: seed, live: clear(p.at - p.widthMm / 2, p.at + p.widthMm / 2),
      id: `${roomId}:${frame.across}:${Math.round(t(p.at) / 10)}`,
    }));
  };
  const bare: Run[] = [];
  for (let k = Math.floor(tFrom / BAY_MM); k * BAY_MM < tTo; k += 1) {
    const from = k * BAY_MM + BAY_EDGE_MM, to = (k + 1) * BAY_MM - BAY_EDGE_MM;
    // A bay that the stretch only just reaches into has no room for anything in it.
    if (Math.min(to, tTo - MARGIN_MM) - Math.max(from, tFrom + MARGIN_MM) < 1000) continue;
    const bay: Run = { start: Math.min(offsetOf(from), offsetOf(to)), end: Math.max(offsetOf(from), offsetOf(to)) };
    const seed = `${roomId}:${frame.across}:b${k}`;
    // A bay left bare stays bare, whatever stands (or stops standing) in it.
    if (unitHash(seed, 11) < 0.25) { bare.push(bay); continue; }
    out.push(...place(bay, unitHash(seed, 12), seed));
  }
  // Where something stands in the way of everything a run of wall would have had, the run is laid out again on its own, as a run of wall always was.
  const lo = stretch.start + MARGIN_MM, hi = stretch.end - MARGIN_MM;
  for (const run of freeRuns(lo, hi, [...stops, ...bare])) {
    if (run.end - run.start < 1000 || out.some((h) => h.live && h.at - h.widthMm / 2 >= run.start - 1 && h.at + h.widthMm / 2 <= run.end + 1)) continue;
    const again = `${roomId}:${frame.across}:r${Math.round(t((run.start + run.end) / 2) / 50)}`;
    out.push(...place(run, unitHash(again, 12), again));
  }
  return out;
}

/** How big a rug is for a room of this floor area, mm. */
export function rugSize(areaM2: number): { w: number; d: number } {
  const w = Math.min(2600, Math.max(1600, Math.sqrt(areaM2) * 560));
  return { w, d: w * 0.7 };
}

/** How many tall plants a room's floor takes. */
export function floorPlants(roomType: string, areaM2: number): number {
  if (roomType === "living") return 1 + Math.floor(areaM2 / 22);
  if (roomType === "kitchen" || roomType === "bathroom" || roomType === "powder") return 0;
  return areaM2 >= 6 || roomType === "hall" ? 1 : 0;
}
