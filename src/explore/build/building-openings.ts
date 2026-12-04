/**
 * Where the doors and windows of a storey are, as the compiler's building has them: the place of each opening along its wall, its width, its sill and its head, found for the old door or window
 * the building's opening stands for. The frames, leaves and glass are drawn at these (the walls the building cut have their holes there), so a frame always stands in a hole; an opening the building
 * has no cut for is not drawn. Data only: nothing here loads the compiler.
 */
import { projectPointOnSegment } from "@/core/geometry/segments";
import type { OpeningCut } from "@/three/geometry";
import { isDoor } from "@/core/model/guards";
import type { ExploreShellContext } from "../contracts";
import { levelDoors, levelWindows } from "./query";

export interface Placement {
  offsetMm: number;
  widthMm: number;
  heightMm: number;
  /** Height of the sill above the storey's floor (a door's is nothing). */
  sillHeightMm: number;
}

/** The placement of each door and window of the storey the building has, by old element id. */
export function openingPlacements(ctx: ExploreShellContext): Map<string, Placement> {
  const out = new Map<string, Placement>();
  const { compiled, level, model } = ctx;
  const storey = compiled.storeyOfLevel.get(level.id);
  if (!storey) return out;
  const old = new Map([...levelDoors(model, level.id), ...levelWindows(model, level.id)].map((o) => [o.id, o]));
  const walls = new Map(Object.values(model.elements).filter((e) => e.kind === "wall").map((w) => [w.id, w as { id: string; a: { x: number; y: number }; b: { x: number; y: number } }]));
  for (const solid of compiled.building.walls) {
    if (solid.storey !== storey) continue;
    for (const opening of solid.openings) {
      const id = compiled.oldIdOf(`openings/${opening.id}`);
      const element = id ? old.get(id) : undefined;
      const wall = element ? walls.get(element.wallId) : undefined;
      if (!id || !element || !wall) continue;
      const a = { x: opening.a.x / 10, y: opening.a.y / 10 }, b = { x: opening.b.x / 10, y: opening.b.y / 10 };
      const oa = projectPointOnSegment(a, wall.a, wall.b).offsetMm, ob = projectPointOnSegment(b, wall.a, wall.b).offsetMm;
      const sill = opening.sill / 10 - level.elevationMm;
      out.set(id, { offsetMm: Math.min(oa, ob), widthMm: Math.abs(ob - oa), heightMm: (opening.head - opening.sill) / 10, sillHeightMm: element.kind === "window" ? Math.max(0, sill) : 0 });
    }
  }
  return out;
}

/** The cuts in an old wall for the trim to stop at, from the same placements. */
export function cutsOf(ctx: ExploreShellContext, placements: ReadonlyMap<string, Placement>, wallId: string): OpeningCut[] {
  const cuts: OpeningCut[] = [];
  for (const element of [...levelDoors(ctx.model, ctx.level.id), ...levelWindows(ctx.model, ctx.level.id)]) {
    if (element.wallId !== wallId) continue;
    const p = placements.get(element.id);
    if (!p) continue;
    cuts.push({ kind: isDoor(element) ? (element.doorType === "opening" ? "opening" : "door") : "window", offsetMm: p.offsetMm, widthMm: p.widthMm, heightMm: p.heightMm, sillHeightMm: p.sillHeightMm });
  }
  return cuts;
}


