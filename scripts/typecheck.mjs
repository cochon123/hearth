#!/usr/bin/env node
// The type check, with the compiler named once.
//
//   node scripts/typecheck.mjs              TypeScript 7 (the native compiler) over the root and every package: the gate
//   node scripts/typecheck.mjs --fast       tsrs (a Rust port of the TypeScript 7 compiler) over the same projects: for iterating
//   node scripts/typecheck.mjs -p <dir>     one project only (a package's own `typecheck` script uses this)
//
// Why not plain `tsc`: the `typescript` package in this repo is still TypeScript 5, because typescript-eslint, `tools/yardstick`
// and anything else that calls the JavaScript compiler API needs it, and TypeScript 7 has no such API. TypeScript 7 is
// installed under its own name, `typescript7`, and the two would fight over the `tsc` command, so this script runs the
// compiler it means by path.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "package.json"));

/** The root project and the packages that have a tsconfig, in the order they have always been checked. */
const PROJECTS = [
  ".",
  "packages/engine",
  "packages/rules",
  "packages/model",
  "packages/compiler",
  "packages/look",
  "packages/scene",
  "packages/quantities",
  "packages/checks",
  "packages/language",
  "packages/ai-loop",
  "packages/words",
  // the desktop app is Electron's main process, outside the root project (the studio's own types do not apply to it); it has a project of its own so that a name used and not imported is an error
  "desktop",
];

const args = process.argv.slice(2);
const fastAt = args.indexOf("--fast");
const fast = fastAt >= 0;
if (fast) args.splice(fastAt, 1);
const projectAt = args.indexOf("-p");
const only = projectAt >= 0 ? args.splice(projectAt, 2)[1] : null;

const compiler = fast
  ? { name: "tsrs", bin: path.join(path.dirname(require.resolve("tsrs/package.json")), "bin/tsrs"), extra: ["--fast"] }
  : { name: "TypeScript 7", bin: path.join(path.dirname(require.resolve("typescript7/package.json")), "bin/tsc"), extra: [] };

const projects = only ? [path.relative(root, path.resolve(process.cwd(), only)) || "."] : PROJECTS;
let failed = 0;
for (const project of projects) {
  const cwd = path.join(root, project);
  console.log(`> ${compiler.name}: ${project}`);
  const run = spawnSync(process.execPath, [compiler.bin, "--noEmit", ...compiler.extra, "-p", ".", ...args], { cwd, stdio: "inherit" });
  if (run.status !== 0) {
    failed += 1;
    console.error(`${project}: the type check failed (exit ${run.status ?? run.signal}).`);
  }
}
process.exit(failed ? 1 : 0);
