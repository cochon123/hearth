/**
 * pnpm model:fuzz --seconds N [--seed S] [--steps K] [--houses fixtures|real|all] [--out report.json] [--stop] [--replay label:walkSeed]
 *
 * Runs the fuzzer (src/fuzz.ts) over the model's own fixtures and over the imported houses of this machine (see sources.ts), for N seconds, and prints what it did and
 * every failure. Houses are named by their hash, never by anything in them. Exit code 1 if anything failed.
 */
import { writeFileSync } from "node:fs";
import { importHouse } from "../src/adapter/import";
import { fuzz, FUZZED_OPS, newStats, walk, type Failure, type FuzzStats, type Start } from "../src/fuzz";
import { buildSlice } from "../src/slice/house";
import { courtyardHouse } from "../src/slice/courtyard";
import { voidHouse } from "../src/slice/void";
import { discover } from "./sources";

const args = process.argv.slice(2);
const value = (f: string): string | undefined => {
  const i = args.indexOf(f);
  return i >= 0 ? args[i + 1] : undefined;
};
const seconds = Number(value("--seconds") ?? 30);
const seed = Number(value("--seed") ?? 1);
const steps = Number(value("--steps") ?? 150);
const which = value("--houses") ?? "all";

const starts: Start[] = [];
if (which !== "real") {
  starts.push({ name: "fixture:slice", history: buildSlice().history }, { name: "fixture:courtyard", history: courtyardHouse().history }, { name: "fixture:double-height", history: voidHouse().history });
}
let imported = 0;
if (which !== "fixtures") {
  for (const s of discover()) {
    const r = importHouse(s.house, {});
    if (!r.ok) continue;
    // The fuzzer starts from the genesis only: what a walk does to a house is its own history.
    starts.push({ name: s.label, history: r.history });
    imported++;
  }
}
console.log(`fuzzing ${starts.length} starting houses (${starts.length - imported} fixtures, ${imported} imported), ${FUZZED_OPS.length} operations, ${seconds} s, seed ${seed}, ${steps} steps a walk`);

const replay = value("--replay");
if (replay) {
  // --replay <start label>:<walk seed> runs that one walk again and prints what it finds.
  const [label, walkSeed] = [replay.slice(0, replay.lastIndexOf(":")), Number(replay.slice(replay.lastIndexOf(":") + 1))];
  const start = starts.find((s) => s.name === label);
  if (!start) throw new Error(`no starting house called ${label}`);
  const stats = newStats();
  const failures: Failure[] = [];
  walk(start, walkSeed, steps, stats, failures);
  for (const f of failures) console.log(JSON.stringify({ ...f, before: undefined }, null, 1));
  console.log(`${failures.length} failures`);
  process.exit(failures.length > 0 ? 1 : 0);
}

const t0 = Date.now();
const { stats, failures } = fuzz({
  starts,
  seconds,
  seed,
  stepsPerWalk: steps,
  stopOnFailure: args.includes("--stop"),
  progress: (s: FuzzStats, f: number) => console.log(`  ${Math.round(s.seconds)} s: ${s.steps} steps, ${s.transactions} transactions (${s.accepted} accepted), ${f} failures`),
});

const pct = (a: number, b: number): string => (b === 0 ? "-" : `${((100 * a) / b).toFixed(1)}%`);
console.log(`\n${stats.steps} steps in ${stats.walks} walks, ${stats.seconds.toFixed(0)} s`);
console.log(`  transactions   ${stats.transactions}: accepted ${stats.accepted} (${pct(stats.accepted, stats.transactions)}), refused ${stats.refused}, of which malformed ${stats.malformedRefused}; ${stats.withTaint} carried a value the shape forbids; ${stats.scenarios} were scenarios`);
console.log(`  valid edits    ${stats.validEdits.accepted} of ${stats.validEdits.tried} accepted`);
console.log(`  heads checked  ${stats.headsChecked} (every accepted edit and undo), ${stats.crossChecked} transactions with the incremental and full checks compared`);
console.log(`  undo exact     ${stats.undoExact}; redo exact ${stats.redoExact}; older entries undone ${stats.undoOlder.accepted} of ${stats.undoOlder.tried}; undo refused ${stats.undoRefused}`);
console.log(`  idempotent retries ${stats.retries}; saved and loaded ${stats.saves}; rebuilt from the history ${stats.replays}; determinism ${stats.determinism}; input untouched ${stats.immutability}`);
console.log("  by operation (tried, accepted, refused, malformed):");
for (const [op, s] of Object.entries(stats.perOp)) console.log(`    ${op.padEnd(16)} ${String(s.tried).padStart(7)} ${String(s.accepted).padStart(7)} ${String(s.refused).padStart(7)} ${String(s.malformed).padStart(7)}`);
const refused = Object.entries(stats.refusedBy).sort((a, b) => b[1] - a[1]);
console.log(`  refused for ${refused.length} different reasons: ${refused.slice(0, 14).map(([c, n]) => `${c} ${n}`).join(", ")}`);
const quiet = Object.entries(stats.perOp).filter(([, s]) => s.accepted === 0).map(([o]) => o);
if (quiet.length > 0) console.log(`  never accepted: ${quiet.join(", ")}`);

const byKind = new Map<string, Failure[]>();
for (const f of failures) byKind.set(f.kind, [...(byKind.get(f.kind) ?? []), f]);
console.log(`\n${failures.length} failures${failures.length ? ":" : ""}`);
for (const [kind, list] of byKind) {
  console.log(`  ${kind}: ${list.length}`);
  for (const f of list.slice(0, 3)) console.log(`    ${f.start} walk ${f.walkSeed} step ${f.step}: ${f.message}${f.ops ? `\n      ${f.ops.slice(0, 400)}` : ""}`);
}
if (value("--out")) writeFileSync(value("--out")!, JSON.stringify({ stats, failures }, null, 1));
console.log(`\nwall time ${((Date.now() - t0) / 1000).toFixed(0)} s`);
process.exit(failures.length > 0 ? 1 : 0);
