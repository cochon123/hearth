import type { VisitBuilding } from "@hearth/scene";
import type { HouseSite } from "@/core/site/site";
import { entranceFactsOfVisit, entryLevelOf } from "../build/entrance";
import { buildMinimapPlan, type MinimapPlan, type MinimapWall } from "./minimap-geometry";
import { WALL_SPAN, type InkSheet } from "./plan-ink";

/**
 * The opening screen's plan, drawn stroke by stroke as the house is made
 * ready: which storey, and the order the walls are inked in. How much of each
 * line shows at a given progress lives in plan-ink.
 */

export { openingsReveal, penTip, roomsReveal, wallReveal, WALLS_DONE } from "./plan-ink";

export interface DrawnWall extends MinimapWall {
  /** Where in the wall phase (0–1) this wall starts being inked. */
  start: number;
}

export interface OpeningDrawing {
  plan: MinimapPlan;
  /** Sweeping from the top-left corner to the bottom-right, like a hand working across a sheet. */
  walls: DrawnWall[];
}

/** The storey to draw: the one the person is looking at, else the ground floor. */
export function drawingLevelId(visit: VisitBuilding, site: HouseSite | undefined, activeLevelId: string | null): string | null {
  return visit.levels.find((level) => level.id === activeLevelId)?.id ?? entryLevelOf(entranceFactsOfVisit(visit, site))?.id ?? null;
}

export function buildOpeningDrawing(visit: VisitBuilding, levelId: string): OpeningDrawing {
  const plan = buildMinimapPlan(visit, levelId);
  const sweep = (wall: MinimapWall) => wall.a.x + wall.b.x + wall.a.y + wall.b.y;
  const ordered = [...plan.walls].sort((p, q) => sweep(p) - sweep(q));
  const count = ordered.length;
  const walls = ordered.map((wall, index) => ({ ...wall, start: count > 1 ? (index / (count - 1)) * (1 - WALL_SPAN) : 0 }));
  return { plan, walls };
}

/** The drawing as plain data, ready to hand to the worker that inks it. */
export function inkSheet({ plan, walls }: OpeningDrawing): InkSheet {
  return {
    viewBox: plan.viewBox!,
    walls: walls.map(({ a, b, widthMm, start }) => ({ a, b, widthMm, start })),
    openings: plan.openings.map(({ a, b, widthMm, kind }) => ({ a, b, widthMm, kind })),
    rooms: plan.rooms.map((room) => room.polygon),
  };
}
