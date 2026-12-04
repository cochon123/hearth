/**
 * Compile every real house and say what happened: time, products, diagnostics, the area invariant of the cut, and whether the compile is the same twice.
 *
 *   tsx packages/compiler/scripts/survey.ts
 */
import { canonicalText, compile, cutStorey } from "../src/index";
import { area2 } from "../src/geom";
import { realHouses } from "./real-houses";

const area = (r: readonly { x: number; y: number }[]) => Math.abs(area2(r)) / 2;
const rows: string[] = [];
let slow = 0;
for (const h of realHouses()) {
  const t0 = performance.now();
  const b = compile(h.doc);
  const ms = performance.now() - t0;
  const same = canonicalText(compile(h.doc)) === canonicalText(b);
  let worst = 1;
  for (const s of b.storeys) {
    const z = s.floor + 5000;
    const parts =
      b.walls.filter((w) => w.storey === s.id).flatMap((w) => w.pieces.filter((p) => p.z0 <= z && z < p.z1).map((p) => area(p.ring))).reduce((n, a) => n + a, 0) +
      b.joins.filter((c) => c.storey === s.id && c.z0 <= z && z < c.z1).reduce((n, c) => n + area(c.ring), 0);
    const cut = cutStorey(b, s.id, 5000);
    const whole = cut.cut.reduce((n, r) => n + area(r.outer) - r.holes.reduce((m, x) => m + area(x), 0), 0);
    if (parts > 0) worst = Math.max(worst, Math.abs(whole / parts - 1) + 1);
  }
  const codes = new Map<string, number>();
  for (const d of b.diagnostics) codes.set(d.code, (codes.get(d.code) ?? 0) + 1);
  if (ms > 100) slow++;
  rows.push(`${h.label.padEnd(34)} walls ${String(h.walls).padStart(4)}  storeys ${b.storeys.length}  ${ms.toFixed(1).padStart(7)} ms  rooms ${String(b.rooms.length).padStart(3)} floors ${String(b.floors.length).padStart(2)} roofs ${b.roofs.length} stairs ${b.stairs.length}  ${same ? "same" : "DIFFERENT"}  cut ${(worst - 1).toExponential(1)}  ${[...codes].map(([k, v]) => `${k}:${v}`).join(" ")}`);
}
console.log(rows.join("\n"));
console.log(`${rows.length} houses, ${slow} slower than 100 ms`);
