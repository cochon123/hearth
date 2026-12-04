/**
 * The stairs of the walkthrough as the compiler's building has them: each stair (its flights, landings and the hole it makes in the floor above) with the old stair room it stands in and the two
 * storeys it joins. Drawing, walking up, the cut in the floors and the sunlight through the stairwell all read the same list, so a stair is where it is drawn, walked on and cut for. A stair room
 * the building made no stair for (the compiler could not place one: `stair.unplaced`) has no stair. Data only: nothing here loads the compiler.
 */
import type { StairProduct } from "@hearth/compiler";
import { stairSurfaces } from "@hearth/scene";
import type { Point2 } from "@/core/geometry/points";
import type { HouseModel, Level } from "@/core/model/types";
import type { CompiledHouse } from "@/editor/compile-view";
import type { ExploreStairFlight } from "../contracts";

export interface BuildingStair {
  product: StairProduct;
  /** The old stair room on the storey it climbs from: what the finish of the treads is taken from, and the id a picked or hidden stair answers to. */
  roomId: string | null;
  from: Level;
  to: Level;
}

const made = new WeakMap<CompiledHouse, BuildingStair[]>();

export function stairsOf(compiled: CompiledHouse): BuildingStair[] {
  let hit = made.get(compiled);
  if (hit) return hit;
  const model: HouseModel = compiled.house;
  hit = [];
  for (const product of compiled.building.stairs) {
    const lower = compiled.levelOfStorey.get(product.lowerStorey), upper = compiled.levelOfStorey.get(product.upperStorey);
    const from = model.levels.find((l) => l.id === lower), to = model.levels.find((l) => l.id === upper);
    if (!from || !to) continue;
    const roomId = product.source.map((s) => compiled.oldIdOf(s)).find((id) => id && (model.elements[id] as { levelId?: string } | undefined)?.levelId === from.id) ?? null;
    hit.push({ product, roomId, from, to });
  }
  made.set(compiled, hit);
  return hit;
}

export const mm = (p: { x: number; y: number }): Point2 => ({ x: p.x / 10, y: p.y / 10 });

/** The hole a stair makes in the floor of the storey it climbs to, as a ring in millimetres (an L where the stair has a landing under that floor), or null where the flights leave room under that floor everywhere. */
export function wellOf(stair: BuildingStair): Point2[] | null {
  const ring = stair.product.well;
  return ring && ring.length >= 3 ? ring.map(mm) : null;
}

/** A stairwell and the height of the floor its stair climbs from (the floor the light reaches through it). */
export interface Well {
  ring: Point2[];
  fromElevationMm: number;
}

/** The holes in the floor of this storey: where stairs arrive on it. */
export function wellsArriving(stairs: readonly BuildingStair[], levelId: string): Point2[][] {
  return stairs.filter((s) => s.to.id === levelId).flatMap((s) => { const ring = wellOf(s); return ring ? [ring] : []; });
}

/** The holes in the ceiling of this storey: where its stairs climb through the floor above (the same holes, seen from below). */
export function wellsLeaving(stairs: readonly BuildingStair[], levelId: string): Point2[][] {
  return stairs.filter((s) => s.from.id === levelId).flatMap((s) => { const ring = wellOf(s); return ring ? [ring] : []; });
}

/**
 * What can be walked on: each flight a ramp along its treads (continuous, so a person climbs without stepping a mesh) from the height of the floor under its first riser to the top of its last, and
 * each landing level. Absolute millimetres above the document's zero, and null off the stretch.
 */
export function walkableStairs(compiled: CompiledHouse): ExploreStairFlight[] {
  const out: ExploreStairFlight[] = [];
  for (const stair of stairsOf(compiled)) {
    if (!stair.roomId) continue;
    const { product, from, to } = stair;
    const base = { roomId: stair.roomId, fromLevelId: from.id, toLevelId: to.id };
    for (const surface of stairSurfaces(product)) {
      out.push({ ...base, footprint: surface.ring.map(mm), heightAt: point => {
        const height = surface.heightAt({ x: point.x * 10, y: point.y * 10 });
        return height === null ? null : height / 10;
      } });
    }
  }
  return out;
}
