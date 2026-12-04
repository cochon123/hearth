/**
 * Where the model's derived bearing walls and today's structure analysis disagree on a house, wall by wall, and why.
 *
 *   hearth-heavy pnpm exec tsx packages/compiler/scripts/bearing-diff.ts [label filter...]
 *
 * For each wall the two readers class differently: its storey, its old role and flag, the reason today's analysis gives (or none), whether the model finds it outside, under a wall of the
 * storey above, or under a beam, and what stands over it.
 */
import { analyzeFraming } from "@hearth/engine/src/core/structure/framing";
import { facesOf } from "@hearth/model";
import { compile } from "../src/index";
import { realHouses } from "./real-houses";

const filter = process.argv.slice(2);
for (const h of realHouses()) {
  if (filter.length > 0 && !filter.some((f) => h.label.includes(f))) continue;
  const b = compile(h.doc);
  const model = new Set(b.bearing);
  const today = analyzeFraming(h.old);
  const todayNew = new Set([...today.bearingWallIds].flatMap((id) => h.wallIds.get(id) ?? []));
  const oldOf = new Map<string, string>();
  for (const [o, ns] of h.wallIds) for (const n of ns) oldOf.set(n, o);
  const exterior = new Set(Object.keys(h.doc.storeys).flatMap((s) => [...facesOf(h.doc, s as never).exterior]));
  const walls = [...new Set(b.walls.map((w) => w.wall))].sort();
  const diff = walls.filter((w) => model.has(w) !== todayNew.has(w));
  console.log(`${h.label}: ${walls.length} walls, model ${model.size} bearing, today ${todayNew.size}, ${diff.length} differ`);
  for (const w of diff) {
    const doc = h.doc.walls[w]!;
    const o = oldOf.get(w);
    const oldWall = o ? (h.old.elements[o] as { wallRole?: string; isLoadBearing?: boolean } | undefined) : undefined;
    const req = o ? today.requirementById.get(o) : undefined;
    const upper = Object.values(h.doc.walls).filter((u) => u.storey !== doc.storey && h.doc.storeys[u.storey]!.floor === h.doc.storeys[doc.storey]!.top).map((u) => u.id);
    console.log(
      `  ${w} (old ${o}) storey ${doc.storey}: model ${model.has(w) ? "BEARS" : "does not"}, today ${todayNew.has(w) ? "BEARS" : "does not"}; old role ${oldWall?.wallRole}, flag ${oldWall?.isLoadBearing}; today's reason ${req?.reason ?? "none"}; model: outside ${exterior.has(w)}; walls of the storey above ${upper.length}`,
    );
  }
}
