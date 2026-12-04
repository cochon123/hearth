/**
 * Dumps the engine's findings (today's checks) on a fixed corpus of houses, so a change to the engine can be compared before and after.
 *   pnpm exec tsx tools/ledger/findings-corpus.ts <out.json>
 * The corpus: the three sample houses and the bench's houses, each as it is and with every seeded defect and every retirement defect
 * that applies to it. Output: one entry per input, with the findings (id, code, severity, elements) sorted.
 */
// the ledger reads the compiler's building: loading the checks is what lets a house be checked (an entry point loads them before it builds a ledger)
import "../../packages/checks/src/index";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import { parseHouseModel } from "@hearth/engine/src/core/model/schema";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { runAllValidation } from "@hearth/engine/src/core/registry";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { sampleHouses } from "../../packages/rules/src/defects/houses";
import { DEFECTS } from "../../packages/rules/src/defects/library";
import { RETIRE_DEFECTS } from "../../packages/rules/src/defects/retire";
import { buildLedger } from "../../packages/rules/src/ledger";

const here = path.dirname(fileURLToPath(import.meta.url));
const benchDir = path.resolve(here, "../bench/houses");

export function corpus(): { id: string; house: HouseModel }[] {
  const base = [
    ...sampleHouses().map((h) => ({ id: h.id, house: h.house })),
    ...fs.readdirSync(benchDir).filter((f) => f.endsWith(".json")).sort().map((f) => ({ id: f.replace(/\.json$/, ""), house: parseHouseModel(JSON.parse(fs.readFileSync(path.join(benchDir, f), "utf8"))) })),
  ];
  const out: { id: string; house: HouseModel }[] = [];
  for (const b of base) {
    out.push(b);
    const ledger = buildLedger(b.house);
    for (const d of DEFECTS) {
      const plan = d.plan(b.house, ledger);
      if (plan) out.push({ id: `${b.id} + ${d.id}`, house: applyCommandsToClone(b.house, plan.commands) });
    }
    for (const d of RETIRE_DEFECTS) {
      const plan = d.plan(b.house, ledger);
      if (plan) out.push({ id: `${b.id} + ${d.id}`, house: applyCommandsToClone(b.house, plan.commands) });
    }
  }
  return out;
}

/**
 * Usage:
 *   freeze  <inputs.json>             write the corpus houses themselves (build them once, with the engine you want to compare from)
 *   findings <inputs.json> <out.json> dump the findings of the frozen houses with the engine as it is now
 * Freezing matters: the sample houses are built by the engine's generators with fresh ids each time, so only frozen inputs compare.
 */
const [mode, inputs, out] = process.argv.slice(2);
if (mode === "freeze" && inputs) {
  fs.writeFileSync(inputs, JSON.stringify(corpus()));
  process.stdout.write(`froze ${corpus().length} inputs\n`);
} else if (mode === "findings" && inputs && out) {
  const frozen = JSON.parse(fs.readFileSync(inputs, "utf8")) as { id: string; house: HouseModel }[];
  const result = frozen.map(({ id, house }) => ({
    id,
    findings: runAllValidation(parseHouseModel(house), ANALYSIS_SYSTEMS)
      .map((f) => ({ id: f.id, code: f.code ?? null, severity: f.severity, blocking: f.blocking ?? null, elementIds: [...f.elementIds].sort() }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
  }));
  fs.writeFileSync(out, JSON.stringify(result));
  process.stdout.write(`${result.length} inputs, ${result.reduce((n, r) => n + r.findings.length, 0)} findings\n`);
}
