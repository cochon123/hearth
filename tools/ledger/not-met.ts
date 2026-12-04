/** Not-met obligations on the sample houses and the bench's houses, by kind. `pnpm exec tsx tools/ledger/not-met.ts [--json]` */
// the ledger reads the compiler's building: loading the checks is what lets a house be checked (an entry point loads them before it builds a ledger)
import "../../packages/checks/src/index";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseHouseModel } from "@hearth/engine/src/core/model/schema";
import { sampleHouses } from "../../packages/rules/src/defects/houses";
import { buildLedger } from "../../packages/rules/src/ledger";

const benchDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../bench/houses");
const houses = [
  ...sampleHouses().map((h) => ({ id: h.id, house: h.house })),
  ...fs.readdirSync(benchDir).filter((f) => f.endsWith(".json")).sort().map((f) => ({ id: f.replace(/\.json$/, ""), house: parseHouseModel(JSON.parse(fs.readFileSync(path.join(benchDir, f), "utf8"))) })),
];
const json: Record<string, { notMet: number; byKind: Record<string, number> }> = {};
for (const h of houses) {
  const l = buildLedger(h.house);
  const failed = l.obligations.filter((o) => o.state === "failed");
  const byKind: Record<string, number> = {};
  for (const o of failed) byKind[o.kind] = (byKind[o.kind] ?? 0) + 1;
  json[h.id] = { notMet: failed.length, byKind };
}
if (process.argv.includes("--json")) process.stdout.write(`${JSON.stringify(json)}\n`);
else for (const [id, v] of Object.entries(json)) process.stdout.write(`${id.padEnd(32)} ${String(v.notMet).padStart(3)}  ${Object.entries(v.byKind).map(([k, n]) => `${k}:${n}`).join(" ")}\n`);
