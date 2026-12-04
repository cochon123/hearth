import { type Point2, pointsEqual } from "./points";
import {
  intersectLines,
  pointAlongSegment,
  projectPointOnSegment,
  segmentDirection,
  segmentLength,
  segmentNormal,
} from "./segments";

/** Rectangle covering a wall centreline with the given thickness. */
export function wallPolygon(a: Point2, b: Point2, thicknessMm: number): Point2[] {
  const n = segmentNormal(a, b);
  const hx = n.x * (thicknessMm / 2);
  const hy = n.y * (thicknessMm / 2);
  return [
    { x: a.x + hx, y: a.y + hy },
    { x: b.x + hx, y: b.y + hy },
    { x: b.x - hx, y: b.y - hy },
    { x: a.x - hx, y: a.y - hy },
  ];
}

interface OpeningRange {
  offsetMm: number;
  widthMm: number;
}

/** Dimension-chain points along a wall: ends plus every opening edge. */
export function wallChainPoints(
  lengthMm: number,
  openings: readonly OpeningRange[],
): number[] {
  const pts = [0, lengthMm];
  for (const o of openings) {
    const start = Math.max(0, o.offsetMm);
    const end = Math.min(lengthMm, o.offsetMm + o.widthMm);
    if (end > start) pts.push(start, end);
  }
  return [...new Set(pts)].sort((a, b) => a - b);
}

/** Split a wall centreline into solid runs around openings. */
export function wallRunsMinusOpenings(
  lengthMm: number,
  openings: readonly OpeningRange[],
): { start: number; end: number }[] {
  const sorted = [...openings]
    .map((o) => ({
      start: Math.max(0, o.offsetMm),
      end: Math.min(lengthMm, o.offsetMm + o.widthMm),
    }))
    .filter((o) => o.end > o.start)
    .sort((a, b) => a.start - b.start);

  const merged: { start: number; end: number }[] = [];
  for (const o of sorted) {
    const last = merged[merged.length - 1];
    if (!last || o.start > last.end) merged.push({ ...o });
    else last.end = Math.max(last.end, o.end);
  }

  const runs: { start: number; end: number }[] = [];
  let cursor = 0;
  for (const o of merged) {
    if (o.start > cursor) runs.push({ start: cursor, end: o.start });
    cursor = Math.max(cursor, o.end);
  }
  if (cursor < lengthMm) runs.push({ start: cursor, end: lengthMm });
  return runs;
}

const JOIN_EPS_MM = 1.5;
const MITER_LIMIT = 8;
const RUN_END_EPS_MM = 0.5;
const JOIN_GRID_CELL_MM = 5000;

export type WallJoinKind = "corner" | "tee";

export interface WallJoin {
  kind: WallJoinKind;
  a: Point2;
  b: Point2;
  thicknessMm: number;
}

interface WallJoinPair {
  atA?: WallJoin;
  atB?: WallJoin;
}

type WallLike = { id: string; a: Point2; b: Point2; thicknessMm: number };

/** Pair each wall end with the neighbour it should miter or butt against. */
export function findWallJoins(walls: readonly WallLike[]): Map<string, WallJoinPair> {
  const grid = indexWallSegments(walls);
  const out = new Map<string, WallJoinPair>();
  for (let index = 0; index < walls.length; index += 1) {
    const wall = walls[index]!;
    out.set(wall.id, {
      atA: joinAtPoint(wall, wall.a, candidateWalls(wall.a, grid, walls)),
      atB: joinAtPoint(wall, wall.b, candidateWalls(wall.b, grid, walls)),
    });
  }
  return out;
}

type WallGrid = Map<string, number[]>;

function gridKey(x: number, y: number): string {
  return `${x}:${y}`;
}

