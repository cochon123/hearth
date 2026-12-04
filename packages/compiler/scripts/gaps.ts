/**
 * How well the model's own invalidation map (`invalidated`) covers what a compile actually changes, edit by edit, and what the compiler's widening (`dirtyKeys`) adds.
 *
 *   tsx packages/compiler/scripts/gaps.ts
 */
import { commit, invalidated } from "@hearth/model";
import { changedKeys, compile } from "../src/index";
import { dirtyKeys } from "../src/invalidate";
import { loadHouse } from "../src/houses";
import { EDITS } from "./edits";

console.log("edit                                                  products  changed  model's keys  missed by them  compiler's keys  missed");
let all = 0;
let missedModel = 0;
let missedCompiler = 0;
for (const e of EDITS) {
  const before = loadHouse(e.house);
  const r = commit(before, e.tx(before));
  if (!r.ok) throw new Error(`${e.name}: ${JSON.stringify(r.reasons)}`);
  const a = compile(before.head);
  const b = compile(r.history.head);
  const changed = changedKeys(a, b);
  const model = new Set([...invalidated(r.history.head, before.head, r.entry.patch)].filter((k) => k !== "adapter/engine"));
  const mine = dirtyKeys(r.history.head, before.head, r.entry.patch);
  const total = new Set([...b.walls, ...b.joins, ...b.rooms, ...b.labels, ...b.floors, ...b.roofs, ...b.crowns, ...b.stairs].map((p) => p.key)).size;
  const mm = [...changed].filter((k) => !model.has(k));
  const mc = [...changed].filter((k) => !mine.has(k));
  all += changed.size;
  missedModel += mm.length;
  missedCompiler += mc.length;
  console.log(`${e.name.padEnd(52)} ${String(total).padStart(8)} ${String(changed.size).padStart(8)} ${String(model.size).padStart(13)} ${String(mm.length).padStart(15)} ${String(mine.size).padStart(16)} ${String(mc.length).padStart(7)}${mm.length ? `   model missed: ${mm.slice(0, 6).join(", ")}${mm.length > 6 ? ", ..." : ""}` : ""}`);
}
console.log(`\n${all} changed keys over ${EDITS.length} edits: the model's map alone missed ${missedModel}, with the compiler's widening ${missedCompiler}`);
