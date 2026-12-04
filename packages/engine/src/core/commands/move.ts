import { translatePoint, type Point2 } from "../geometry/points";
import {
  distanceToSegment,
  pointAlongSegment,
  projectPointOnSegment,
  segmentLength,
  segmentNormal,
} from "../geometry/segments";
import { moveElement, translateGeometry } from "../model/geometry-fields";
import type { HouseElement, WallElement } from "../model/elements";
import { isRoom, isWall } from "../model/guards";
import { hostedOn } from "../model/queries";
import type { HouseModel } from "../model/types";

/**
 * Drawing slop when deciding that a wall end touches another wall. Added to
 * half the other wall's thickness, so ends drawn to the centreline or to the
 * face both count as joined.
 */
export const WALL_JOIN_EPS_MM = 5;

/**
 * How far past the moved wall's face a room vertex may sit and still follow
 * it. Rooms are often traced inset from the face (the sample house keeps them
 * up to a full thickness off the centreline).
 */
export const ROOM_EDGE_GAP_MM = 150;

export interface MoveOptions {
  /** Relocate only the selection (and openings on moved walls). Joined walls and rooms stay put. */
  detach?: boolean;
}

/** A wall's line during the move: a selected wall's line shifts across itself, any other stays put. */
interface Line {
  wall: WallElement;
  normal: Point2;
  moving: boolean;
}

/** |sin| between two walls above which they cross for good (about 10°); below it they are a straight run. */
const CROSSING_SIN = 0.17;

function isPoint2(value: unknown): value is Point2 {
  if (!value || typeof value !== "object") return false;
  const o = value as Record<string, unknown>;
  return typeof o.x === "number" && typeof o.y === "number";
}

function dot(a: Point2, b: Point2): number {
  return a.x * b.x + a.y * b.y;
}

function crossSin(a: Point2, b: Point2): number {
  return Math.abs(a.x * b.y - a.y * b.x);
}

/** Drop sub-micron noise so a point that should stay put keeps its exact coordinates. */
function tidy(v: number): number {
  const r = Math.round(v * 1000) / 1000;
  return r === 0 ? 0 : r;
}

function vec(x: number, y: number): Point2 {
  return { x: tidy(x), y: tidy(y) };
}

function isZero(v: Point2 | null): boolean {
  return !v || (v.x === 0 && v.y === 0);
}

function sameVec(a: Point2 | null, b: Point2 | null): boolean {
  const za = a ?? { x: 0, y: 0 };
  const zb = b ?? { x: 0, y: 0 };
  return za.x === zb.x && za.y === zb.y;
}

/** The displacement v with v·n1 = c1 and v·n2 = c2 (two crossing lines). */
function solve(n1: Point2, c1: number, n2: Point2, c2: number): Point2 {
  const det = n1.x * n2.y - n1.y * n2.x;
  return vec((c1 * n2.y - c2 * n1.y) / det, (n1.x * c2 - n2.x * c1) / det);
}

/** Component of d across a wall. */
function across(normal: Point2, d: Point2): Point2 {
  const k = dot(d, normal);
  return vec(normal.x * k, normal.y * k);
}

/**
 * Where a point tied to some wall lines goes, so it stays on every one of
 * them. Selected lines shift by d across themselves; the rest stay put.
 *
 * - Two crossing selected lines (a corner inside the selection): the full d.
 * - One selected direction: slide along a crossing line that stays put
 *   (`anchor` first, so an unselected wall keeps its own direction). That is
 *   what keeps a wall plumb when the wall it meets is dragged off-axis.
 * - Nothing crossing stays put: null, the caller decides.
 */
function resolve(lines: readonly Line[], d: Point2, anchor?: Line): Point2 | "unanchored" | null {
  const moving = lines.filter((l) => l.moving);
  const first = moving[0];
  if (!first) return null;
  if (moving.some((l) => crossSin(first.normal, l.normal) >= CROSSING_SIN)) return vec(d.x, d.y);
  const crossing = (l: Line) => !l.moving && crossSin(first.normal, l.normal) >= CROSSING_SIN;
  const still = anchor && crossing(anchor) ? anchor : lines.find(crossing);
  if (still) return solve(first.normal, dot(d, first.normal), still.normal, 0);
  return "unanchored";
}

