import type { Point2 } from "../geometry/points";
import type { HouseElement } from "../model/elements";
import type { Occurrence } from "./types";

interface LayoutOrigin {
  x: number;
  y: number;
}

function isPoint2(value: unknown): value is Point2 {
  if (!value || typeof value !== "object") return false;
  const o = value as Record<string, unknown>;
  return typeof o.x === "number" && typeof o.y === "number";
}

function transformPoint(p: Point2, occ: Occurrence, origin: LayoutOrigin): Point2 {
  let x = p.x;
  let y = p.y;
  const rot = occ.rotationDeg ?? 0;
  if (rot % 360 !== 0) {
    const rad = (rot * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const dx = x - origin.x;
    const dy = y - origin.y;
    x = origin.x + dx * cos - dy * sin;
    y = origin.y + dx * sin + dy * cos;
  }
  if (occ.mirror) {
    const at = occ.mirror.atMm ?? (occ.mirror.axis === "x" ? origin.x : origin.y);
    if (occ.mirror.axis === "x") x = 2 * at - x;
    else y = 2 * at - y;
  }
  x += occ.dxMm ?? 0;
  y += occ.dyMm ?? 0;
  return { x, y };
}

export function transformElement(el: HouseElement, occ: Occurrence, origin: LayoutOrigin): HouseElement {
  const rot = occ.rotationDeg ?? 0;
  const mirrored = Boolean(occ.mirror);
  const translated = (occ.dxMm ?? 0) !== 0 || (occ.dyMm ?? 0) !== 0;
  if (rot % 360 === 0 && !mirrored && !translated) return el;

  const rec = el as unknown as Record<string, unknown>;
  const next: Record<string, unknown> = { ...rec };
  const mapPoint = (value: unknown) => (isPoint2(value) ? transformPoint(value, occ, origin) : value);

  if (isPoint2(rec.position)) next.position = transformPoint(rec.position, occ, origin);
  if (isPoint2(rec.a)) next.a = transformPoint(rec.a, occ, origin);
  if (isPoint2(rec.b)) next.b = transformPoint(rec.b, occ, origin);
  if (Array.isArray(rec.points)) next.points = rec.points.map(mapPoint);
  if (Array.isArray(rec.polygon)) next.polygon = rec.polygon.map(mapPoint);

  if (typeof rec.rotation === "number" || rot) {
    let rotation = (typeof rec.rotation === "number" ? rec.rotation : 0) + rot;
    if (occ.mirror?.axis === "x") rotation = 180 - rotation;
    next.rotation = ((rotation % 360) + 360) % 360;
  }

  return next as unknown as HouseElement;
}
