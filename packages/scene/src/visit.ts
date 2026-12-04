/** The visit's physical facts, read once from a resolved building. Lengths here are mm; drawing buffers remain metres. No old house, UI, or geometry reconstruction. */
import type { DressingExclusions } from "@hearth/look/props/dressing-selection";
import type { ResolvedBuilding, ResolvedOpening, WallSolid, WallPiece, Pt } from "@hearth/compiler";
import { readThings, type VisitThing } from "./visit-things";

export interface VisitSource {
  building: ResolvedBuilding;
  oldIdOf(source: string): string | null;
  oldIdsOf?(source: string): readonly string[];
  levelOfStorey: ReadonlyMap<string, string>;
}
export interface VisitLevel { id: string; storey: string; name: string; order: number; elevationMm: number; heightMm: number; ceilingMm: number }
export interface VisitRoom { id: string; levelId: string; name: string; roomType: string; polygon: Pt[]; holes: Pt[][]; areaMm2: number; ceilingMm: number; dressing?: DressingExclusions }
export interface VisitOpening { id: string; wallId: string; levelId: string; kind: "door" | "window"; doorType: string; swing: string; a: Pt; b: Pt; offsetMm: number; widthMm: number; heightMm: number; sillHeightMm: number; opening: ResolvedOpening }
export interface VisitWall { id: string; productId: string; levelId: string; a: Pt; b: Pt; thicknessMm: number; heightMm: number; elevationMm: number; wallRole: "external" | "internal"; isLoadBearing: boolean; polygon: Pt[]; solid: WallSolid; openings: VisitOpening[] }
export interface VisitBody { id: string; levelId: string; kind: string; position: Pt; polygon: Pt[]; widthMm: number; depthMm: number; heightMm: number; elevationMm: number; rotation: number; minY: number; maxY: number }
export interface VisitBuilding {
  source: VisitSource;
  levels: VisitLevel[];
  rooms: VisitRoom[];
  walls: VisitWall[];
  openings: VisitOpening[];
  furniture: VisitBody[];
  fixtures: VisitBody[];
  idOf(source: string): string;
  /** What a thing is (its kind, its catalogue id, its name, its storey), by the id the app selects it by; undefined for an id the building has no thing for. Found on first use. */
  thingOf(id: string): VisitThing | undefined;
  bounds(levelId?: string): { minX: number; minY: number; maxX: number; maxY: number } | null;
}
const cache = new WeakMap<VisitSource, VisitBuilding>();
export const visitPoint = (p: Pt): Pt => ({ x: p.x / 10, y: p.y / 10 });
export const visitRing = (ring: readonly Pt[]): Pt[] => ring.map(visitPoint);