/** Walls whose body (ends or side) touches p: within half their thickness plus drawing slop. */
function wallsAt(p: Point2, self: WallElement | null, lines: readonly Line[]): Line[] {
  return lines.filter(
    (l) =>
      l.wall !== self &&
      distanceToSegment(p, l.wall.a, l.wall.b) <= l.wall.thicknessMm / 2 + WALL_JOIN_EPS_MM,
  );
}

/** Walls whose line a room vertex sits on, allowing for rooms traced inset from the face. */
function wallsUnderRoomVertex(p: Point2, lines: readonly Line[]): Line[] {
  return lines.filter((l) => {
    const band = l.wall.thicknessMm / 2 + ROOM_EDGE_GAP_MM;
    const proj = projectPointOnSegment(p, l.wall.a, l.wall.b);
    const length = segmentLength(l.wall.a, l.wall.b);
    if (proj.offsetMm < -band || proj.offsetMm > length + band) return false;
    return Math.abs(dot({ x: p.x - l.wall.a.x, y: p.y - l.wall.a.y }, l.normal)) <= band;
  });
}

function shift(p: Point2, d: Point2 | null): Point2 {
  return d ? translatePoint(p, d.x, d.y) : p;
}

/**
 * Keep an opening where it was along its wall after the wall stretched, moved
 * by `carry` (how far the wall itself went across), clamped so it still fits.
 */
function rehost(child: HouseElement, before: WallElement, after: WallElement, carry: Point2): HouseElement {
  const rec = child as unknown as Record<string, unknown>;
  if (typeof rec.offsetMm !== "number") return child;
  const world = shift(pointAlongSegment(before.a, before.b, rec.offsetMm), carry);
  const proj = projectPointOnSegment(world, after.a, after.b);
  const width = typeof rec.widthMm === "number" && Number.isFinite(rec.widthMm) ? rec.widthMm : 0;
  const maxOffset = Math.max(0, segmentLength(after.a, after.b) - width);
  // Round off projection noise so an opening that stayed put keeps its exact offset.
  const offsetMm = Math.round(Math.max(0, Math.min(proj.offsetMm, maxOffset)) * 1000) / 1000;
  if (offsetMm === rec.offsetMm && isZero(carry)) return child;
  const next: Record<string, unknown> = { ...rec, offsetMm };
  if (isPoint2(rec.position)) next.position = pointAlongSegment(after.a, after.b, offsetMm);
  return next as unknown as HouseElement;
}

/**
 * Move the selected walls and everything joined to them so every wall keeps
 * its direction: a selected wall's line shifts across itself by d, every
 * joint lands where the lines meeting there now cross, and room vertices on
 * those lines follow the same way. Everything is measured against the model
 * before the move, so a group of walls is resolved in one pass.
 */
function moveJoinedWalls(
  model: HouseModel,
  elements: Record<string, HouseElement>,
  group: ReadonlySet<string>,
  d: Point2,
): void {
  const byLevel = new Map<string, Line[]>();
  const levelsMoving = new Set<string>();
  for (const el of Object.values(model.elements)) {
    if (!isWall(el)) continue;
    const moving = group.has(el.id);
    if (moving) levelsMoving.add(el.levelId);
    const list = byLevel.get(el.levelId) ?? [];
    list.push({ wall: el, normal: segmentNormal(el.a, el.b), moving });
    byLevel.set(el.levelId, list);
  }

  for (const levelId of levelsMoving) {
    const lines = byLevel.get(levelId)!;
    for (const line of lines) {
      const { wall } = line;
      const endA = resolve([line, ...wallsAt(wall.a, wall, lines)], d, line);
      const endB = resolve([line, ...wallsAt(wall.b, wall, lines)], d, line);
      let da: Point2 | null;
      let db: Point2 | null;
      if (line.moving) {
        // An end with nothing crossing to hold it keeps the wall rigid with
        // the other end, or takes the full drag when both ends are loose.
        const full = vec(d.x, d.y);
        da = endA === "unanchored" ? (endB && endB !== "unanchored" ? endB : full) : endA;
        db = endB === "unanchored" ? (endA && endA !== "unanchored" ? endA : full) : endB;
      } else {
        // A straight run continuing a selected wall: its end follows fully so the run stays closed.
        da = endA === "unanchored" ? vec(d.x, d.y) : endA;
        db = endB === "unanchored" ? vec(d.x, d.y) : endB;
      }
      if (isZero(da) && isZero(db)) continue;

      const after: WallElement = { ...wall, a: shift(wall.a, da), b: shift(wall.b, db) };
      elements[wall.id] = after;
      const carry = line.moving ? across(line.normal, d) : { x: 0, y: 0 };
      for (const child of hostedOn(model, wall.id)) {
        elements[child.id] =
          sameVec(da, db) && da ? translateGeometry(child, da.x, da.y) : rehost(child, wall, after, carry);
      }
    }

    for (const el of Object.values(model.elements)) {
      if (el.levelId !== levelId || !isRoom(el) || group.has(el.id)) continue;
      let changed = false;
      const polygon = el.polygon.map((p) => {
        const ties = wallsUnderRoomVertex(p, lines);
        const r = resolve(ties, d);
        // On selected walls that all run one way with nothing crossing: move across them only.
        const dp = r === "unanchored" ? across(ties.find((l) => l.moving)!.normal, d) : r;
        if (isZero(dp)) return p;
        changed = true;
        return shift(p, dp);
      });
      if (changed) elements[el.id] = { ...el, polygon };
    }
  }
}

