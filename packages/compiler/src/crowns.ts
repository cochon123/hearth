/**
 * Crowns: what the roof's gable ends add over the walls under them, and over the corners between those walls. A wall stops at the plate whatever the roof is (its solid does not depend on
 * the roof); a roof whose outline has an edge no plane springs from (the ends of a gable, the sides of a shed) has the walls that stand under that edge rise to it, and these are
 * products of the roof: their key is `roof/<id>`, so an edit of the roof, or of whatever the roof is made of, rebuilds them and nothing else.
 *
 *   a wall's gable   the wall's footprint from the top of its body up to the roof's surface along its centreline, and along each face of it
 *   a corner's crown the corner's cap from its top up to the roof, with a height at each vertex: the height of each wall at the corner at that vertex (a wall under a gable end by its
 *                    roof line, extended past its end as the roof goes on; the others by the top of their body), combined by the rule a cap has (second tallest where three or
 *                    more walls meet, the lower of two)
 */
import type { Doc, Wall } from "@hearth/model";
import { profileAt, wallTops } from "./tops";
import type { WallCache } from "./walls";
import type { Crown, Pt, RoofSolid } from "./types";

export function compileCrowns(doc: Doc, storey: string, walls: readonly Wall[], roofs: readonly RoofSolid[], cache: WallCache): Crown[] {
  // A crown stands on the roof's eaves (the storey's top plate), not on the top of the wall's body (which is lower where another storey's slab is over it): it is the roof's, and
  // changes with the roof and with the walls' places and heights, and with nothing else.
  const tops = wallTops(doc, walls.filter((w) => cache.topOf.has(w.id)), roofs, (_w, roof) => roof.eave);
  const out: Crown[] = [];
  for (const [id, t] of tops) {
    const solid = cache.solids.get(id);
    if (!solid) continue;
    const peak = Math.max(...t.top.map((p) => p.z), ...t.left.map((p) => p.z), ...t.right.map((p) => p.z));
    const eave = roofs.find((r) => r.roof === t.roof)!.eave;
    if (peak <= eave) continue;
    out.push({ id: `crown/wall/${id}`, key: `roof/${t.roof}`, source: [`walls/${id}`, `roofs/${t.roof}`], kind: "wall", storey, of: id, ring: solid.footprint, z0: eave, z1: peak, top: t.top, faces: { left: t.left, right: t.right }, axis: solid.axis });
  }
  if (tops.size === 0) return out;
  for (const [node, cap] of cache.caps) {
    const j = cache.joins.get(node)!;
    const real = j.walls.filter((i) => doc.walls[i.wall]!.role.kind !== "soft");
    const under = real.filter((i) => tops.has(i.wall));
    if (under.length === 0) continue;
    const eaveOf = roofs.find((r) => r.roof === under.map((i) => tops.get(i.wall)!.roof).sort()[0])!.eave;
    const height = (id: string, p: Pt): number => {
      const t = tops.get(id);
      if (!t) return eaveOf;
      const wall = doc.walls[id]!;
      const a = doc.nodes[wall.a]!.at;
      const b = doc.nodes[wall.b]!.at;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const along = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / len;
      return Math.round(Math.max(eaveOf, profileAt(t.top, along)));
    };
    const heights = cap.ring.map((p) => {
      const hs = real.map((i) => height(i.wall, p)).sort((x, y) => y - x);
      return real.length >= 3 ? hs[1]! : hs[hs.length - 1]!;
    });
    const z1 = Math.max(...heights);
    if (z1 <= eaveOf) continue;
    const roof = under.map((i) => tops.get(i.wall)!.roof).sort()[0]!;
    out.push({ id: `crown/corner/${node}`, key: `roof/${roof}`, source: [`nodes/${node}`, `roofs/${roof}`], kind: "corner", storey, of: node, ring: cap.ring, z0: eaveOf, z1, heights });
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : 1));
}
