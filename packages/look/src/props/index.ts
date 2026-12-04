import type { PropFurniture as FurnishingElement, ExploreBuildContext, ExplorePropBuilder } from "./contracts";
import { roomIdAt } from "./place";
import { compose, fitFurnishingMatrix, fixtureMatrix, furnishingMatrix, type Solid } from "./place";
import { seatingSolids } from "./furniture/seating";
import { bedSolids } from "./furniture/beds";
import { chairSolids } from "./furniture/chairs";
import { tableSolids } from "./furniture/tables";
import { storageSolids } from "./furniture/storage";
import { miscSolids } from "./furniture/misc";
import { kitchenSolids } from "./kitchen";
import { fixtureSolids } from "./bath";
import { lampSolids } from "./lights";
import { buildElectrical } from "./devices";
import { buildHvac } from "./hvac";
import { wallMount, wallSurfaceFor } from "./mount";
import { buildDecor } from "./decor";
import { buildDressing } from "./dressing";
import { dressingVisitor } from "./dressing/visit";
import type { DressingPiece } from "./dressing-selection";
import { specFor } from "./fixture-spec";
/** Exhaustive dispatch keeps new catalogue additions from silently becoming boxes. */
export function furnishingSolids(el: FurnishingElement, ctx: ExploreBuildContext): Solid[] {
  switch (el.objectType) {
    case "sofa-2": case "sofa-3": case "sofa-sectional": case "armchair": case "ottoman": case "bench": case "bench-bed": return seatingSolids(el, ctx);
    case "bed-twin": case "bed-queen": case "bed-king": case "crib": return bedSolids(el, ctx);
    case "dining-chair": case "office-chair": case "outdoor-chair": case "bar-stool": case "kitchen-stool": return chairSolids(el, ctx);
    case "coffee-table": case "side-table": case "console-table": case "entry-console": case "dining-table-4": case "dining-table-6": case "desk": case "outdoor-table": return tableSolids(el, ctx);
    case "tv-stand": case "bookshelf": case "bookcase-tall": case "nightstand": case "dresser": case "wardrobe": case "filing-cabinet": case "sideboard": return storageSolids(el, ctx);
    case "base-cabinet": case "wall-cabinet": case "tall-cabinet": case "kitchen-island": case "refrigerator": case "range": case "microwave": return kitchenSolids(el, ctx);
    case "desk-lamp": case "floor-lamp": case "table-lamp": return lampSolids(el, ctx).solids;
    case "fireplace": case "rug": case "floor-plant": case "potted-plant": case "planter": case "floor-mirror": case "coat-rack": case "television": return miscSolids(el, ctx);
    default: { const exhaustive: never = el.objectType; throw new Error(`Missing prop: ${exhaustive}`); }
  }
}

/** Pure, offline detailed objects of one storey; callers own the returned geometries. */
export const buildProps: ExplorePropBuilder = (ctx) => {
  const pieces: ReturnType<ExplorePropBuilder>["pieces"] = [];
  const lights: ReturnType<ExplorePropBuilder>["lights"] = [];
  const roomAt = (x: number, y: number) => roomIdAt(ctx.facts, ctx.level.id, x, y);
  for (const el of ctx.facts.furniture) {
    if (el.levelId !== ctx.level.id) continue;
    let built: ReturnType<ExplorePropBuilder> | undefined;
    {
      const floorLift = roomAt(el.position.x, el.position.y) ? 20 : 0;
      const lamp = el.objectType.endsWith("-lamp") ? lampSolids(el, ctx) : undefined;
      const solids = lamp?.solids ?? furnishingSolids(el, ctx);
      const support = ctx.groundAtMm?.(el.position) ?? ctx.level.elevationMm + floorLift;
      const matrix = fitFurnishingMatrix(solids, furnishingMatrix(el.position, el.rotation, support + el.elevationMm), el.widthMm / 1000, el.depthMm / 1000, el.heightMm / 1000);
      built = compose(solids, lamp?.lights ?? [], matrix, el.id, el.levelId, "furniture");
    }
    if (built) { pieces.push(...built.pieces); lights.push(...built.lights); }
  }
  for (const el of ctx.facts.fixtures) {
    if (el.levelId !== ctx.level.id) continue;
    let built: ReturnType<ExplorePropBuilder> | undefined;
    {
      const floorLift = roomAt(el.position.x, el.position.y) ? 20 : 0;
      const solids = fixtureSolids(el, ctx);
      const support = ctx.groundAtMm?.(el.position) ?? ctx.level.elevationMm + floorLift;
      let matrix = fixtureMatrix(el.position, el.rotation, support + el.elevationMm);
      if (el.fixtureType === "hose-bib" && wallSurfaceFor(ctx.facts, el.levelId, el, el.elevationMm)) {
        for (const solid of solids) solid.at[2] += specFor(el.fixtureType).depthMm / 2000;
        matrix = wallMount(ctx, el, el.elevationMm, true);
      }
      built = compose(solids, [], matrix, el.id, el.levelId, "fixture");
    }
    if (built) { pieces.push(...built.pieces); lights.push(...built.lights); }
  }
  if (!ctx.lite) {
    for (const el of ctx.facts.devices.filter(e => e.levelId === ctx.level.id)) { const built = buildElectrical(el, ctx); pieces.push(...built.pieces); lights.push(...built.lights); }
    for (const el of ctx.facts.hvac.filter(e => e.levelId === ctx.level.id)) { const built = buildHvac(el, ctx); pieces.push(...built.pieces); lights.push(...built.lights); }
  }
  // Pictures and curtains: the dressing that makes a room read as lived in.
  const dressing = buildDressing(ctx, furnishingSolids);
  pieces.push(...dressing.pieces, ...buildDecor(ctx));
  lights.push(...dressing.lights);
  for (const light of lights) {
    light.roomId = roomAt(light.position[0] * 1000, light.position[2] * 1000);
  }
  return { pieces, lights };
};

/** Full decoration layout, including hidden pieces, without allocating any meshes. */
export function listDressing(facts: ExploreBuildContext["facts"], level: ExploreBuildContext["level"]) {
  const items: (DressingPiece & { hidden: boolean })[] = [];
  const ctx: ExploreBuildContext = { facts, level, quality: "beautiful", finishes: { surface: () => [] } };
  const visit = dressingVisitor(facts, item => items.push(item));
  buildDressing(ctx, furnishingSolids, visit);
  buildDecor(ctx, visit);
  return items;
}

export type { PropFacts, PropFurniture, PropFixture, PropRoom, PropWall, PropOpening, PropDevice, PropHvac, ExploreBuildContext as PropContext } from "./contracts";
