/**
 * What one transaction costs as a storey grows: a grid of rooms (n x n, 2n(n+1) walls), then one corner moved a hand's breadth.
 *
 *   tsx packages/model/scripts/bench-transaction.ts [sizes...]     (default 5 10 15 22: 60, 220, 480 and 1,012 walls)
 *
 * Reports the median over 15 runs of: the transaction alone (`applyTransaction`: parse, operations, spaces, every check) and a commit (that plus the
 * checksum of the whole document the history keeps).
 */
import { applyTransaction, commit, createHistory, emptyDoc, type History } from "../src/index";
import { setup } from "../src/slice/lab";
import { tx, P } from "../src/slice/house";

const sizes = process.argv.slice(2).map(Number).filter(Boolean);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const time = (f: () => void, runs = 15) => {
  f();
  f();
  const t: number[] = [];
  for (let i = 0; i < runs; i++) {
    const s = performance.now();
    f();
    t.push(performance.now() - s);
  }
  return median(t);
};

console.log("rooms    walls   spaces   transaction   commit (with checksum)");
for (const n of sizes.length ? sizes : [5, 10, 15, 22]) {
  let h: History = createHistory(emptyDoc("grid"));
  const first = commit(h, tx("setup1", setup));
  if (!first.ok) throw new Error("setup");
  h = first.history;
  const cell = 4000;
  const node = (i: number, j: number) => `n${i}_${j}`;
  const ops: Parameters<typeof tx>[1] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i < n; i++) ops.push({ op: "wall.add", id: `h${i}_${j}` as never, storey: "s0" as never, a: i === 0 ? { at: P(0, j * cell), as: node(0, j) as never } : { node: node(i, j) as never }, b: { at: P((i + 1) * cell, j * cell), as: node(i + 1, j) as never }, type: "wt" as never });
  for (let i = 0; i <= n; i++) for (let j = 0; j < n; j++) ops.push({ op: "wall.add", id: `v${i}_${j}` as never, storey: "s0" as never, a: { node: node(i, j) as never }, b: { node: node(i, j + 1) as never }, type: "wt" as never });
  // A transaction takes at most 512 operations: build the storey in pieces.
  for (let k = 0, part = 0; k < ops.length; k += 500, part++) {
    const r = commit(h, tx(`grid${part}`, ops.slice(k, k + 500)));
    if (!r.ok) throw new Error(`grid ${part}: ${JSON.stringify(r.reasons.slice(0, 2))}`);
    h = r.history;
  }
  const mid = Math.floor(n / 2);
  const move = tx("mv", [{ op: "node.move", id: node(mid, mid) as never, to: P(mid * cell + 100, mid * cell + 100) }]);
  const a = time(() => void applyTransaction(h.head, move));
  const c = time(() => void commit(h, move));
  console.log(`${String(n).padStart(2)} x ${String(n).padEnd(3)} ${String(Object.keys(h.head.walls).length).padStart(6)} ${String(Object.keys(h.head.spaces).length).padStart(8)} ${a.toFixed(2).padStart(11)} ms ${c.toFixed(2).padStart(10)} ms`);
}