/**
 * Move a selection by (dx, dy) as one design change.
 *
 * - Unless `detach`, walls never change direction, so a square plan stays
 *   square. A selected wall moves across itself by the drag; an end joined
 *   to a crossing wall that is not selected slides along that wall, so the
 *   along-the-wall part of the drag is dropped once a wall is held at an end
 *   (a wall joined at both ends only moves across). An end with nothing
 *   crossing to hold it keeps the wall rigid; a loose wall takes the full
 *   drag. Walls selected together share their corners, so a whole block
 *   translates freely.
 * - Unless `detach`, unselected walls joined to a selected one (at a corner
 *   or a T-junction) stretch along their own line to meet it. A wall
 *   continuing a selected one in a straight run follows fully.
 * - Openings on a wall that moved rigidly travel with it; on a stretched wall
 *   they keep their place along it (crossing with it if it is selected),
 *   clamped to fit. Openings that are also selected are not moved twice.
 * - Unless `detach`, unselected room vertices on a selected wall's line
 *   (within half its thickness + `ROOM_EDGE_GAP_MM`, inside its extent) follow
 *   the same rule as wall ends, so room edges stay on their walls.
 * - `detach` translates the selection by the full drag and leaves everything
 *   else where it is.
 * - Other selected elements use `moveElement` (hosted ones slide along their wall).
 *
 * Returns the next element map, or null when nothing changed.
 */
export function moveElementsInModel(
  model: HouseModel,
  ids: readonly string[],
  dx: number,
  dy: number,
  options: MoveOptions = {},
): Record<string, HouseElement> | null {
  if (dx === 0 && dy === 0) return null;
  const group = new Set(ids.filter((id) => model.elements[id]));
  if (group.size === 0) return null;

  let anyWall = false;
  const carried = new Set<string>();
  for (const id of group) {
    const el = model.elements[id]!;
    if (!isWall(el)) continue;
    anyWall = true;
    for (const child of hostedOn(model, el.id)) carried.add(child.id);
  }

  const elements: Record<string, HouseElement> = { ...model.elements };
  if (anyWall) {
    if (options.detach) {
      for (const id of group) {
        const el = model.elements[id]!;
        if (!isWall(el)) continue;
        elements[id] = translateGeometry(el, dx, dy);
        for (const child of hostedOn(model, id)) elements[child.id] = translateGeometry(child, dx, dy);
      }
    } else {
      moveJoinedWalls(model, elements, group, { x: dx, y: dy });
    }
  }

  // Hosted members slide along their wall as it is after any stretch.
  const staged: HouseModel = { ...model, elements };
  for (const id of group) {
    if (carried.has(id)) continue;
    const el = elements[id]!;
    if (isWall(el)) continue;
    const moved = moveElement(el, dx, dy, staged);
    if (moved !== el) elements[id] = moved;
  }
  const changed = Object.keys(elements).some((id) => elements[id] !== model.elements[id]);
  return changed ? elements : null;
}
