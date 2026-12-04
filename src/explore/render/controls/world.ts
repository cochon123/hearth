import type { Point2 } from "@/core/geometry/points";
import { pointAlongSegment } from "@/core/geometry/segments";
import { type HouseModel } from "@/core/model/types";
import { walkableStairs } from "../../build/building-stairs";
import type { CompiledHouse } from "@/editor/compile-view";
import { siteGrade, visitLot, visitEntrance, basementWindowWells } from "@hearth/scene";
import { subtractConvex } from "../../build/clipping";
import type { FixtureType } from "@/systems/plumbing/types";
import type { FurnishingType } from "@/systems/furnishings/catalog";
import { LOOK } from "../look";
import type { Blocker, ColliderWorld, WallCollider } from "./collision";
import type { WalkFloor, WalkLevel, WalkRoom } from "./height";
import { readVisit, visitRing, type VisitBuilding } from "@hearth/scene";
import { wallRunsMinusOpenings } from "@/core/geometry/walls";

/**
 * Footprints the body cannot cross. Rugs, lamps and small chairs stay walkable.
 * Anything in this set is big enough to bump into.
 */
const BLOCKING_FURNITURE = new Set<FurnishingType>([
  "sofa-2",
  "sofa-3",
  "sofa-sectional",
  "armchair",
  "coffee-table",
  "console-table",
  "tv-stand",
  "bookshelf",
  "fireplace",
  "dining-table-4",
  "dining-table-6",
  "sideboard",
  "bed-twin",
  "bed-queen",
  "bed-king",
  "dresser",
  "wardrobe",
  "crib",
  "desk",
  "filing-cabinet",
  "bookcase-tall",
  "base-cabinet",
  "wall-cabinet",
  "tall-cabinet",
  "kitchen-island",
  "refrigerator",
  "range",
  "outdoor-table",
  "bench",
  "entry-console",
]);

const BLOCKING_FIXTURES = new Set<FixtureType>([
  "toilet",
  "lavatory",
  "kitchen-sink",
  "shower",
  "bathtub",
  "dishwasher",
  "washing-machine",
  "water-heater",
  "utility-sink",
]);

export interface WalkWorld {
  colliders: ColliderWorld;
  furniture: FurnitureVolume[];
  levels: WalkLevel[];
  rooms: WalkRoom[];
  floors: WalkFloor[];
  stairs: ReturnType<typeof walkableStairs>;
  groundLevelId: string | null;
  groundY: number;
  visit: VisitBuilding;
  entrance?: ReturnType<typeof visitEntrance>;
  groundTriangles?: Float32Array;
}

export interface FurnitureVolume extends Blocker {
  furnitureId: string;
  minY: number;
  maxY: number;
}

const MM = 0.001;

