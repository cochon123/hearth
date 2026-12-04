import { type Point2, translatePoint } from "../geometry/points";
import { pointAlongSegment, projectPointOnSegment, segmentLength } from "../geometry/segments";
import type { HouseElement, WallElement } from "./elements";
import { isWall } from "./guards";
import type { HouseModel } from "./types";

/**
 * Known cross-element id fields. Cascade-delete walks these names so core
 * never imports a system folder.
 */
export const ELEMENT_REF_FIELDS = [
  "wallId",
  "fromId",
  "toId",
  "circuitId",
  "panelId",
  "roomId",
  "roomIds",
  "zoneId",
  "equipmentId",
  "controlledByIds",
  "servesLevelIds",
] as const;

/** Distance from a host wall at which a move detaches a wall-hosted element. */
export const HOST_DETACH_MM = 400;

function isPoint2(value: unknown): value is Point2 {
  if (!value || typeof value !== "object") return false;
  const o = value as Record<string, unknown>;
  return typeof o.x === "number" && typeof o.y === "number";
}

function asRecord(el: HouseElement): Record<string, unknown> {
  return el as unknown as Record<string, unknown>;
}

function wallOf(model: HouseModel, wallId: unknown): WallElement | undefined {
  if (typeof wallId !== "string") return undefined;
  const el = model.elements[wallId];
  return el && isWall(el) ? el : undefined;
}

function openingWidth(rec: Record<string, unknown>): number {
  return typeof rec.widthMm === "number" && Number.isFinite(rec.widthMm) ? rec.widthMm : 0;
}

function hostedWorldPoint(rec: Record<string, unknown>, wall: WallElement): Point2 | null {
  if (isPoint2(rec.position)) return rec.position;
  if (typeof rec.offsetMm === "number") return pointAlongSegment(wall.a, wall.b, rec.offsetMm);
  return null;
}

function requiresHostWall(el: HouseElement): boolean {
  return el.kind === "door" || el.kind === "window";
}

function hasPlanGeometry(rec: Record<string, unknown>, hosted: boolean): boolean {
  if (hosted) return true;
  if (isPoint2(rec.position)) return true;
  if (isPoint2(rec.a) && isPoint2(rec.b)) return true;
  if (Array.isArray(rec.points) && rec.points.some(isPoint2)) return true;
  if (Array.isArray(rec.polygon) && rec.polygon.some(isPoint2)) return true;
  return false;
}

/** Translate every recognised geometry field. Host ids are left alone. */
export function translateGeometry(el: HouseElement, dx: number, dy: number): HouseElement {
  if (dx === 0 && dy === 0) return el;
  const rec = asRecord(el);
  const next: Record<string, unknown> = { ...rec };
  let changed = false;
  if (isPoint2(rec.position)) {
    next.position = translatePoint(rec.position, dx, dy);
    if (el.kind === "electrical.device" && "roomId" in rec) next.roomId = undefined;
    changed = true;
  }
  if (isPoint2(rec.a)) {
    next.a = translatePoint(rec.a, dx, dy);
    changed = true;
  }
  if (isPoint2(rec.b)) {
    next.b = translatePoint(rec.b, dx, dy);
    changed = true;
  }
  if (Array.isArray(rec.points)) {
    next.points = rec.points.map((p) => (isPoint2(p) ? translatePoint(p, dx, dy) : p));
    changed = true;
  }
  if (Array.isArray(rec.polygon)) {
    next.polygon = rec.polygon.map((p) => (isPoint2(p) ? translatePoint(p, dx, dy) : p));
    changed = true;
  }
  return changed ? (next as unknown as HouseElement) : el;
}

