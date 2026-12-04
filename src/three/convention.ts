import type { Point2 } from "@/core/geometry/points";
import { pointAlongSegment } from "@/core/geometry/segments";
import type { HouseElement } from "@/core/model/elements";
import { isBeam, isDoor, isPost, isRoof, isRoom, isWall, isWindow } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";

const ARCH_STRUCTURE = new Set(["architecture", "structure", "build-sheet"]);

interface GenericRun {
  id: string;
  systemId: string;
  name: string;
  points: Point2[];
  radiusMm: number;
  elevationMm: number;
  runType?: string;
  color: string;
}

interface GenericMarker {
  id: string;
  systemId: string;
  name: string;
  position: Point2;
  elevationMm: number;
  sizeMm: number;
  heightMm: number;
  color: string;
}

function bag(el: HouseElement): Record<string, unknown> {
  return el as unknown as Record<string, unknown>;
}

function asPoint(value: unknown): Point2 | null {
  if (!value || typeof value !== "object") return null;
  const o = value as Record<string, unknown>;
  if (typeof o.x === "number" && typeof o.y === "number") return { x: o.x, y: o.y };
  return null;
}

function asPoints(value: unknown): Point2[] | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const pts: Point2[] = [];
  for (const item of value) {
    const p = asPoint(item);
    if (!p) return null;
    pts.push(p);
  }
  return pts;
}

function num(rec: Record<string, unknown>, key: string): number | undefined {
  const v = rec[key];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function str(rec: Record<string, unknown>, key: string): string | undefined {
  const v = rec[key];
  return typeof v === "string" ? v : undefined;
}

function hashHue(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % 360;
}

function systemFallbackColor(systemId: string): string {
  const hue = hashHue(systemId);
  return `hsl(${hue} 38% 56%)`;
}

function plumbingColor(runType?: string, service?: string, tags?: string[]): string {
  const blob = [runType, service, ...(tags ?? [])].filter(Boolean).join(" ").toLowerCase();
  if (blob.includes("hot")) return "#c45c4a";
  if (blob.includes("cold")) return "#3d86c4";
  if (blob.includes("drain") || blob.includes("waste")) return "#d4a054";
  if (blob.includes("vent")) return "#9a9a98";
  if (blob.includes("supply")) return "#3d86c4";
  return "#3d86c4";
}

function colorForElement(el: HouseElement, rec: Record<string, unknown>): string {
  if (el.systemId === "plumbing") {
    return plumbingColor(str(rec, "runType"), str(rec, "service"), el.tags);
  }
  if (el.systemId === "electrical") return "#e0c35a";
  if (el.systemId === "hvac") return "#3fafa0";
  return systemFallbackColor(el.systemId);
}

function hostedPosition(el: HouseElement, rec: Record<string, unknown>, model: HouseModel): Point2 | null {
  const wallId = str(rec, "wallId");
  const offset = num(rec, "offsetMm");
  if (!wallId || offset === undefined) return null;
  const wall = model.elements[wallId];
  if (!wall || !isWall(wall)) return null;
  return pointAlongSegment(wall.a, wall.b, offset);
}

export function collectGenericRuns(model: HouseModel, levelId?: string): GenericRun[] {
  const out: GenericRun[] = [];
  for (const el of Object.values(model.elements)) {
    if (ARCH_STRUCTURE.has(el.systemId)) continue;
    if (levelId && el.levelId !== levelId) continue;
    if (isWall(el) || isRoom(el) || isRoof(el) || isDoor(el) || isWindow(el) || isBeam(el) || isPost(el)) continue;
    const rec = bag(el);
    const fromField = asPoints(rec.points);
    const a = asPoint(rec.a);
    const b = asPoint(rec.b);
    const points = fromField ?? (a && b ? [a, b] : null);
    if (!points) continue;
    const diameter =
      num(rec, "diameterMm") ??
      (Array.isArray(rec.sizeMm) && typeof rec.sizeMm[0] === "number" ? (rec.sizeMm[0] as number) : undefined);
    const radiusMm = diameter !== undefined ? diameter / 2 : 15;
    const elevationMm = num(rec, "elevationMm") ?? num(rec, "heightMm") ?? 100;
    out.push({
      id: el.id,
      systemId: el.systemId,
      name: el.name ?? el.kind,
      points,
      radiusMm,
      elevationMm,
      runType: str(rec, "runType") ?? str(rec, "service"),
      color: colorForElement(el, rec),
    });
  }
  return out;
}

export function collectGenericMarkers(model: HouseModel, levelId?: string): GenericMarker[] {
  const out: GenericMarker[] = [];
  for (const el of Object.values(model.elements)) {
    if (ARCH_STRUCTURE.has(el.systemId)) continue;
    if (levelId && el.levelId !== levelId) continue;
    if (isWall(el) || isRoom(el) || isRoof(el) || isDoor(el) || isWindow(el) || isBeam(el) || isPost(el)) continue;
    const rec = bag(el);
    if (asPoints(rec.points) || (asPoint(rec.a) && asPoint(rec.b))) continue;
    const hosted = hostedPosition(el, rec, model);
    const position = hosted ?? asPoint(rec.position);
    if (!position) continue;
    const elevationMm = num(rec, "mountHeightMm") ?? num(rec, "elevationMm") ?? 0;
    const diameter = num(rec, "diameterMm");
    const sizeMm = diameter ?? 150;
    const heightMm = num(rec, "heightMm") ?? sizeMm;
    out.push({
      id: el.id,
      systemId: el.systemId,
      name: el.name ?? el.kind,
      position,
      elevationMm,
      sizeMm,
      heightMm,
      color: colorForElement(el, rec),
    });
  }
  return out;
}
