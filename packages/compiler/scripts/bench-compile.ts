/**
 * What a compile costs as the storey grows: a grid of rooms (n x n, 2n(n+1) walls) like the model's own transaction bench, plain and then with a door in every wall
 * inside and a window in every wall outside, and a hip roof over it; median of 15 runs, with where the time goes.
 *
 *   tsx packages/compiler/scripts/bench-compile.ts [sizes...]     (default 5 10 15 22: 60, 220, 480 and 1,012 walls)
 *
 * A grid is the worst plain case for the joins: every inside corner is a cross of four walls.
 */
import { canonicalText, compile } from "../src/index";

import { grid, median } from "./grid";

const sizes = process.argv.slice(2).map(Number).filter(Boolean);
console.log("walls  openings  compile (median of 15)   walls  faces  rooms  floors  roofs  sort    bytes");
for (const n of sizes.length ? sizes : [5, 10, 15, 22]) {
  for (const openings of [false, true]) {
    const h = grid(n, openings);
    const doc = h.head;
    for (let i = 0; i < 3; i++) compile(doc);
    const t: number[] = [];
    const prof: Record<string, number>[] = [];
    for (let i = 0; i < 15; i++) {
      const p: Record<string, number> = {};
      const s = performance.now();
      compile(doc, { profile: p });
      t.push(performance.now() - s);
      prof.push(p);
    }
    const ph = (k: string) => median(prof.map((p) => p[k] ?? 0)).toFixed(1).padStart(6);
    const bytes = canonicalText(compile(doc)).length;
    console.log(`${String(Object.keys(doc.walls).length).padStart(5)}  ${String(Object.keys(doc.openings).length).padStart(8)}  ${median(t).toFixed(1).padStart(10)} ms             ${ph("walls")} ${ph("faces")} ${ph("rooms")} ${ph("floors")} ${ph("roofs")} ${ph("sort")}  ${String(bytes).padStart(8)}`);
  }
}