export function buildWalkWorld(
  _model: HouseModel,
  hidden: ReadonlySet<string> = new Set(),
  bodyRadius = LOOK.walk.radius,
  /** The compiler's building of `model`: the stairs that can be climbed, and the holes they make, are its. Without it the house has no stairs. */
  compiled?: CompiledHouse | null,
): WalkWorld {
  if (!compiled) throw new Error("The house could not be prepared. Please try again.");
  const visit = readVisit(compiled);
  const levels = visit.levels;
  const rooms: WalkRoom[] = visit.rooms.filter(room => !hidden.has(room.id)).map(room => ({ id: room.id, levelId: room.levelId, polygon: room.polygon, holes: room.holes }));

  const walls: WallCollider[] = [];
  const blockers: Blocker[] = [];
  const furniture: FurnitureVolume[] = [];
  const floors: WalkFloor[] = compiled.building.floors.map(plate => ({
    outer: visitRing(plate.outer), holes: plate.holes.map(visitRing), levelId: compiled.levelOfStorey.get(plate.storey) ?? plate.storey,
  }));
  const grade = siteGrade(visit);
  for (const well of basementWindowWells(visit, hidden)) {
    let holes = [well.hole];
    for (const door of visit.openings) {
      if (door.kind !== "door" || door.levelId !== grade.level?.id || door.doorType === "opening" || hidden.has(door.id)) continue;
      const wall = visit.walls.find(w => w.openings.includes(door) && w.wallRole === "external");
      if (!wall) continue;
      const centre = pointAlongSegment(wall.a, wall.b, door.offsetMm + door.widthMm / 2);
      const p = { x: centre.x + well.n.x * wall.thicknessMm / 2, y: centre.y + well.n.y * wall.thicknessMm / 2 };
      const dx = p.x - well.p.x, dy = p.y - well.p.y;
      const width = Math.max(1400, door.widthMm + 500);
      if (Math.abs(dx * well.n.x + dy * well.n.y) >= 300 || Math.abs(dx * well.n.y - dy * well.n.x) >= (width + well.widthMm) / 2) continue;
      const point = (across: number, depth: number) => ({ x: p.x + well.n.y * across + well.n.x * depth, y: p.y - well.n.x * across + well.n.y * depth });
      const bridge = [point(-width / 2, -40), point(width / 2, -40), point(width / 2, 1200), point(-width / 2, 1200)];
      holes = holes.flatMap(hole => subtractConvex(hole, bridge));
    }
    for (const hole of holes) blockers.push({ corners: hole.map(p => ({ x: p.x * MM, z: p.y * MM })), levelId: grade.level?.id ?? "" });
  }
  // Walls stand as capsules along their centrelines, cut at the doors the compiler cut in them (a window's sill stays solid).
  for (const wall of visit.walls) {
    if (hidden.has(wall.id)) continue;
    const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    if (length < 1) continue;
    const gaps = wall.openings.filter((o) => o.kind === "door" && !hidden.has(o.id)).map((o) => ({ offsetMm: o.offsetMm, widthMm: o.widthMm }));
    const radius = (wall.thicknessMm * MM) / 2 + bodyRadius;
    if (wall.wallRole === "external") {
      // The finished threshold spans the opening, including the seam between the slab and the approach.
      const depth = wall.thicknessMm / 2 + 2;
      const nx = (wall.a.y - wall.b.y) / length * depth;
      const ny = (wall.b.x - wall.a.x) / length * depth;
      for (const gap of gaps) {
        const a = pointAlongSegment(wall.a, wall.b, gap.offsetMm);
        const b = pointAlongSegment(wall.a, wall.b, gap.offsetMm + gap.widthMm);
        floors.push({ levelId: wall.levelId, outer: [
          { x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny },
          { x: b.x - nx, y: b.y - ny }, { x: a.x - nx, y: a.y - ny },
        ], holes: [] });
      }
    }
    for (const run of wallRunsMinusOpenings(length, gaps)) {
      if (run.end - run.start < 8) continue;
      const a = pointAlongSegment(wall.a, wall.b, run.start), b = pointAlongSegment(wall.a, wall.b, run.end);
      walls.push({ ax: a.x * MM, az: a.y * MM, bx: b.x * MM, bz: b.y * MM, radius, levelId: wall.levelId });
    }
  }
  for (const el of visit.furniture) {
    if (hidden.has(el.id)) continue;
    const corners = el.polygon.map(p => ({ x: p.x * MM, z: p.y * MM }));
    const volume = { furnitureId: el.id, levelId: el.levelId, corners, minY: el.minY + .02, maxY: el.maxY + .02 };
    furniture.push(volume);
    if (BLOCKING_FURNITURE.has(el.kind as FurnishingType) && el.elevationMm <= 1100) blockers.push(volume);
  }
  for (const el of visit.fixtures) if (!hidden.has(el.id) && BLOCKING_FIXTURES.has(el.kind as FixtureType)) {
    blockers.push({ corners: el.polygon.map(p => ({ x: p.x * MM, z: p.y * MM })), levelId: el.levelId });
  }

  const lot = visitLot(visit)?.boundary.map(point => ({ x: point.x * MM, z: point.y * MM })) ?? null;

  return {
    visit,
    entrance: visitEntrance(visit, hidden),
    furniture,
    colliders: {
      walls,
      blockers,
      lot,
      lotMargin: LOOK.walk.lotMargin,
      groundLevelId: grade.level?.id ?? null,
    },
    levels,
    rooms,
    floors,
    stairs: (compiled ? walkableStairs(compiled) : []).filter((flight) => !hidden.has(flight.roomId)),
    groundLevelId: grade.level?.id ?? null,
    groundY: grade.y,
  };
}

/** Rectangle around a centre. Rotation is degrees, 0 facing plan +x. */
export function footprint(center: Point2, widthMm: number, depthMm: number, rotationDeg: number): { x: number; z: number }[] {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hx = (depthMm * MM) / 2;
  const hz = (widthMm * MM) / 2;
  const local: [number, number][] = [
    [hx, hz],
    [hx, -hz],
    [-hx, -hz],
    [-hx, hz],
  ];
  return local.map(([lx, ly]) => ({
    x: center.x * MM + lx * cos - ly * sin,
    z: center.y * MM + lx * sin + ly * cos,
  }));
}