export function readVisit(source: VisitSource): VisitBuilding {
  const hit = cache.get(source);
  if (hit) return hit;
  const b = source.building;
  const idOf = (entity: string): string => source.oldIdOf(entity) ?? entity;
  const levelOf = (storey: string): string => source.levelOfStorey.get(storey) ?? storey;
  const levels = [...b.storeys].sort((a, c) => a.floor - c.floor || a.id.localeCompare(c.id)).map((s, order) => ({
    id: levelOf(s.id), storey: s.id, name: s.name, order, elevationMm: s.floor / 10, heightMm: (s.top - s.floor) / 10,
    // The next slab's underside is the ceiling wherever it is below the top plate.
    ceilingMm: Math.min(s.top, ...b.floors.filter(f => f.z1 > s.floor && f.z0 >= s.floor).map(f => f.z0)) / 10,
  }));
  const labels = new Map(b.labels.map(l => [l.space, l]));
  const rooms = b.rooms.filter(r => r.part === "own" && r.ring.length >= 3).map(r => {
    const label = labels.get(r.space), level = levels.find(l => l.storey === r.storey)!;
    return { id: idOf(`spaces/${r.space}`), levelId: levelOf(r.storey), name: label?.name ?? "", roomType: label?.use ?? "room", polygon: visitRing(r.ring), holes: r.holes.map(visitRing), areaMm2: r.area2 / 200, ceilingMm: level?.ceilingMm ?? 0, ...(label?.dressing ? { dressing: label.dressing } : {}) };
  });
  const outside = new Set(b.outside), bearing = new Set(b.bearing);
  const walls: VisitWall[] = b.walls.map(solid => {
    const [a, c] = solid.axis.map(visitPoint) as [Pt, Pt];
    const id = idOf(`walls/${solid.wall}`), levelId = levelOf(solid.storey);
    const floor = levels.find(l => l.id === levelId)?.elevationMm ?? solid.z0 / 10;
    const length = Math.hypot(c.x - a.x, c.y - a.y) || 1;
    const along = (p: Pt) => ((p.x - a.x) * (c.x - a.x) + (p.y - a.y) * (c.y - a.y)) / length;
    const openings = solid.openings.filter(o => o.gap).map(o => {
      const oa = visitPoint(o.a), ob = visitPoint(o.b);
      return { id: idOf(`openings/${o.id}`), wallId: id, levelId, kind: o.kind, doorType: o.style, swing: o.swing, a: oa, b: ob, offsetMm: Math.min(along(oa), along(ob)), widthMm: Math.hypot(ob.x - oa.x, ob.y - oa.y), heightMm: (o.head - o.sill) / 10, sillHeightMm: o.sill / 10 - floor, opening: o };
    });
    return { id, productId: solid.id, levelId, a, b: c, thicknessMm: solid.thickness / 10, heightMm: (solid.z1 - solid.z0) / 10, elevationMm: solid.z0 / 10, wallRole: outside.has(solid.wall) ? "external" as const : "internal" as const, isLoadBearing: bearing.has(solid.wall), polygon: visitRing(solid.footprint), solid, openings };
  });
  const furniture = b.furniture.map(f => ({ id: idOf(`furniture/${f.furniture}`), levelId: levelOf(f.storey), kind: f.kind, position: visitPoint(f.at), polygon: visitRing(f.ring), widthMm: f.width / 10, depthMm: f.depth / 10, heightMm: f.height / 10, elevationMm: f.elevation / 10, rotation: f.rotation, minY: f.z0 / 10000, maxY: f.z1 / 10000 }));
  const fixtures = b.fixtures.map(f => {
    const levelId = levelOf(f.storey);
    const floor = levels.find(l => l.id === levelId)?.elevationMm ?? 0;
    const heightMm = Math.max(150, ...f.ports.map(p => p.elevation / 10));
    return { id: idOf(`fixtures/${f.fixture}`), levelId, kind: f.kind, position: visitPoint(f.at),
      polygon: visitRing(f.ring), widthMm: f.width / 10, depthMm: f.depth / 10, heightMm,
      elevationMm: 0, rotation: f.rotation, minY: floor / 1000, maxY: (floor + heightMm) / 1000 };
  });
  let things: ReadonlyMap<string, VisitThing> | null = null;
  const visit: VisitBuilding = { source, levels, rooms, walls, openings: walls.flatMap(w => w.openings), furniture, fixtures, idOf,
    thingOf(id) { return (things ??= readThings(source, levelOf)).get(id); },
    bounds(levelId) { return visitBounds([...walls.filter(w => !levelId || w.levelId === levelId).flatMap(w => w.polygon), ...rooms.filter(r => !levelId || r.levelId === levelId).flatMap(r => r.polygon)]); },
  };
  cache.set(source, visit);
  return visit;
}

export function visitBounds(points: readonly Pt[]) {
  if (!points.length) return null;
  return { minX: Math.min(...points.map(p => p.x)), minY: Math.min(...points.map(p => p.y)), maxX: Math.max(...points.map(p => p.x)), maxY: Math.max(...points.map(p => p.y)) };
}
export function visitContains(p: Pt, outer: readonly Pt[], holes: readonly (readonly Pt[])[] = []): boolean {
  const inside = (ring: readonly Pt[]) => { let hit = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i]!, b = ring[j]!; if (a.y > p.y !== b.y > p.y && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) hit = !hit; } return hit; };
  return inside(outer) && !holes.some(inside);
}
/** Wall pieces that obstruct the body, from the compiler's existing cuts. A window sill stays solid; a doorway remains open. */
export function visitWallPieces(wall: VisitWall, hiddenOpenings: ReadonlySet<string>): WallPiece[] {
  const hidden = wall.openings.filter(o => hiddenOpenings.has(o.id));
  return [...wall.solid.pieces.filter(p => p.kind !== "head"), ...hidden.flatMap(o => o.opening.gap ? [{ kind: "body" as const, opening: o.opening.id, ring: o.opening.gap, z0: o.opening.sill, z1: o.opening.head }] : [])];
}
