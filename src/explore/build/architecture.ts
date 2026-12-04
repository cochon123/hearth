import type { ExploreArchitectureBuilder } from "../contracts";
import { Pieces } from "./mesh";
import { buildTrim } from "./walls";
import { buildWalls } from "./walls-from-building";
import { buildFloors } from "./floors";
import { buildOpenings } from "./openings";
import { buildLevelStairs } from "./stairs";
import { buildRoofs } from "./roof";
import { applyRoofUVs } from "./uv";

/** Build a storey's detailed, finish-addressable shell in world metres. */
export const buildArchitecture: ExploreArchitectureBuilder = (ctx) => {
  const pieces = new Pieces();
  buildWalls(ctx, pieces);
  // Skirting and cornice are a fifth of a big house's wall triangles and a hair's width at the resolution a CPU can draw.
  if (!ctx.lite) buildTrim(ctx, pieces);
  buildFloors(ctx, pieces);
  buildOpenings(ctx, pieces);
  buildLevelStairs(ctx, pieces);
  buildRoofs(ctx, pieces);
  const result = pieces.toPieces();
  for (const piece of result) if (piece.surface === "covering") piece.geometry = applyRoofUVs(piece.geometry);
  return result;
};
