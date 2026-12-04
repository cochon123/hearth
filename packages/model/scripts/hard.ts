/**
 * pnpm model:hard [--houses fixtures|real|all]
 *
 * The hard fixtures of PLAN step 4 (split and join a room, a half-height wall, a courtyard, a double-height void, angled cuts, a turned plan) run on the model's own
 * fixtures and on every imported house. Houses are named by hash. Exit code 1 if any procedure failed (found a place, was accepted, and a claim did not hold).
 */
import { importHouse } from "../src/adapter/import";
import { HARD_NAMES, hardChecks, type HardName, type HardResult } from "../src/hard";
import { buildSlice } from "../src/slice/house";
import { courtyardHouse } from "../src/slice/courtyard";
import { voidHouse } from "../src/slice/void";
import type { History } from "../src/history";
import { discover } from "./sources";

const which = process.argv.includes("--houses") ? process.argv[process.argv.indexOf("--houses") + 1]! : "all";
const houses: { name: string; history: History }[] = [];
if (which !== "real") houses.push({ name: "fixture:slice", history: buildSlice().history }, { name: "fixture:courtyard", history: courtyardHouse().history }, { name: "fixture:double-height", history: voidHouse().history });
if (which !== "fixtures") for (const s of discover()) {
  const r = importHouse(s.house, {});
  if (r.ok) houses.push({ name: s.label, history: r.history });
}

const tally = new Map<string, Record<HardName, { passed: number; none: number; failed: number }>>();
const failures: string[] = [];
const noneWhy = new Map<HardName, Map<string, number>>();
for (const h of houses) {
  const kind = h.name.split(":")[0]!;
  const row = tally.get(kind) ?? (Object.fromEntries(HARD_NAMES.map((n) => [n, { passed: 0, none: 0, failed: 0 }])) as Record<HardName, { passed: number; none: number; failed: number }>);
  tally.set(kind, row);
  const results: HardResult[] = hardChecks(h.history);
  for (const r of results) {
    row[r.name][r.outcome]++;
    if (r.outcome === "failed") failures.push(`${h.name} ${r.name}: ${r.detail}`);
    if (r.outcome === "none") {
      const m = noneWhy.get(r.name) ?? new Map<string, number>();
      const why = r.detail.replace(/\d+/g, "N");
      m.set(why, (m.get(why) ?? 0) + 1);
      noneWhy.set(r.name, m);
    }
  }
}

console.log(`${houses.length} houses`);
console.log(`  ${"".padEnd(10)} ${HARD_NAMES.map((n) => n.padEnd(20)).join(" ")}  (passed / no place / failed)`);
const all = Object.fromEntries(HARD_NAMES.map((n) => [n, { passed: 0, none: 0, failed: 0 }])) as Record<HardName, { passed: number; none: number; failed: number }>;
for (const [kind, row] of tally) {
  console.log(`  ${kind.padEnd(10)} ${HARD_NAMES.map((n) => `${row[n].passed} / ${row[n].none} / ${row[n].failed}`.padEnd(20)).join(" ")}`);
  for (const n of HARD_NAMES) for (const k of ["passed", "none", "failed"] as const) all[n][k] += row[n][k];
}
console.log(`  ${"all".padEnd(10)} ${HARD_NAMES.map((n) => `${all[n].passed} / ${all[n].none} / ${all[n].failed}`.padEnd(20)).join(" ")}`);
for (const [n, m] of noneWhy) console.log(`  no place for ${n}: ${[...m].sort((a, b) => b[1] - a[1]).map(([w, c]) => `${w} (${c})`).join("; ")}`);
console.log(`\n${failures.length} failed`);
for (const f of failures.slice(0, 30)) console.log(`  ${f}`);
process.exit(failures.length > 0 ? 1 : 0);