/** Index segment cells once so each endpoint only inspects nearby walls. */
function indexWallSegments(walls: readonly WallLike[]): WallGrid {
  const grid: WallGrid = new Map();
  const cell = JOIN_GRID_CELL_MM;
  for (let index = 0; index < walls.length; index += 1) {
    const wall = walls[index]!;
    let x = Math.floor(wall.a.x / cell);
    let y = Math.floor(wall.a.y / cell);
    const endX = Math.floor(wall.b.x / cell);
    const endY = Math.floor(wall.b.y / cell);
    const dx = wall.b.x - wall.a.x;
    const dy = wall.b.y - wall.a.y;
    const stepX = Math.sign(dx);
    const stepY = Math.sign(dy);
    const deltaX = stepX === 0 ? Infinity : cell / Math.abs(dx);
    const deltaY = stepY === 0 ? Infinity : cell / Math.abs(dy);
    const edgeX = stepX > 0 ? (x + 1) * cell : x * cell;
    const edgeY = stepY > 0 ? (y + 1) * cell : y * cell;
    let maxX = stepX === 0 ? Infinity : (edgeX - wall.a.x) / dx;
    let maxY = stepY === 0 ? Infinity : (edgeY - wall.a.y) / dy;

    const maxSteps = Math.abs(endX - x) + Math.abs(endY - y) + 2;
    for (let step = 0; step < maxSteps; step += 1) {
      const key = gridKey(x, y);
      const entries = grid.get(key);
      if (entries) entries.push(index);
      else grid.set(key, [index]);
      if (x === endX && y === endY) break;
      if (maxX < maxY) {
        x += stepX;
        maxX += deltaX;
      } else if (maxY < maxX) {
        y += stepY;
        maxY += deltaY;
      } else {
        // The segment touches a cell corner. Store both side cells as well as
        // the diagonal cell so a near-endpoint tee cannot fall through a gap.
        const nextX = x + stepX;
        const nextY = y + stepY;
        for (const [sideX, sideY] of [[nextX, y], [x, nextY]] as const) {
          const sideKey = gridKey(sideX, sideY);
          const sideEntries = grid.get(sideKey);
          if (sideEntries) sideEntries.push(index);
          else grid.set(sideKey, [index]);
        }
        x = nextX;
        y = nextY;
        maxX += deltaX;
        maxY += deltaY;
      }
    }
  }
  return grid;
}

function candidateWalls(point: Point2, grid: WallGrid, walls: readonly WallLike[]): WallLike[] {
  const cellX = Math.floor(point.x / JOIN_GRID_CELL_MM);
  const cellY = Math.floor(point.y / JOIN_GRID_CELL_MM);
  const indices = new Set<number>();
  // Join tolerance is tiny compared with a cell, but checking adjacent cells
  // also covers exact cell boundaries and segments that touch a grid corner.
  for (let x = cellX - 1; x <= cellX + 1; x += 1) {
    for (let y = cellY - 1; y <= cellY + 1; y += 1) {
      for (const index of grid.get(gridKey(x, y)) ?? []) indices.add(index);
    }
  }
  return [...indices].sort((a, b) => a - b).map((index) => walls[index]!);
}

function joinAtPoint(wall: WallLike, p: Point2, walls: readonly WallLike[]): WallJoin | undefined {
  const incident = walls.filter(other => pointsEqual(p, other.a, JOIN_EPS_MM) || pointsEqual(p, other.b, JOIN_EPS_MM));
  if (incident.length > 2) for (let i = 0; i < incident.length; i++) for (let j = i + 1; j < incident.length; j++) {
    const first = incident[i]!, second = incident[j]!;
    const a = pointsEqual(p, first.a, JOIN_EPS_MM) ? first.b : first.a;
    const b = pointsEqual(p, second.a, JOIN_EPS_MM) ? second.b : second.a;
    const u = segmentDirection(p, a), v = segmentDirection(p, b);
    if (u.x * v.x + u.y * v.y > -.9999) continue;
    if (wall.id === first.id || wall.id === second.id) return undefined;
    return { kind: "tee", a, b, thicknessMm: Math.min(first.thicknessMm, second.thicknessMm) };
  }
  for (const other of walls) {
    if (other.id === wall.id) continue;
    if (pointsEqual(p, other.a, JOIN_EPS_MM) || pointsEqual(p, other.b, JOIN_EPS_MM)) {
      return { kind: "corner", a: other.a, b: other.b, thicknessMm: other.thicknessMm };
    }
  }
  const thisDir = segmentDirection(wall.a, wall.b);
  for (const other of walls) {
    if (other.id === wall.id) continue;
    const proj = projectPointOnSegment(p, other.a, other.b);
    if (!proj.onSegment || proj.distanceMm > JOIN_EPS_MM) continue;
    const otherLen = segmentLength(other.a, other.b);
    if (proj.offsetMm < JOIN_EPS_MM * 2 || proj.offsetMm > otherLen - JOIN_EPS_MM * 2) continue;
    const otherDir = segmentDirection(other.a, other.b);
    if (Math.abs(thisDir.x * otherDir.y - thisDir.y * otherDir.x) < 0.05) continue;
    return { kind: "tee", a: other.a, b: other.b, thicknessMm: other.thicknessMm };
  }
  return undefined;
}

