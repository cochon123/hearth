/**
 * The walkthrough's walls drawn from the compiler's solids: each wall of the building as the pieces the compiler cut (a body between openings, a sill under a window, a head over a door), mitred
 * and joined as the compiler worked it out, and the caps where three or more walls meet, which no wall owns. Third slice of D3's one compiler for the 3D view and the visit (docs/rebuild/step5-exterior-view.md).
 *
 * What the walkthrough keeps of its own is what a person paints and walks by: the finish of each face (by the old wall it came from and the room it looks into, in bands), the plinth under the outside
 * of the ground floor, and the faces under another wall left out. Those are the same code the old walls go through (`emitWallBox`, `emitSide` of `walls.ts`), given the compiler's outlines in place of the
 * four-sided runs it made itself, so a wall from the building is the same pieces to the rest of the walkthrough as one from the old house: the same element, layer, surface and material.
 *
 * A wall the building does not have is not drawn; there is no old builder fallback.
 */
import type { Ring, WallSolid } from "@hearth/compiler";
import type { Point2 } from "@/core/geometry/points";
import { segmentNormal, projectPointOnSegment } from "@/core/geometry/segments";
import type { WallElement } from "@/core/model/elements";
import { wallLeftNormal } from "@/systems/finishes/types";
import { findWallJoins } from "@/core/geometry/walls";
import type { ExploreShellContext } from "../contracts";
import { addHorizontal, type Pieces } from "./mesh";
import { classifyWall, houseCenter, levelRooms, levelWalls, lowestLevel, wallLengthMm } from "./query";
import { addUncoveredFace, emitSide, emitWallBox, ringArea, type WallBlocker } from "./walls";

const mm = (ring: Ring): Point2[] => ring.map((p) => ({ x: p.x / 10, y: p.y / 10 }));
const M = 1e-4;

interface Block extends WallBlocker {
  /** What the block belongs to (a wall solid, or a cap), so that its own faces are not hidden by it. */
  of: string;
}

/** The storey's walls, drawn from the building's solids: each old wall that is shown stands for the solids the compiler made of it (and the caps where walls meet). Walls the building has no solid for are not drawn. */
export function buildWalls(ctx: ExploreShellContext, pieces: Pieces): void {
  const { model, level, compiled } = ctx;
  const storey = compiled.storeyOfLevel.get(level.id);
  if (!storey) return;
  const walls = levelWalls(model, level.id);
  const rooms = levelRooms(model, level.id);
  const center = houseCenter(rooms, walls);
  const joins = findWallJoins(walls);
  const isGround = lowestLevel(model)?.id === level.id;
  const yBase = level.elevationMm * 0.001;
  const building = compiled.building;
  const shown = new Map(walls.map((w) => [w.id, w]));
  const oldOf = (solid: WallSolid): WallElement | undefined => shown.get(compiled.oldIdOf(`walls/${solid.wall}`) ?? "");
  const solids = building.walls.filter((s) => s.storey === storey && oldOf(s));
  const solidById = new Map(solids.map((s) => [s.wall, s]));

  const elevation = level.elevationMm;
  const bottomOf = (z: number): number => z * 0.1 - elevation;
  // what stands in the way of a face: every piece of every wall, and the caps where walls meet (a face under another is not drawn)
  const blocks: Block[] = [];
  for (const solid of solids) for (const piece of solid.pieces) blocks.push({ ring: mm(piece.ring), bottom: piece.z0 * M, top: piece.z1 * M, of: solid.id });
  const caps = building.joins.filter((c) => c.storey === storey && c.ring.length >= 3 && c.walls.some((w) => solidById.has(w)));
  for (const cap of caps) blocks.push({ ring: mm(cap.ring), bottom: cap.z0 * M, top: cap.z1 * M, of: cap.id });
  const around = (of: string): WallBlocker[] => blocks.filter((b) => b.of !== of);

  for (const solid of solids) {
    const wall = oldOf(solid)!;
    const length = wallLengthMm(wall);
    if (length < 20) continue;
    const sides = classifyWall(wall, rooms, center);
    const leftStack = ctx.finishes.surface(wall.id, "left");
    const rightStack = ctx.finishes.surface(wall.id, "right");
    const segments = { left: ctx.finishes.wallSegments?.(wall.id, "left"), right: ctx.finishes.wallSegments?.(wall.id, "right") };
    const ax = (wall.b.x - wall.a.x) / length, ay = (wall.b.y - wall.a.y) / length;
    // an edge across the wall is an end of the piece; one along it is a face
    const endEdge = (_i: number, a: Point2, b: Point2): boolean => {
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      return l < 1e-6 || Math.abs(((b.x - a.x) * ax + (b.y - a.y) * ay) / l) < 0.9;
    };
    for (const piece of solid.pieces) {
      const poly = mm(piece.ring);
      if (poly.length < 3) continue;
      emitWallBox(pieces, wall, poly, clampFloor(bottomOf(piece.z0)), bottomOf(piece.z1), yBase, sides, isGround, leftStack, rightStack, ctx, around(solid.id), segments, runOf(wall, poly), joins.get(wall.id), endEdge);
    }
  }

  /** The place where walls meet: its top and underside in the wall's core, and each edge that is the continuation of the face of one of the walls that meet there in that wall's finish. */
  for (const cap of caps) {
    const ring = mm(cap.ring);
    const owners = cap.walls.map((id) => solidById.get(id)).filter((s): s is WallSolid => !!s).map(oldOf).filter((w): w is WallElement => !!w);
    const first = owners[0];
    if (!first) continue;
    const bottomMm = clampFloor(bottomOf(cap.z0)), topMm = bottomOf(cap.z1);
    const y0 = bottomMm < 0.5 ? yBase - 0.004 : yBase + bottomMm * 0.001, y1 = yBase + topMm * 0.001;
    const core = pieces.surf({ elementId: first.id, levelId: level.id, layer: "wall", material: { look: "wall-core" }, castShadow: true, receiveShadow: true });
    addHorizontal(core, ring, [], y1, 1);
    if (bottomMm > 0.5) addHorizontal(core, ring, [], y0, -1);
    const blockers = around(cap.id);
    const positive = ringArea(ring) >= 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      const edgeN = segmentNormal(a, b);
      const outward = positive ? { x: -edgeN.x, y: -edgeN.y } : edgeN;
      const match = owners.map((wall) => continues(wall, a, b, outward)).find((m) => m);
      if (!match) {
        addUncoveredFace(core, a, b, y0, y1, outward, blockers);
        continue;
      }
      const { wall, side } = match;
      emitSide(pieces, wall, a, b, side, outward, bottomMm, topMm, yBase, classifyWall(wall, rooms, center), isGround, ctx.finishes.surface(wall.id, "left"), ctx.finishes.surface(wall.id, "right"), ctx, blockers,
        { left: ctx.finishes.wallSegments?.(wall.id, "left"), right: ctx.finishes.wallSegments?.(wall.id, "right") }, runOf(wall, [a, b]), undefined);
    }
  }
}

