/**
 * Writes `packages/quantities/fixtures/lines-differences.json`: every line of the material list that moved more than 2% on any of the 25 houses (or is gone, or new), each with the reason that holds for it
 * (`quantities-reasons.ts`) and the debts of the ledger the importer's part rests on. A row no reason holds for is listed and nothing is written: it is a difference nobody has explained.
 *
 *   pnpm exec tsx tools/bench/quantities-differences.ts [--list]      (--list prints every row and writes nothing)
 */
import "../../packages/checks/src/index";
import { readFileSync, writeFileSync } from "node:fs";
import { oldHouses } from "../../packages/compiler/scripts/real-houses";
import { citesOf, explain, houseOf, rowsOf, type OldLine, type Row } from "./quantities-reasons";

const frozen = JSON.parse(readFileSync("packages/quantities/fixtures/lines-old.json", "utf8")) as Record<string, { lines: OldLine[] }>;
const out: Row[] = [];
const unexplained: string[] = [];
for (const { label, house } of oldHouses()) {
  const h = houseOf(label, house, frozen[label]!.lines);
  if (!h) continue;
  for (const row of rowsOf(h)) {
    const reason = explain(row, h);
    if (process.argv.includes("--list")) console.log(`${label}\t${row.id}\t${row.change}\t${row.before}\t${row.asBuilt}\t${row.after}\t${reason ?? "NO REASON"}`);
    if (reason) out.push({ ...row, reason, cites: citesOf(row, h) });
    else unexplained.push(`${row.house}\t${row.change}\t${row.id}\t${row.before} / ${row.asBuilt} -> ${row.after}`);
  }
}
if (process.argv.includes("--list")) process.exit(0);
if (unexplained.length > 0) {
  console.error(`${unexplained.length} rows no reason holds for:`);
  for (const r of unexplained) console.error(`  ${r}`);
  process.exit(1);
}
writeFileSync("packages/quantities/fixtures/lines-differences.json", `${JSON.stringify(out, null, 1)}\n`);
const by = out.reduce<Record<string, number>>((m, r) => ({ ...m, [r.reason]: (m[r.reason] ?? 0) + 1 }), {});
console.log(out.length, "rows", JSON.stringify(by));
