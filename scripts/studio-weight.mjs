#!/usr/bin/env node
// How much script the built studio ships (dist/studio, from `pnpm build`), raw and compressed:
//   all      every script of the build
//   boot     what index.html asks for: the bootstrap, all the browser needs before it can paint the shell
//   studio   what the studio page needs before it opens (its static imports, loaded by the bootstrap after the first paint)
//   node scripts/studio-weight.mjs [--json]
// There is only the current build to read: with no `dist/studio` it stops and says so, never a stale or foreign one.
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist/studio");
const reportFile = path.join(root, "dist/studio-report.json");
if (!fs.existsSync(path.join(dist, "index.html")) || !fs.existsSync(reportFile)) {
  console.error("No studio build found. Run `pnpm build` first.");
  process.exit(1);
}
const report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");

const sizes = (files) => files.reduce((t, f) => {
  const bytes = fs.readFileSync(path.join(dist, f));
  return { raw: t.raw + bytes.length, gzip: t.gzip + gzipSync(bytes).length };
}, { raw: 0, gzip: 0 });
const closure = (starts) => {
  const seen = new Set();
  const walk = (name) => { if (seen.has(name) || !report[name]) return; seen.add(name); report[name].imports.forEach(walk); };
  starts.forEach(walk);
  return [...seen];
};

const all = Object.keys(report);
const boot = closure([...new Set([...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.m?js)"/g)].map((m) => m[1]))]);
const studioChunk = all.find((name) => report[name].modules.includes("src/entry/studio.tsx"));
const studio = closure([studioChunk]);
const result = { scripts: all.length, all: sizes(all), boot: { files: boot.length, ...sizes(boot) }, studio: { files: studio.length, ...sizes(studio) } };

if (process.argv.includes("--json")) console.log(JSON.stringify(result));
else {
  const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
  const line = (label, files, s) => `${label}: ${files} scripts, ${kb(s.raw)} raw, ${kb(s.gzip)} compressed`;
  console.log(line("all", result.scripts, result.all));
  console.log(line("boot (before the first paint)", result.boot.files, result.boot));
  console.log(line("studio (before it opens)", result.studio.files, result.studio));
}
