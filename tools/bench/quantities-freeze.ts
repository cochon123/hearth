/**
 * Writes `packages/quantities/fixtures/lines-old.json`: the material list as it was counted off the house shape (`old-quantities/`), priced by the build sheet, on the 25 houses the repository carries.
 *
 *   pnpm exec tsx tools/bench/quantities-freeze.ts [--check]     (--check writes nothing and fails where the file is not what the old code gives)
 *
 * A random id (a sample house mints some, `elcirc_a8c0469e34`) is collapsed to `_#`, so the file is the same on every run. `quantities-frozen.test.ts` holds the file to the old code, so it cannot drift
 * from what it says it is.
 */
import "../../packages/checks/src/index";
import { readFileSync, writeFileSync } from "node:fs";
import { oldHouses } from "../../packages/compiler/scripts/real-houses";
import { priceBuildSheet } from "../../packages/engine/src/systems/build-sheet/aggregate";
import { oldQuantities } from "./old-quantities/index";

export const calm = (id: string): string => id.replace(/_[0-9a-f]{8,12}(?![0-9a-z])/g, "_#");
const FILE = "packages/quantities/fixtures/lines-old.json";

/** What is frozen of one house: its lines (the id calmed, the elements counted) and the build sheet's rollup at 10% contingency. */
export function frozenOf(model: Parameters<typeof oldQuantities>[0]) {
  const lines = oldQuantities(model);
  const rollup = priceBuildSheet(lines, {}, 10);
  return {
    lines: lines.map((l) => ({ id: calm(l.id), systemId: l.systemId, kind: l.kind, label: l.label, quantity: l.quantity, unit: l.unit, ...(l.unitCostUsd === undefined ? {} : { unitCostUsd: l.unitCostUsd }), ...(l.priced === false ? { priced: false } : {}), elements: l.elementIds.length })),
    rollup: { subtotal: rollup.subtotal, contingency: rollup.contingency, grandTotal: rollup.grandTotal, bySystem: Object.fromEntries(rollup.systems.map((s) => [s.systemId, s.total])) },
  };
}

export function freezeAll(): Record<string, ReturnType<typeof frozenOf>> {
  const out: Record<string, ReturnType<typeof frozenOf>> = {};
  for (const { label, house } of oldHouses()) out[label] = frozenOf(house);
  return out;
}

if (process.argv[1]?.endsWith("quantities-freeze.ts")) {
  const now = freezeAll();
  if (process.argv.includes("--check")) {
    const was = JSON.parse(readFileSync(FILE, "utf8"));
    const same = JSON.stringify(was) === JSON.stringify(JSON.parse(JSON.stringify(now)));
    console.log(same ? "the file is what the old code gives" : "the file DIFFERS from what the old code gives");
    process.exit(same ? 0 : 1);
  }
  writeFileSync(FILE, `${JSON.stringify(now, null, 1)}\n`);
  console.log(`wrote ${Object.keys(now).length} houses`);
}