/**
 * Wall footprint for one solid run. Corner ends miter (or T-butt) so two walls
 * meet as a single angle; opening ends are a square jamb perpendicular to the wall.
 */
export function wallRunPolygon(
  a: Point2,
  b: Point2,
  thicknessMm: number,
  runStartMm: number,
  runEndMm: number,
  joinA?: WallJoin,
  joinB?: WallJoin,
): Point2[] {
  const len = segmentLength(a, b);
  const start = pointAlongSegment(a, b, runStartMm);
  const end = pointAlongSegment(a, b, runEndMm);
  const startJoin = runStartMm <= RUN_END_EPS_MM ? joinA : undefined;
  const endJoin = runEndMm >= len - RUN_END_EPS_MM ? joinB : undefined;
  const startCap = wallCap(a, b, thicknessMm, start, end, startJoin);
  const endCap = wallCap(a, b, thicknessMm, end, start, endJoin);
  return [startCap.left, endCap.left, endCap.right, startCap.right];
}

function squareCap(p: Point2, n: Point2, t2: number): { left: Point2; right: Point2 } {
  return {
    left: { x: p.x + n.x * t2, y: p.y + n.y * t2 },
    right: { x: p.x - n.x * t2, y: p.y - n.y * t2 },
  };
}

function wallCap(
  wallA: Point2,
  wallB: Point2,
  thicknessMm: number,
  capAt: Point2,
  otherEnd: Point2,
  join?: WallJoin,
): { left: Point2; right: Point2 } {
  const n = segmentNormal(wallA, wallB);
  const d = segmentDirection(wallA, wallB);
  const t2 = thicknessMm / 2;
  const fallback = squareCap(capAt, n, t2);
  if (!join) return fallback;

  if (join.kind === "tee") {
    const throughN = segmentNormal(join.a, join.b);
    const throughD = segmentDirection(join.a, join.b);
    const towardBody = { x: otherEnd.x - capAt.x, y: otherEnd.y - capAt.y };
    const faceSign = towardBody.x * throughN.x + towardBody.y * throughN.y >= 0 ? 1 : -1;
    const ot2 = join.thicknessMm / 2;
    const face = {
      x: capAt.x + throughN.x * ot2 * faceSign,
      y: capAt.y + throughN.y * ot2 * faceSign,
    };
    const left = intersectLines(fallback.left, d, face, throughD);
    const right = intersectLines(fallback.right, d, face, throughD);
    if (!left || !right) return fallback;
    return { left, right };
  }

  const prev = otherEnd;
  const next = pointsEqual(capAt, join.a, JOIN_EPS_MM) ? join.b : join.a;
  const dIn = segmentDirection(prev, capAt);
  const dOut = segmentDirection(capAt, next);
  const turn = dIn.x * dOut.y - dIn.y * dOut.x;
  const along = dIn.x * dOut.x + dIn.y * dOut.y;
  if (Math.abs(turn) < 0.05 && along > 0) return fallback;

  const inner = offsetCorner(prev, capAt, next, t2, join.thicknessMm / 2);
  const outer = offsetCorner(prev, capAt, next, -t2, -join.thicknessMm / 2);
  if (!inner || !outer) return fallback;
  if (distanceFrom(capAt, inner) > t2 * MITER_LIMIT || distanceFrom(capAt, outer) > t2 * MITER_LIMIT) {
    return fallback;
  }
  const innerDot = (inner.x - capAt.x) * n.x + (inner.y - capAt.y) * n.y;
  if (innerDot >= 0) return { left: inner, right: outer };
  return { left: outer, right: inner };
}

function offsetCorner(
  prev: Point2,
  vertex: Point2,
  next: Point2,
  thisOffset: number,
  otherOffset: number,
): Point2 | null {
  const dIn = segmentDirection(prev, vertex);
  const dOut = segmentDirection(vertex, next);
  const nIn = { x: -dIn.y, y: dIn.x };
  const nOut = { x: -dOut.y, y: dOut.x };
  const inOrig = { x: vertex.x + nIn.x * thisOffset, y: vertex.y + nIn.y * thisOffset };
  const outOrig = { x: vertex.x + nOut.x * otherOffset, y: vertex.y + nOut.y * otherOffset };
  return intersectLines(inOrig, dIn, outOrig, dOut);
}

function distanceFrom(a: Point2, b: Point2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}
