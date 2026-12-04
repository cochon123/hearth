import fs from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";
import { run, json } from "./common.mjs";
export async function drawings(cwd, out, housePath) {
  // The drawing set is private: the public copy of Hearth has no generator to measure.
  const generator = path.join(cwd, "src/export/drawings/set.ts");
  if (!(await fs.stat(generator).then(() => true, () => false))) throw Error("Drawing generation unavailable: this copy of Hearth has no drawing set");
  const entry = path.join(out, "drawings-entry.mjs"),
    bundle = path.join(out, "drawings.cjs"),
    dest = path.join(out, "drawings.json");
  await fs.writeFile(
    entry,
    `import fs from 'node:fs';import {buildSheetSet} from ${JSON.stringify(path.join(cwd, "src/export/drawings/set.ts"))};const model=JSON.parse(fs.readFileSync(${JSON.stringify(housePath)},'utf8'));const set=buildSheetSet(model,{priceOverrides:{},contingencyPct:10,date:new Date('2026-01-01T00:00:00Z')});fs.writeFileSync(${JSON.stringify(dest)},JSON.stringify(set.sheets.slice(0,2)));`,
  );
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    platform: "node",
    format: "cjs",
    tsconfig: path.join(cwd, "tsconfig.json"),
    logLevel: "silent",
  });
  const r = await run("node", [bundle], cwd, path.join(out, "drawings.log"));
  if (r.code !== 0)
    throw Error("Drawing generation unavailable; see drawings.log");
  return json(dest);
}
