import type { Ctx } from "./context";
import { reconcile, followRoofs, followZones } from "./lineage";

/** Give every face of every storey the transaction changed its space. */
export function lineageOf(ctx: Ctx): void {
  for (const storey of [...ctx.dirty].sort()) {
    if (!ctx.doc.storeys[storey]) continue;
    // A graph that cannot hold faces (crossing walls) is rejected by the checks; faces are only asked of a sound graph.
    if (hasBrokenWalls(ctx, storey)) continue;
    reconcile(ctx, storey);
  }
  followRoofs(ctx);
  followZones(ctx);
}

function hasBrokenWalls(ctx: Ctx, storey: string): boolean {
  return Object.values(ctx.doc.walls).some((w) => w.storey === storey && (!ctx.doc.nodes[w.a] || !ctx.doc.nodes[w.b]));
}
