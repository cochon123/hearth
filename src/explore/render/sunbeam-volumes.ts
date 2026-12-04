import { visitContains, type VisitBuilding } from "@hearth/scene";
import { FLOOR_LIFT_M } from "../build/floors";
import type { SkySample } from "./sun";

/**
 * Where sunlight enters the house. Each window the sun reaches is an oblique
 * box: the glazed aperture pushed along the direction the light travels.
 * Pure maths, no rendering; `sunbeams.tsx` turns these into volumetric light.
 */

export type V3 = [number, number, number];

export const SHAFT = {
  /** The sun must be at least this high (radians, about 2 degrees). */
  minAltitude: 0.035,
  /** Cosine between the sun and the outward wall normal below which no light enters. */
  minFacing: 0.02,
  /** Cosine at which a shaft is at full strength; it fades in below this. */
  fullFacing: 0.3,
  /** Clear glazing is inset from the window opening by the frame and sash (m). */
  inset: 0.07,
  /** The shaft starts this far behind the frame's inner face, so it never begins inside timber (m). */
  startBehind: 0.075,
  /** A shaft never reaches farther than this along the light (m). */
  maxLength: 14,
} as const;

export interface SunShaft {
  windowId: string;
  levelId: string;
  /** Aperture corner at the bottom of the glazing, world metres. */
  origin: V3;
  /** Aperture edge along the window's width. */
  u: V3;
  /** Aperture edge up the window's height. */
  v: V3;
  /** Unit direction the light travels, into the room. */
  dir: V3;
  /** Finished floor and ceiling heights of the storey (m). */
  floorY: number;
  ceilingY: number;
  /** Length along `dir` before the floor or the length cap ends the shaft (m). */
  length: number;
  /** Bounding sphere around the whole shaft. */
  centre: V3;
  radius: number;
  /** 0 when the sun just grazes the glass, 1 once it faces it squarely. */
  facing: number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const smooth = (lo: number, hi: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

/** Every external window the sun currently shines through into a room. */
export function sunShafts(visit: VisitBuilding, sky: Pick<SkySample, "direction" | "altitude">): SunShaft[] {
  if (sky.altitude < SHAFT.minAltitude) return [];
  const dir: V3 = [-sky.direction[0], -sky.direction[1], -sky.direction[2]];
  const shafts: SunShaft[] = [];
  for (const wall of visit.walls) {
    if (wall.wallRole !== "external") continue;
    const level = visit.levels.find(l => l.id === wall.levelId);
    if (!level) continue;
    const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    if (!length) continue;
    const x: V3 = [(wall.b.x - wall.a.x) / length, 0, (wall.b.y - wall.a.y) / length];
    const normal: V3 = [-x[2], 0, x[0]];
    for (const window of wall.openings) {
      if (window.kind !== "window") continue;
      const at = { x: (window.a.x + window.b.x) / 2, y: (window.a.y + window.b.y) / 2 };
      const reachInside = wall.thicknessMm / 2 + 400;
      let room = null, sign = 0;
      for (const side of [1, -1]) {
        const p = { x: at.x + normal[0] * reachInside * side, y: at.y + normal[2] * reachInside * side };
        room = visit.rooms.find(r => r.levelId === level.id && visitContains(p, r.polygon, r.holes));
        if (room) { sign = -side; break; }
      }
      if (!room) continue;
      const outward: V3 = [normal[0] * sign, 0, normal[2] * sign];
      const cosine = dot(sky.direction, outward);
      if (cosine < SHAFT.minFacing) continue;
      const width = window.widthMm * .001 - SHAFT.inset * 2, height = window.heightMm * .001 - SHAFT.inset * 2;
      if (width <= .05 || height <= .05) continue;
      const zLocal = sign * (wall.thicknessMm * .001 / 6 - SHAFT.startBehind);
      const origin: V3 = [at.x * .001 - x[0] * width / 2 + normal[0] * zLocal, (level.elevationMm + window.sillHeightMm) * .001 + SHAFT.inset, at.y * .001 - x[2] * width / 2 + normal[2] * zLocal];
      const inside = { x: at.x - outward[0] * reachInside, y: at.y - outward[2] * reachInside };
      const hole = visit.source.building.stairs.find(s => s.upperStorey === level.storey && s.well && visitContains({ x: inside.x * 10, y: inside.y * 10 }, s.well));
      const floorY = (hole ? hole.lower / 10000 : level.elevationMm * .001) + FLOOR_LIFT_M;
      const reach = Math.min(SHAFT.maxLength, Math.max(0, (origin[1] + height - floorY) / -dir[1]));
      const u: V3 = [x[0] * width, 0, x[2] * width], v: V3 = [0, height, 0];
      const mid: V3 = [origin[0] + (u[0] + dir[0] * reach) / 2, origin[1] + (height + dir[1] * reach) / 2, origin[2] + (u[2] + dir[2] * reach) / 2];
      shafts.push({ windowId: window.id, levelId: level.id, origin, u, v, dir, floorY, ceilingY: room.ceilingMm * .001, length: reach, centre: mid, radius: .5 * (width + height + reach), facing: smooth(SHAFT.minFacing, SHAFT.fullFacing, cosine) });
    }
  }
  return shafts;
}

/**
 * Maps a world point to the shaft frame: a and b run 0..1 across the aperture,
 * s is metres along the light. Column-major 3x3 for a GLSL `mat3`; the shaft
 * origin is subtracted first. The map is affine, so rays clip analytically.
 */
export function shaftInverse(shaft: SunShaft): number[] {
  const { u, v, dir } = shaft;
  const rows = [cross(v, dir), cross(dir, u), cross(u, v)];
  const det = dot(u, rows[0]!);
  const r = rows.map((row) => row.map((value) => value / det));
  return [r[0]![0]!, r[1]![0]!, r[2]![0]!, r[0]![1]!, r[1]![1]!, r[2]![1]!, r[0]![2]!, r[1]![2]!, r[2]![2]!];
}

export function toShaftFrame(shaft: SunShaft, point: V3): V3 {
  const m = shaftInverse(shaft), p = sub(point, shaft.origin);
  return [m[0]! * p[0] + m[3]! * p[1] + m[6]! * p[2], m[1]! * p[0] + m[4]! * p[1] + m[7]! * p[2], m[2]! * p[0] + m[5]! * p[1] + m[8]! * p[2]];
}

/**
 * The stretch of a ray (origin, unit direction) inside the shaft, clipped by
 * the storey's floor and ceiling and by `limit`. This is the clip the shader
 * runs per pixel. Null when the ray misses.
 */
export function shaftSpan(shaft: SunShaft, origin: V3, dirRay: V3, limit = Infinity): [number, number] | null {
  const q0 = toShaftFrame(shaft, origin), m = shaftInverse(shaft);
  const q1: V3 = [m[0]! * dirRay[0] + m[3]! * dirRay[1] + m[6]! * dirRay[2], m[1]! * dirRay[0] + m[4]! * dirRay[1] + m[7]! * dirRay[2], m[2]! * dirRay[0] + m[5]! * dirRay[1] + m[8]! * dirRay[2]];
  let t0 = 0, t1 = limit;
  const slab = (start: number, rate: number, lo: number, hi: number) => {
    if (Math.abs(rate) < 1e-6) return start >= lo && start <= hi;
    const a = (lo - start) / rate, b = (hi - start) / rate;
    t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
    return true;
  };
  const hit = slab(q0[0], q1[0], 0, 1) && slab(q0[1], q1[1], 0, 1) && slab(q0[2], q1[2], 0, shaft.length)
    && slab(origin[1], dirRay[1], shaft.floorY, shaft.ceilingY);
  return hit && t1 > t0 ? [t0, t1] : null;
}

/**
 * Fills `picked` with the shafts closest to the camera that pass `visible`,
 * nearest first, and returns how many. `away` is scratch of the same size;
 * nothing is allocated, so it can run every frame.
 */
export function pickShafts(shafts: readonly SunShaft[], camera: V3, picked: SunShaft[], away: number[], visible: (shaft: SunShaft) => boolean): number {
  const limit = Math.min(picked.length, away.length);
  let count = 0;
  for (const shaft of shafts) {
    const d = Math.max(0, Math.hypot(shaft.centre[0] - camera[0], shaft.centre[1] - camera[1], shaft.centre[2] - camera[2]) - shaft.radius * 0.5);
    if (count === limit && d >= away[count - 1]!) continue;
    if (!visible(shaft)) continue;
    let at = count < limit ? count++ : count - 1;
    while (at > 0 && away[at - 1]! > d) { picked[at] = picked[at - 1]!; away[at] = away[at - 1]!; at -= 1; }
    picked[at] = shaft; away[at] = d;
  }
  return count;
}
