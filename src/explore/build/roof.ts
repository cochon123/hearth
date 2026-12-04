import type { ExploreShellContext } from "../contracts";
import type { Pieces } from "./mesh";
import { levelRoofs, levelRooms, levelWalls } from "./query";
import { cleanRing } from "./shapes";
import { pointInPolygon, polygonCentroid } from "@/core/geometry/polygons";
import { siteGrade } from "./entrance";
import { roofSurfs } from "./roof-parts";
import { buildRoofFromBuilding } from "./roof-from-building";

/**
 * Solid roof skins, underside, fascia, drainage and flat-roof cappings: each roof of the storey from the compiler's building (`roof-from-building.ts`). The old house says which roof it is (its id,
 * the finish the person chose on it) and where the walls it stands on are. A roof the building has no solid for (the importer left it out) is not drawn.
 */
export function buildRoofs(ctx: ExploreShellContext, pieces: Pieces): void {
  const walls = levelWalls(ctx.model, ctx.level.id);
  const elevation = ctx.level.elevationMm + Math.max(ctx.level.heightMm, ...walls.map(w => w.heightMm));
  for (const roof of levelRoofs(ctx.model, ctx.level.id)) {
    const polygon = cleanRing(roof.polygon);
    if (polygon.length < 3) continue;
    buildRoofFromBuilding(ctx, roof, polygon, elevation, roofSurfs(ctx, pieces, roof.id), !isCanopy(ctx, roof, polygon));
  }
}

/** A shed roof over no room, on a house with a basement: it covers a stair down, and has no attic to close. */
function isCanopy(ctx: ExploreShellContext, roof: { roofType: string }, polygon: ReturnType<typeof cleanRing>): boolean {
  return siteGrade(ctx.model).basement && roof.roofType === "shed" && !levelRooms(ctx.model, ctx.level.id).some(room => room.roomType !== "stair" && pointInPolygon(polygonCentroid(room.polygon), polygon));
}
