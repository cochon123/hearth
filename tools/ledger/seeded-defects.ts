// the ledger reads the compiler's building: loading the checks is what lets a house be checked (an entry point loads them before it builds a ledger)
import "../../packages/checks/src/index";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildLedger } from "../../packages/rules/src/ledger";
import { sampleHouses } from "../../packages/rules/src/defects/houses";
import { renderReport } from "../../packages/rules/src/defects/report";
import { runRetireAll } from "../../packages/rules/src/defects/retire";
import { catchRate, runAll } from "../../packages/rules/src/defects/run";
import { sweepBearingWalls } from "../../packages/rules/src/defects/sweep";

const houses = sampleHouses();
const outcomes = runAll(houses);
const sweep = houses.flatMap((h) => sweepBearingWalls(h.id, h.house));
const report = renderReport(outcomes, houses.map((h) => h.id), new Date().toISOString().slice(0, 10), sweep, runRetireAll(houses), houses.map((h) => ({ houseId: h.id, summary: buildLedger(h.house).summary })));
const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, "../../docs/rebuild/reports/seeded-defects.md");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, report);
const r = catchRate(outcomes);
process.stdout.write(report);
process.stdout.write(`\nCatch rate ${(r.rate * 100).toFixed(1)}% (${r.caught} of ${r.caught + r.missed}). Written to ${out}\n`);