/**
 * Move an element in plan space.
 *
 * - `position`, `points`, `a`/`b`, and `polygon` translate by (dx, dy).
 * - Wall-hosted elements (`wallId` + `offsetMm`): the moved point is projected
 *   onto the host wall. If the projected distance is ≤ 400 mm (or the kind
 *   requires a wall — door/window), the element stays hosted and `offsetMm` is
 *   clamped to the wall. Otherwise `wallId` / `offsetMm` / matching `hostId`
 *   are cleared and a free `position` is stored.
 * - Kinds with no plan geometry (circuits, zones) are no-ops.
 */
export function moveElement(el: HouseElement, dx: number, dy: number, model: HouseModel): HouseElement {
  if (dx === 0 && dy === 0) return el;
  const rec = asRecord(el);
  const wall = wallOf(model, rec.wallId);
  const hosted = Boolean(wall) && typeof rec.offsetMm === "number";

  if (hosted && wall) {
    const current = hostedWorldPoint(rec, wall);
    if (!current) return el;
    const moved = translatePoint(current, dx, dy);
    const proj = projectPointOnSegment(moved, wall.a, wall.b);
    const len = segmentLength(wall.a, wall.b);
    const width = openingWidth(rec);
    const maxOffset = Math.max(0, len - width);
    const clamped = Math.max(0, Math.min(proj.offsetMm, maxOffset));
    if (!requiresHostWall(el) && proj.distanceMm > HOST_DETACH_MM) {
      const next: Record<string, unknown> = {
        ...rec,
        position: moved,
        wallId: undefined,
        offsetMm: undefined,
        ...(el.kind === "electrical.device" ? { roomId: undefined, wallSide: undefined } : {}),
      };
      if (next.hostId === rec.wallId) next.hostId = undefined;
      return next as unknown as HouseElement;
    }
    const onWall = pointAlongSegment(wall.a, wall.b, clamped);
    const next: Record<string, unknown> = { ...rec, offsetMm: clamped };
    if (el.kind === "electrical.device" && "roomId" in rec) next.roomId = undefined;
    if (isPoint2(rec.position)) next.position = onWall;
    return next as unknown as HouseElement;
  }

  if (!hasPlanGeometry(rec, false)) return el;
  return translateGeometry(el, dx, dy);
}

export function forEachGeometryPoint(
  el: HouseElement,
  model: HouseModel,
  visit: (x: number, y: number) => void,
): void {
  const rec = asRecord(el);
  if (isPoint2(rec.position)) visit(rec.position.x, rec.position.y);
  if (isPoint2(rec.a)) visit(rec.a.x, rec.a.y);
  if (isPoint2(rec.b)) visit(rec.b.x, rec.b.y);
  if (Array.isArray(rec.points)) {
    for (const p of rec.points) if (isPoint2(p)) visit(p.x, p.y);
  }
  if (Array.isArray(rec.polygon)) {
    for (const p of rec.polygon) if (isPoint2(p)) visit(p.x, p.y);
  }
  const wall = wallOf(model, rec.wallId);
  if (wall && typeof rec.offsetMm === "number") {
    const a = pointAlongSegment(wall.a, wall.b, rec.offsetMm);
    visit(a.x, a.y);
    const width = openingWidth(rec);
    if (width > 0) {
      const b = pointAlongSegment(wall.a, wall.b, rec.offsetMm + width);
      visit(b.x, b.y);
    }
  }
}

export function scrubDeletedRefs(el: HouseElement, deleted: ReadonlySet<string>): HouseElement {
  const rec = asRecord(el);
  let changed = false;
  const next: Record<string, unknown> = { ...rec };
  for (const field of ELEMENT_REF_FIELDS) {
    const val = rec[field];
    if (typeof val === "string") {
      if (deleted.has(val)) {
        next[field] = undefined;
        changed = true;
      }
    } else if (Array.isArray(val)) {
      const kept = val.filter((item) => !(typeof item === "string" && deleted.has(item)));
      if (kept.length !== val.length) {
        next[field] = kept;
        changed = true;
      }
    }
  }
  return changed ? (next as unknown as HouseElement) : el;
}
