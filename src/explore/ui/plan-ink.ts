import type { Point2 } from "@/core/geometry/points";

/**
 * Inking the opening screen's plan: how much of each line shows at a given
 * progress, and how one frame of it is painted. Pure and free of the page, so
 * the drawing can run in a worker and keep moving while the house is being
 * built on the main thread.
 */

/** Walls take this share of the progress; doors, windows and room tints follow. */
export const WALLS_DONE = 0.78;
/** Each wall is drawn over this share of the wall phase, so neighbours overlap into a sweep rather than a queue. */
export const WALL_SPAN = 0.3;

/** How quickly the drawing follows the real progress, per second; it hurries to finish once the house is ready. */
const FOLLOW_RATE = 3.2;
const FINISH_RATE = 10;
/** While no news arrives the pen keeps drifting a little ahead, so a long step never reads as a freeze. */
const DRIFT_PER_SECOND = 0.012;
const DRIFT_AHEAD = 0.06;

export interface InkWall {
  a: Point2;
  b: Point2;
  widthMm: number;
  /** Where in the wall phase (0–1) this wall starts being inked. */
  start: number;
}

export interface InkOpening {
  a: Point2;
  b: Point2;
  widthMm: number;
  kind: "door" | "window";
}

/** Everything needed to paint the plan, as plain data a worker can receive. */
export interface InkSheet {
  viewBox: [number, number, number, number];
  walls: InkWall[];
  openings: InkOpening[];
  rooms: Point2[][];
}

/** Resolved CSS colours (the worker cannot read the page's theme). */
export interface InkColors {
  wall: string;
  room: string;
  window: string;
  paper: string;
  pen: string;
  halo: string;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** How much of a wall is inked: 0 untouched, 1 complete. */
export function wallReveal(wall: Pick<InkWall, "start">, progress: number): number {
  return clamp01((clamp01(progress) / WALLS_DONE - wall.start) / WALL_SPAN);
}

/** Doors and windows are marked in once the walls are mostly up. */
export function openingsReveal(progress: number): number {
  return clamp01((progress - 0.74) / 0.16);
}

/** Rooms take their tint last. */
export function roomsReveal(progress: number): number {
  return clamp01((progress - 0.84) / 0.16);
}

/** The wall being inked right now, and how far along it the pen is, or null when nothing is mid-stroke. */
export function penTip(walls: readonly InkWall[], progress: number): Point2 | null {
  let tip: Point2 | null = null;
  for (const wall of walls) {
    const t = wallReveal(wall, progress);
    if (t > 0 && t < 1) tip = { x: wall.a.x + (wall.b.x - wall.a.x) * t, y: wall.a.y + (wall.b.y - wall.a.y) * t };
  }
  return tip;
}

/**
 * One frame of the pen chasing the real progress. Progress arrives in jumps
 * and sometimes not for a while; the pen glides toward it and creeps a little
 * past it rather than stopping dead.
 */
export function followProgress(shown: number, target: number, ready: boolean, dt: number): number {
  if (ready) {
    const next = shown + (1 - shown) * (1 - Math.exp(-dt * FINISH_RATE));
    return 1 - next < 0.0008 ? 1 : next;
  }
  const next = shown + (target - shown) * (1 - Math.exp(-dt * FOLLOW_RATE));
  return Math.max(next, Math.min(shown + DRIFT_PER_SECOND * dt, target + DRIFT_AHEAD, 0.99));
}

/** Paint the plan at `progress` onto a canvas `width` × `height` device pixels with the sheet's proportions. */
export function paintPlan(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  sheet: InkSheet,
  colors: InkColors,
  progress: number,
  width: number,
  height: number,
): void {
  const [x, y, w] = sheet.viewBox;
  const scale = width / w;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.setTransform(scale, 0, 0, scale, -x * scale, -y * scale);

  const rooms = roomsReveal(progress);
  if (rooms > 0) {
    ctx.globalAlpha = rooms;
    ctx.fillStyle = colors.room;
    for (const polygon of sheet.rooms) {
      ctx.beginPath();
      polygon.forEach((point, i) => (i ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)));
      ctx.closePath();
      ctx.fill();
    }
  }

  ctx.globalAlpha = 1;
  ctx.lineCap = "square";
  ctx.strokeStyle = colors.wall;
  for (const wall of sheet.walls) {
    const t = wallReveal(wall, progress);
    if (t <= 0) continue;
    ctx.lineWidth = wall.widthMm;
    ctx.beginPath();
    ctx.moveTo(wall.a.x, wall.a.y);
    ctx.lineTo(wall.a.x + (wall.b.x - wall.a.x) * t, wall.a.y + (wall.b.y - wall.a.y) * t);
    ctx.stroke();
  }

  const openings = openingsReveal(progress);
  if (openings > 0) {
    ctx.globalAlpha = openings;
    ctx.lineCap = "butt";
    for (const opening of sheet.openings) {
      line(ctx, opening, opening.widthMm + 20, opening.kind === "door" ? colors.paper : colors.window);
      if (opening.kind === "window") line(ctx, opening, opening.widthMm * 0.28, colors.paper);
    }
    ctx.globalAlpha = 1;
  }

  const tip = progress < 0.995 ? penTip(sheet.walls, progress) : null;
  if (tip) {
    dot(ctx, tip, w * 0.016, colors.halo);
    dot(ctx, tip, w * 0.0065, colors.pen);
  }
}

function line(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, segment: InkOpening, width: number, color: string): void {
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(segment.a.x, segment.a.y);
  ctx.lineTo(segment.b.x, segment.b.y);
  ctx.stroke();
}

function dot(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, at: Point2, radius: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(at.x, at.y, radius, 0, Math.PI * 2);
  ctx.fill();
}
