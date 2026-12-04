import { buildVisitProps } from "@hearth/scene";
import type { ExploreShellContext } from "../contracts";

/** The renderer supplies finishes; every place and dimension comes from the building. */
export function buildProps(ctx: ExploreShellContext & { hiddenIds?: ReadonlySet<string>; groundTriangles?: Float32Array }) {
  return buildVisitProps(ctx.compiled, ctx.level.id, {
    finishes: ctx.finishes, quality: ctx.quality, lite: ctx.lite, hiddenIds: ctx.hiddenIds, groundTriangles: ctx.groundTriangles,
  });
}
