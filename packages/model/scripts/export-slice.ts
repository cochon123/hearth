/**
 * Write the slice house out: the saved file (the new format) and the engine shape derived from it, which today's plan,
 * 3D and walkthrough draw unchanged.
 *
 *   tsx packages/model/scripts/export-slice.ts <directory>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { save } from "../src/file";
import { toEngine, STAMP } from "../src/adapter";
import { buildSlice } from "../src/slice/house";
import { courtyardHouse } from "../src/slice/courtyard";
import { voidHouse } from "../src/slice/void";

const dir = resolve(process.argv[2] ?? "slice-out");
mkdirSync(dir, { recursive: true });
const { history } = buildSlice();
const house = toEngine(history.head, { stamp: STAMP, id: "slice_house" });
writeFileSync(join(dir, "slice.hearth"), save(history));
writeFileSync(join(dir, "house.json"), JSON.stringify(house));
console.log(`${join(dir, "slice.hearth")}: ${history.entries.length} entries, head ${history.entries.at(-1)!.digest}`);
console.log(`${join(dir, "house.json")}: ${Object.keys(house.elements).length} elements on ${house.levels.length} levels`);

// The two houses that need faces with holes: a courtyard the house encloses, and a living room two storeys tall.
for (const [name, built] of [["courtyard", courtyardHouse().history], ["void", voidHouse().history]] as const) {
  writeFileSync(join(dir, `${name}.hearth`), save(built));
  writeFileSync(join(dir, `${name}.json`), JSON.stringify(toEngine(built.head, { stamp: STAMP, id: `${name}_house` })));
  console.log(`${join(dir, `${name}.json`)}: ${Object.keys(built.head.spaces).length} spaces`);
}
