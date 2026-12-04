/**
 * What the trades read of the architecture: levels, walls, openings and rooms as plain facts. The same algorithms (receptacle spacing, wire connectivity) run on a house's elements (`planOf`, for
 * the editor's commands and the tools that hold the old shape) and on the compiled building (`@hearth/compiler`'s electrical product), so there is one definition of each.
 */
import type { Point2 } from "@/core/geometry/points";
import { isDoor, isRoom, isWall, isWindow } from "@/core/model/guards";
import { sortedLevels, type HouseModel } from "@/core/model/types";

export interface PlanLevel {
  id: string;
  name: string;
  elevationMm: number;
  heightMm: number;
  order: number;
}
export interface PlanWall {
  id: string;
  levelId: string;
  a: Point2;
  b: Point2;
  thicknessMm: number;
  heightMm: number;
  wallRole: "external" | "internal" | "partition";
  name?: string;
}
export interface PlanOpening {
  id: string;
  kind: "door" | "window";
  levelId: string;
  wallId: string;
  offsetMm: number;
  widthMm: number;
  heightMm: number;
  sillHeightMm: number;
  name?: string;
}
export interface PlanRoom {
  id: string;
  levelId: string;
  name?: string;
  roomType: string;
  polygon: Point2[];
  holes?: Point2[][];
  tags?: string[];
}

export interface PlanFacts {
  levels: readonly PlanLevel[];
  walls: readonly PlanWall[];
  openings: readonly PlanOpening[];
  rooms: readonly PlanRoom[];
  wallsOn(levelId: string): readonly PlanWall[];
  openingsOn(wallId: string): readonly PlanOpening[];
  roomsOn(levelId: string): readonly PlanRoom[];
  wall(id: string): PlanWall | undefined;
}

export function planFrom(parts: { levels: readonly PlanLevel[]; walls: readonly PlanWall[]; openings: readonly PlanOpening[]; rooms: readonly PlanRoom[] }): PlanFacts {
  const wallsByLevel = new Map<string, PlanWall[]>();
  const roomsByLevel = new Map<string, PlanRoom[]>();
  const openingsByWall = new Map<string, PlanOpening[]>();
  const wallById = new Map<string, PlanWall>();
  for (const w of parts.walls) {
    wallById.set(w.id, w);
    (wallsByLevel.get(w.levelId) ?? wallsByLevel.set(w.levelId, []).get(w.levelId)!).push(w);
  }
  for (const r of parts.rooms) (roomsByLevel.get(r.levelId) ?? roomsByLevel.set(r.levelId, []).get(r.levelId)!).push(r);
  for (const o of parts.openings) (openingsByWall.get(o.wallId) ?? openingsByWall.set(o.wallId, []).get(o.wallId)!).push(o);
  return {
    ...parts,
    wallsOn: (levelId) => wallsByLevel.get(levelId) ?? [],
    openingsOn: (wallId) => openingsByWall.get(wallId) ?? [],
    roomsOn: (levelId) => roomsByLevel.get(levelId) ?? [],
    wall: (id) => wallById.get(id),
  };
}

const plans = new WeakMap<HouseModel, PlanFacts>();

/** The plan of a house's elements, once for each version of the house. */
export function planOf(model: HouseModel): PlanFacts {
  let plan = plans.get(model);
  if (!plan) {
    const elements = Object.values(model.elements);
    plan = planFrom({
      levels: sortedLevels(model).map((l) => ({ id: l.id, name: l.name, elevationMm: l.elevationMm, heightMm: l.heightMm, order: l.order })),
      walls: elements.filter(isWall),
      openings: elements.filter((e) => isDoor(e) || isWindow(e)).map((e) => {
        const o = e as { id: string; kind: "door" | "window"; levelId: string; wallId: string; offsetMm: number; widthMm: number; heightMm: number; sillHeightMm?: number; name?: string };
        return { id: o.id, kind: o.kind, levelId: o.levelId, wallId: o.wallId, offsetMm: o.offsetMm, widthMm: o.widthMm, heightMm: o.heightMm, sillHeightMm: o.kind === "window" ? (o.sillHeightMm ?? 0) : 0, name: o.name };
      }),
      rooms: elements.filter(isRoom),
    });
    plans.set(model, plan);
  }
  return plan;
}

/** The storeys a vertical run passes between two storeys, both included, lowest first. */
export function levelsBetweenIn(plan: PlanFacts, a: string, b: string): string[] {
  const ordered = [...plan.levels].sort((x, y) => x.order - y.order).map((l) => l.id);
  const i = ordered.indexOf(a);
  const j = ordered.indexOf(b);
  if (i < 0 || j < 0) return [a, b].filter((id, k, all) => all.indexOf(id) === k);
  return ordered.slice(Math.min(i, j), Math.max(i, j) + 1);
}
