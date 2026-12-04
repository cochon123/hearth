/**
 * What an edit costs when the compile is incremental, against the whole compile, as the storey grows (a grid of rooms with a door in every inside wall and a window in every
 * outside one, a hip roof). Median of 15 edits of each kind, each timed on the document it makes; the whole compile is timed on the same document.
 *
 *   tsx packages/compiler/scripts/bench-incremental.ts [sizes...]     (default 10 15 22: 220, 480 and 1,012 walls)
 *
 * Kinds of edit: a door moved along its wall; a corner moved a hand's breadth; one wall given another type; a wall type made thicker (every wall of the type: the worst case
 * short of a floor raised, which makes the whole compile).
 */
import { commit, type History, type TransactionInput } from "@hearth/model";
import { canonicalText, compileFull, compileIncremental } from "../src/index";
import { grid, median } from "./grid";

const AT = "2026-11-12T09:00:00.000Z";
const mm = (n: number) => Math.round(n * 10);

interface Kind {
  name: string;
  tx: (h: History, i: number, n: number) => TransactionInput["ops"];
}
const KINDS: Kind[] = [
  { name: "a door moved", tx: (h, i, n) => [{ op: "opening.move", id: `oh${i % n}_${1 + (i % (n - 1))}`, from: mm(1500 + 100 * (1 + (i % 3))), to: mm(2400 + 100 * (1 + (i % 3))) }] as never },
  { name: "a corner moved", tx: (h, i, n) => [{ op: "node.move", id: `n${1 + (i % (n - 1))}_${1 + ((i * 3) % (n - 1))}`, to: { x: mm(4000 * (1 + (i % (n - 1))) + 50 + 10 * (i % 5)), y: mm(4000 * (1 + ((i * 3) % (n - 1))) + 50) } }] as never },
  { name: "a wall given a type", tx: (h, i) => [{ op: "wall.setType", id: "v1_0", type: i % 2 === 0 ? "wt2" : "wt" }] as never },
  { name: "a type made thicker", tx: (h, i) => [{ op: "wallType.set", id: "wt", thickness: mm(150 + 10 * (1 + (i % 4))) }] as never },
];

console.log(`load average at the start: ${(await import("node:os")).loadavg().map((x) => x.toFixed(1)).join(" ")}`);
console.log("walls   edit                      incremental   whole     times faster   products rebuilt (of)");
for (const n of process.argv.slice(2).map(Number).filter(Boolean).length ? process.argv.slice(2).map(Number).filter(Boolean) : [10, 15, 22]) {
  let h = grid(n, true);
  const setup = commit(h, { id: "wt2", at: AT, author: { person: "b" }, ops: [{ op: "wallType.add", id: "wt2", name: "Other", thickness: mm(100) }] } as never);
  if (!setup.ok) throw new Error("wt2");
  h = setup.history;
  for (const kind of KINDS) {
    const inc: number[] = [];
    const whole: number[] = [];
    const rb: number[] = [];
    let total = 0;
    let prev = compileFull(h.head);
    let cur = h;
    for (let i = 0; i < 15 + 2; i++) {
      const r = commit(cur, { id: `b${n}.${kind.name.replace(/\W/g, "")}.${i}`.slice(0, 47), at: AT, author: { person: "b" }, ops: kind.tx(cur, i, n) } as never);
      if (!r.ok) throw new Error(`${kind.name} ${i}: ${JSON.stringify(r.reasons.slice(0, 2))}`);
      cur = r.history;
      const t0 = performance.now();
      const next = compileIncremental(prev, cur.head, r.entry.patch);
      const t1 = performance.now();
      const full = compileFull(cur.head);
      const t2 = performance.now();
      if (i === 0 && canonicalText(next.building) !== canonicalText(full.building)) throw new Error("the incremental compile is not the whole compile");
      if (i >= 2) {
        inc.push(t1 - t0);
        whole.push(t2 - t1);
        rb.push(next.rebuilt.length);
        total = full.rebuilt.length;
      }
      prev = next;
    }
    console.log(`${String(Object.keys(cur.head.walls).length).padStart(5)}   ${kind.name.padEnd(24)} ${median(inc).toFixed(2).padStart(9)} ms ${median(whole).toFixed(1).padStart(7)} ms ${(median(whole) / median(inc)).toFixed(1).padStart(8)} x   ${String(median(rb)).padStart(6)} (${total})`);
  }
}