/** A height at the floor is the floor: the wall stands on it (the old house's walls start a hair below it, so that no crack shows). */
const clampFloor = (bottomMm: number): number => (Math.abs(bottomMm) < 0.5 ? 0 : bottomMm);

/** Where along its wall a block stands: from the first to the last place its corners project onto the wall's line, millimetres from its first corner. */
function runOf(wall: WallElement, poly: readonly Point2[]): { startMm: number; endMm: number } {
  const offsets = poly.map((p) => projectPointOnSegment(p, wall.a, wall.b).offsetMm);
  return { startMm: Math.max(0, Math.min(...offsets)), endMm: Math.min(wallLengthMm(wall), Math.max(...offsets)) };
}

/**
 * Whether the edge `a`-`b` of a cap, facing `outward`, is the continuation of a face of this wall (in line with it, at half its thickness from its middle, near its length), and which face.
 * The side it is on is the side of the old wall, so that the finish the person chose for that face goes on the cap's edge too.
 */
function continues(wall: WallElement, a: Point2, b: Point2, outward: Point2): { wall: WallElement; side: "left" | "right" } | null {
  const n = wallLeftNormal(wall.a, wall.b);
  const da = (a.x - wall.a.x) * n.x + (a.y - wall.a.y) * n.y;
  const db = (b.x - wall.a.x) * n.x + (b.y - wall.a.y) * n.y;
  const half = wall.thicknessMm / 2;
  if (Math.abs(da - db) > 4 || Math.abs(Math.abs(da) - half) > 6) return null;
  const side = da > 0 ? "left" : "right";
  // the edge faces away from the wall's middle, on the side it is on
  if ((outward.x * n.x + outward.y * n.y) * (side === "left" ? 1 : -1) < 0.5) return null;
  const length = wallLengthMm(wall);
  const oa = projectPointOnSegment(a, wall.a, wall.b).offsetMm, ob = projectPointOnSegment(b, wall.a, wall.b).offsetMm;
  if (Math.max(oa, ob) < -wall.thicknessMm || Math.min(oa, ob) > length + wall.thicknessMm) return null;
  return { wall, side };
}

