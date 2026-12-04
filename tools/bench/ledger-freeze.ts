/**
 * Freezes the OLD readiness ledger (the one read off the house shape, before it moves onto the building's products), so that the new one can be held to it.
 *
 *   pnpm exec tsx tools/bench/ledger-freeze.ts --fixture packages/rules/fixtures/ledger-old.json [--counts /tmp/ledger-old-counts.json]
 *
 * `--fixture` is written for the houses the repository carries (the samples, the engine's fixtures, the bench houses): for each, the summary and every obligation as
 * `id<TAB>state<TAB>class`, which is committed. `--counts` is written for every house this machine has, the private ones too: counts only, by kind and class, summed over all
 * houses; no id, no name, no hash. That is what may be published about the private houses.
 *
 * A row is `ledger-identity.ts`'s: the obligation's full id, the elements it is about, its storey and room, its state and class, and what it rests on (the basis kind, the clause, whose rule, the record,
 * the stand-in). A random id is named by what the thing is and where, not collapsed. `--check-old` compares the rows' older form (id with random ids collapsed, state, class) with the fixture
 * this one replaces, to show that a richer freeze is the same ledger: `--check-old packages/rules/fixtures/ledger-old.json` (read before it is written).
 *
 * Class: `proven`, `proven-us`, `provisional`, `failed` or `needs-input`, as `summarise` counts them.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { buildLedger } from "../../packages/rules/src/index";
import { discover } from "../../packages/model/scripts/sources";
// the findings the ledger attaches are read off the compiler's building: loading the checks is what lets a house be checked
import "../../packages/checks/src/index";

import { classOf, identityOf, oldRowOf, rowOf } from "./ledger-identity";

const args = process.argv.slice(2);
const val = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);

function freeze(local: boolean) {
  const houses: Record<string, unknown> = {};
  const olderRows: Record<string, string[]> = {};
  const counts: Record<string, Record<string, number>> = {};
  const totals: Record<string, number> = {};
  let built = 0, failed = 0;
  for (const s of discover([], { local })) {
    let ledger;
    try {
      ledger = buildLedger(s.house);
    } catch (e) {
      failed += 1;
      if (failed === 1) console.error(String((e as Error).stack ?? e).split("\n").slice(0, 4).join("\n"));
      continue;
    }
    built += 1;
    const rows: string[] = [];
    const said = identityOf(s.house);
    const older: string[] = [];
    for (const o of ledger.obligations) {
      const c = classOf(o);
      rows.push(rowOf(o, said));
      older.push(oldRowOf(o));
      (counts[o.kind] ??= {})[c] = (counts[o.kind]?.[c] ?? 0) + 1;
      totals[c] = (totals[c] ?? 0) + 1;
    }
    houses[s.label] = {
      summary: { total: ledger.summary.total, proven: ledger.summary.proven, provenUs: ledger.summary.provenUs, provisional: ledger.summary.provisional, failed: ledger.summary.failed, needsInput: ledger.summary.needsInput, notChecked: ledger.summary.notChecked, unownedBlocking: ledger.summary.unownedBlocking, unownedOther: ledger.summary.unownedOther, advice: ledger.summary.advice },
      ready: ledger.ready,
      unowned: ledger.unowned.map((u) => `${u.code ?? ""}\t${u.blocking}`).sort(),
      obligations: rows.sort(),
    };
    olderRows[s.label] = older.sort();
  }
  return { houses, olderRows, counts, totals, built, failed };
}

if (val("--fixture")) {
  const r = freeze(false);
  if (val("--check-old")) {
    const was = JSON.parse(readFileSync(val("--check-old")!, "utf8")) as Record<string, { obligations: string[] }>;
    let differ = 0;
    for (const [label, rows] of Object.entries(r.olderRows)) {
      const before = (was[label]?.obligations ?? []).slice().sort();
      if (JSON.stringify(before) !== JSON.stringify(rows)) { differ += 1; console.error(`${label}: the ledger is not the one frozen before (${before.length} rows, now ${rows.length})`); }
    }
    for (const label of Object.keys(was)) if (!(label in r.olderRows)) { differ += 1; console.error(`${label}: frozen before, not built now`); }
    if (differ) { console.error(`${differ} houses differ: this is not the old ledger, so the fixture is not written`); process.exit(1); }
    console.log(`the ledger is the one frozen before on all ${Object.keys(r.olderRows).length} houses`);
  }
  writeFileSync(val("--fixture")!, JSON.stringify(r.houses, null, 0).replace(/\},"/g, "},\n\"") + "\n");
  console.log(`fixture: ${r.built} houses, ${r.failed} could not be built`);
}
if (val("--counts")) {
  const r = freeze(true);
  writeFileSync(val("--counts")!, JSON.stringify({ houses: r.built, couldNotBeBuilt: r.failed, totals: r.totals, byKind: r.counts }, null, 1) + "\n");
  console.log(`counts: ${r.built} houses, ${r.failed} could not be built, ${Object.values(r.totals).reduce((a, b) => a + b, 0)} obligations`);
}
