// `pnpm test:full`: the whole suite (docs/test-tiers.md), in two stages.
//   1. every test but the timing tests, in parallel, as `pnpm test` runs the everyday tier but with nothing left out;
//   2. the timing tests (`*.performance.test.ts`, the `performance` project) alone, one file at a time: they assert a wall-clock time and fail when anything else is running.
// Arguments go to both stages. `pnpm test:full related src/editor/store.ts` runs the tests of every tier that import that file (whether the file is in the everyday tier or not), `pnpm test:full --changed` the
// ones of what has changed since the last commit, `pnpm test:full packages/scene` the ones whose path matches.
import { spawnSync } from "node:child_process";

let args = process.argv.slice(2);
// `related <files...>` is a vitest command of its own: `vitest related <files...> --run`
const related = args[0] === "related" ? args.splice(0, 1) : null;
const files = related ? args.splice(0, args.findIndex((a) => a.startsWith("-")) === -1 ? args.length : args.findIndex((a) => a.startsWith("-"))) : [];
const command = related ? ["related", ...files, "--run"] : ["run"];
const env = { ...process.env, HEARTH_TEST_TIER: "full" };
const stages = [
  ["parallel tests", ["--project", "node", "--project", "node-alone", "--project", "jsdom"]],
  ["timing tests, alone", ["--project", "performance"]],
];
// `--outputFile=x.json` (with `--reporter=json`) writes the first stage to x.json and the timing tests to x.performance.json.
const withOutput = (extra) => args.map((a) => (extra && a.startsWith("--outputFile=") ? a.replace(/(\.json)?$/, ".performance.json") : a));
let status = 0;
for (const [index, [label, projects]] of stages.entries()) {
  console.log(`\n== test:full, ${label}`);
  const run = spawnSync("pnpm", ["exec", "vitest", ...command, ...projects, "--passWithNoTests", ...withOutput(index === 1)], { stdio: "inherit", env });
  if (run.status !== 0) status = run.status ?? 1;
}
process.exit(status);
