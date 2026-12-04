/**
 * Writes a compiled house as JSON, for the dev page that draws it (`/scene-study`):
 *   pnpm exec tsx packages/scene/scripts/dump-building.ts public/dev slice courtyard void
 * A name with a colon is one of the old houses the importer brings in (`sample:sample`, `bench:b01-cottage`), and a path to an old house's JSON file is imported the same way and
 * dumped under its file's folder name (`~/.config/hearth/library/house_9ff2d84327/house.json` as `scene-house_9ff2d84327.json`).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { compile } from "@hearth/compiler";
import { loadHouse, realHouses, SLICE_HOUSES, type SliceHouse } from "@hearth/compiler/testing";
import { importHouse } from "@hearth/model/adapter";
import { safeParseHouseModel } from "@hearth/engine/src/core/model/schema";

const [out = "public/dev", ...names] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const write = (file: string, doc: Parameters<typeof compile>[0]) => {
  writeFileSync(`${out}/scene-${file}.json`, JSON.stringify(compile(doc)));
  console.log(`${out}/scene-${file}.json`);
};
for (const name of names.length ? names : [...SLICE_HOUSES]) {
  if (name.endsWith(".json")) {
    const parsed = safeParseHouseModel(JSON.parse(readFileSync(name, "utf8")));
    if (!parsed.success) throw new Error(`${name} is not a house`);
    const r = importHouse(parsed.data);
    if (!r.ok) throw new Error(`${name} did not import`);
    write(basename(dirname(name)), r.history.head);
  } else if (name.includes(":")) {
    const house = realHouses().find((h) => h.label === name);
    if (!house) throw new Error(`no old house ${name}`);
    write(name.replace(/[^\w-]+/g, "-"), house.history.head);
  } else write(name, loadHouse(name as SliceHouse).head);
}
