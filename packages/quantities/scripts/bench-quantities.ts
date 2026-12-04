/**
 * What the takeoff costs as the storey grows (a grid of rooms with a door in every inside wall, a window in every outside one and a hip roof; 220, 480 and 1 012 walls): the building
 * compiled, the takeoff made whole, its lines, and, for one door moved, the takeoff updated from the changed keys against the whole. Median of 15.
 *
 *   tsx packages/quantities/scripts/bench-quantities.ts [sizes...]
 */
import { loadavg } from "node:os";
import { commit } from "@hearth/model";
import { compileFull, compileIncremental } from "@hearth/compiler";
import { grid } from "@hearth/compiler/testing";
import { measure, updateTakeoff } from "../src/index";

const AT = "2026-11-12T09:00:00.000Z";
const mm = (n: number) => Math.round(n * 10);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const time = <T>(f: () => T): [number, T] => {
  const s = performance.now();
  const r = f();
  return [performance.now() - s, r];
};

console.log(`load average at the start: ${loadavg().map((x) => x.toFixed(1)).join(" ")}`);
console.log("walls  facts  lines   compile   takeoff (whole)   |  one door moved: compile (incr.)  takeoff (incr.)  products measured again  |  whole again: compile + takeoff");
for (const n of process.argv.slice(2).map(Number).filter(Boolean).length ? process.argv.slice(2).map(Number).filter(Boolean) : [10, 15, 22]) {
  const h = grid(n, true);
  const compileT: number[] = [], takeT: number[] = [], incC: number[] = [], incT: number[] = [], whole: number[] = [], again: number[] = [];
  let shape = { facts: 0, lines: 0 };
  let prev = compileFull(h.head);
  let take = measure(prev.building);
  let cur = h;
  for (let i = 0; i < 17; i++) {
    const [tc, c] = time(() => compileFull(h.head));
    const [tt, t] = time(() => measure(c.building));
    if (i >= 2) { compileT.push(tc); takeT.push(tt); }
    shape = { facts: t.facts.length, lines: t.lines.length };
    const r = commit(cur, { id: `m${n}.${i}`, at: AT, author: { person: "b" }, ops: [{ op: "opening.move", id: `oh${i % n}_${1 + (i % (n - 1))}`, from: mm(1500 + 100 * (1 + (i % 3))), to: mm(2400 + 100 * (1 + (i % 3))) }] } as never);
    if (!r.ok) throw new Error(JSON.stringify(r.reasons.slice(0, 2)));
    cur = r.history;
    const [tic, next] = time(() => compileIncremental(prev, cur.head, r.entry.patch));
    const [tit, upd] = time(() => updateTakeoff(take, next.building, next.changed));
    const [tw, w] = time(() => measure(compileFull(cur.head).building));
    void w;
    let measuredAgain = 0;
    for (const [id, entry] of upd.measured) if (take.measured.get(id) !== entry) measuredAgain++;
    if (i >= 2) { incC.push(tic); incT.push(tit); whole.push(tw); again.push(measuredAgain); }
    take = upd;
    prev = next;
  }
  console.log(`${String(Object.keys(h.head.walls).length).padStart(5)} ${String(shape.facts).padStart(6)} ${String(shape.lines).padStart(6)} ${median(compileT).toFixed(1).padStart(8)} ms ${median(takeT).toFixed(1).padStart(12)} ms   |  ${median(incC).toFixed(2).padStart(12)} ms ${median(incT).toFixed(2).padStart(14)} ms ${String(median(again)).padStart(14)}   |  ${median(whole).toFixed(1).padStart(10)} ms`);
}
