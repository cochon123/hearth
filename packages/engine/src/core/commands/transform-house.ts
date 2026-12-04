import type { Command } from "./types";
import type { HouseModel } from "../model/types";

export type MirrorAxis = "left-right" | "front-back";

export interface HouseTransform {
  /** left-right swaps east and west (x); front-back swaps north and south (y). */
  mirror?: MirrorAxis;
  /** Clockwise in plan, about the centre of the transformed elements. */
  rotateDeg?: 90 | 180 | 270;
  /** Elements to transform; omitted means the whole house. */
  ids?: string[];
}

interface Pt {
  x: number;
  y: number;
}

function isPoint(value: unknown): value is Pt {
  return !!value && typeof value === "object" && typeof (value as Pt).x === "number" && typeof (value as Pt).y === "number";
}

function pointsOf(rec: Record<string, unknown>): Pt[] {
  const out: Pt[] = [];
  for (const key of ["position", "a", "b"]) if (isPoint(rec[key])) out.push(rec[key] as Pt);
  for (const key of ["polygon", "points"]) {
    const list = rec[key];
    if (Array.isArray(list)) for (const p of list) if (isPoint(p)) out.push(p);
  }
  return out;
}

const round = (n: number) => Math.round(n * 10) / 10;

/**
 * Element updates that mirror and/or rotate part or all of a house in place.
 * Mirroring keeps each wall's a→b order, so openings keep their offsets; it
 * flips door swings, swaps left and right wall-face finishes, and reverses
 * outlines so they keep their winding.
 */
export function transformHouseCommands(model: HouseModel, transform: HouseTransform): Command[] {
  const chosen = new Set(
    transform.ids?.length ? transform.ids.filter((id) => model.elements[id]) : Object.keys(model.elements),
  );
  // Whatever hangs on a chosen element (doors, windows, finishes, wall
  // devices) moves with it, or the selection would tear apart.
  for (let grew = true; grew;) {
    grew = false;
    for (const [id, el] of Object.entries(model.elements)) {
      if (chosen.has(id)) continue;
      const rec = el as unknown as Record<string, unknown>;
      const host = typeof rec.wallId === "string" ? rec.wallId : typeof rec.hostId === "string" ? rec.hostId : undefined;
      if (host && chosen.has(host)) {
        chosen.add(id);
        grew = true;
      }
    }
  }
  const ids = [...chosen];
  const pts = ids.flatMap((id) => pointsOf(model.elements[id] as unknown as Record<string, unknown>));
  if (!pts.length) return [];
  const minX = Math.min(...pts.map((p) => p.x));
  const maxX = Math.max(...pts.map((p) => p.x));
  const minY = Math.min(...pts.map((p) => p.y));
  const maxY = Math.max(...pts.map((p) => p.y));
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const rot = ((transform.rotateDeg ?? 0) % 360 + 360) % 360;
  const mirror = transform.mirror;

  const map = (p: Pt): Pt => {
    let x = p.x;
    let y = p.y;
    if (mirror === "left-right") x = 2 * cx - x;
    if (mirror === "front-back") y = 2 * cy - y;
    if (rot) {
      // Plan y points down, so a positive angle turns clockwise on screen.
      const rad = (rot * Math.PI) / 180;
      const dx = x - cx;
      const dy = y - cy;
      x = cx + dx * Math.cos(rad) - dy * Math.sin(rad);
      y = cy + dx * Math.sin(rad) + dy * Math.cos(rad);
    }
    return { x: round(x), y: round(y) };
  };
  const turn = (deg: number): number => {
    let r = deg;
    if (mirror === "left-right") r = 180 - r;
    if (mirror === "front-back") r = -r;
    return ((r + rot) % 360 + 360) % 360;
  };

  const commands: Command[] = [];
  for (const id of ids) {
    const rec = model.elements[id] as unknown as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    for (const key of ["position", "a", "b"]) if (isPoint(rec[key])) patch[key] = map(rec[key] as Pt);
    for (const key of ["polygon", "points"]) {
      const list = rec[key];
      if (!Array.isArray(list)) continue;
      const mapped = list.map((p) => (isPoint(p) ? map(p) : p));
      // A reflection reverses winding; outlines keep theirs.
      patch[key] = mirror && key === "polygon" ? mapped.reverse() : mapped;
    }
    if (typeof rec.rotation === "number") patch.rotation = turn(rec.rotation);
    if (mirror && rec.kind === "door" && (rec.swing === "left" || rec.swing === "right")) {
      patch.swing = rec.swing === "left" ? "right" : "left";
    }
    if (mirror && rec.kind === "finishes.finish" && chosen.has(String(rec.hostId)) && (rec.surface === "left" || rec.surface === "right")) {
      const host = model.elements[String(rec.hostId)];
      if (host?.kind === "wall") patch.surface = rec.surface === "left" ? "right" : "left";
    }
    if (Object.keys(patch).length) commands.push({ type: "element.update", payload: { id, patch } } as Command);
  }
  return commands;
}
