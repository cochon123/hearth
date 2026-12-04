// Writes the table of docs/test-tiers.md from the list in vitest.tiers.mts and the times of a full run.
//   pnpm exec vitest run --reporter=json --outputFile=/tmp/full.json   (or: pnpm test:full -- --reporter=json --outputFile=...)
//   node --experimental-strip-types scripts/test-tiers-table.mjs /tmp/full.json
// The time of a file is its own, in seconds, in that run.
import { globSync, readFileSync, writeFileSync } from "node:fs";
import { FULL_ONLY } from "../vitest.tiers.mts";

const report = JSON.parse(readFileSync(process.argv[2], "utf8"));
const seconds = new Map();
for (const result of report.testResults) {
  const at = result.name.indexOf("/packages/") >= 0 || result.name.indexOf("/src/") >= 0 || result.name.indexOf("/tools/") >= 0 ? result.name : result.name;
  seconds.set(at, (result.endTime - result.startTime) / 1000);
}
const timeOf = (file) => {
  for (const [name, s] of seconds) if (name.endsWith(`/${file}`)) return s;
  return null;
};
const rows = [];
for (const [glob, kind, covered] of FULL_ONLY) {
  for (const file of globSync(glob).sort()) rows.push({ file, time: timeOf(file), kind, covered });
}
rows.sort((a, b) => (b.time ?? -1) - (a.time ?? -1));
const total = rows.reduce((n, r) => n + (r.time ?? 0), 0);
const table = [
  "| file | time | why it moved | what in the everyday tier still covers the area |",
  "|---|---:|---|---|",
  ...rows.map((r) => `| \`${r.file}\` | ${r.time === null ? "-" : `${r.time.toFixed(1)} s`} | ${r.kind} | ${r.covered} |`),
  "",
  `${rows.length} files, ${total.toFixed(0)} s of file time in all.`,
].join("\n");
const path = "docs/test-tiers.md";
const doc = readFileSync(path, "utf8");
const start = "<!-- tiers:start -->", end = "<!-- tiers:end -->";
writeFileSync(path, doc.slice(0, doc.indexOf(start) + start.length) + "\n" + table + "\n" + doc.slice(doc.indexOf(end)));
console.log(`${rows.length} files written to ${path}`);
