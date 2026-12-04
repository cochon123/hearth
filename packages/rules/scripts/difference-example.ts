/**
 * Writes the two houses behind the example difference in the pull request, and prints the command that compares them.
 *   pnpm exec tsx packages/rules/scripts/difference-example.ts [folder]
 *   pnpm hearth ledger -f <folder>/after.json --since <folder>/before.json
 * Before: the Willow Street sample. After: the same house with the place set (Calgary, Alberta), the ground said to be clay,
 * and the stair room made 400 mm longer.
 */
import fs from "node:fs";
import path from "node:path";
import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import { buildSampleHouse } from "@hearth/engine/src/systems/sample";

const folder = path.resolve(process.argv[2] ?? "ledger-example");
const before = buildSampleHouse("2026-01-01T00:00:00.000Z");
const after = applyCommandsToClone(before, [
  {
    type: "house.updateSettings",
    payload: {
      settings: {
        ...before.settings,
        location: { country: "CA", region: "AB", city: "Calgary" },
        site: { ...(before.settings?.site ?? {}), soil: "clay" },
      } as never,
    },
  },
  {
    type: "element.update",
    payload: {
      id: "gf_room_stair",
      patch: { polygon: [{ x: 200, y: 6600 }, { x: 3400, y: 6600 }, { x: 3400, y: 8700 }, { x: 200, y: 8700 }] },
    },
  },
]);
fs.mkdirSync(folder, { recursive: true });
fs.writeFileSync(path.join(folder, "before.json"), JSON.stringify(before));
fs.writeFileSync(path.join(folder, "after.json"), JSON.stringify(after));
process.stdout.write(`pnpm hearth ledger -f ${path.join(folder, "after.json")} --since ${path.join(folder, "before.json")}\n`);
