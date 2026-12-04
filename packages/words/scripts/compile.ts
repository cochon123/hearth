/**
 * Compiles the source tables (`src/<language>/<domain>.ts`, ICU MessageFormat) into `src/compiled/<language>/<domain>.ts`: flat, each message in Lingui's compiled form, so the studio formats
 * messages without a parser. Run it after changing a table (`pnpm --filter @hearth/words compile`); `src/compile.test.ts` fails when a compiled table is not what its source compiles to.
 *
 *   tsx scripts/compile.ts           write the compiled tables
 *   tsx scripts/compile.ts --check   write nothing; exit 1 when one is out of date
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compiledTableSource, SOURCE_LANGUAGES } from "../src/compile";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const check = process.argv.includes("--check");
let stale = 0;
for (const language of SOURCE_LANGUAGES) {
  for (const file of readdirSync(join(root, language)).filter((f) => f.endsWith(".ts")).sort()) {
    const domain = file.replace(/\.ts$/, "");
    const source = (await import(join(root, language, file))).default;
    const out = join(root, "compiled", language, file);
    const text = compiledTableSource(language, domain, source);
    let was = "";
    try {
      was = readFileSync(out, "utf8");
    } catch {
      // a new table
    }
    if (was === text) continue;
    stale += 1;
    if (check) console.error(`${language}/${domain}: the compiled table is out of date`);
    else {
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, text);
      console.log(`${language}/${domain}: compiled`);
    }
  }
}
if (check && stale) process.exit(1);
