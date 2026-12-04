/**
 * Writes `packages/rules/fixtures/ledger-differences.json`: every difference between the ledger now and the frozen one, each with the reason that holds for it (`ledger-reasons.ts`). A row no reason holds
 * for is listed and nothing is written: it is a difference nobody has explained.
 *
 *   pnpm exec tsx tools/bench/ledger-differences.ts
 */
import { writeFileSync } from "node:fs";
import { discover } from "../../packages/model/scripts/sources";
import { compareAll } from "./ledger-compare";
import { explain, parse, type Ctx } from "./ledger-reasons";

const out: { row: string; reason: string }[] = [];
const unexplained: string[] = [];
for (const house of compareAll(discover([], { local: false }))) {
  const rows = house.rows.map(parse);
  const ctx: Ctx = { ...house.ctx, rows };
  for (const row of rows) {
    const reason = explain(row, ctx);
    if (reason) out.push({ row: row.raw, reason });
    else unexplained.push(row.raw);
  }
}
if (unexplained.length > 0) {
  console.error(`${unexplained.length} rows no reason holds for:`);
  for (const r of unexplained) console.error(`  ${r.slice(0, 260)}`);
  process.exit(1);
}
out.sort((a, b) => (a.row < b.row ? -1 : a.row > b.row ? 1 : 0));
writeFileSync("packages/rules/fixtures/ledger-differences.json", `${JSON.stringify(out, null, 2)}\n`);
const by = out.reduce<Record<string, number>>((m, r) => ({ ...m, [r.reason]: (m[r.reason] ?? 0) + 1 }), {});
console.log(`${out.length} rows`, JSON.stringify(by));
