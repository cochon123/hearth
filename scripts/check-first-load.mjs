#!/usr/bin/env node
// What the first load holds, proved from the build (dist/studio-report.json, written by the build): run after `vite build`, fails when something that has to wait is in the first load.
//
//   boot     everything index.html asks for: only the bootstrap. It must hold no studio code, so the browser has nothing to fetch before it can paint the shell index.html carries.
//   studio   the static imports of the studio page, which the bootstrap loads after two frames: what must arrive before the studio opens. It must not hold the chat's text editor, its
//            timeline, the markdown renderer, the compiler or the plan check, the walkthrough or 3D renderer: those load after the studio is on screen, or when asked for.
//   words    (docs/rebuild/step6-layouts.md, 2.3) the tables are compiled at build time, so no message parser is in the build at all, nor a source table. The first load holds the formatter and the
//            words of the first screen (the frame's, the formats', the finding titles and catalogue labels the engine and the walkthrough's labels read there), within WORDS_BUDGET; the
//            ledger's and the AI feedback's words load with the screens that use them.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const report = JSON.parse(fs.readFileSync(path.join(root, "dist/studio-report.json"), "utf8"));
const html = fs.readFileSync(path.join(root, "dist/studio/index.html"), "utf8");

const closure = (starts) => {
  const seen = new Set();
  const walk = (name) => { if (seen.has(name) || !report[name]) return; seen.add(name); report[name].imports.forEach(walk); };
  starts.forEach(walk);
  return [...seen];
};
const modulesOf = (chunks) => chunks.flatMap((c) => report[c].modules);
const kb = (chunks) => Math.round(chunks.reduce((t, c) => t + report[c].bytes, 0) / 1024);

const bootRefs = [...new Set([...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.m?js)"/g)].map((m) => m[1]))];
const boot = closure(bootRefs);
const studioChunk = Object.keys(report).find((name) => report[name].modules.includes("src/entry/studio.tsx"));
if (!studioChunk) throw new Error("The build has no studio page.");
const studio = closure([studioChunk]);

const problems = [];
const bootAllowed = /^(index\.html|src\/entry\/boot\.ts|src\/studio-server\/pages\.ts|\0.*|.*vite\/.*preload.*|.*preload-helper.*)$/;
for (const m of modulesOf(boot)) if (!bootAllowed.test(m)) problems.push(`boot: ${m} is in what index.html loads`);

const WAITS = [
  [/node_modules\/.*(?:\/lexical\/|\/@lexical\/)/, "the chat's text editor (Lexical)"],
  [/node_modules\/.*\/@legendapp\/list\//, "the chat's virtualized timeline"],
  [/node_modules\/.*\/(?:react-markdown|remark[-\w]*|rehype[-\w]*|micromark[-\w]*|mdast[-\w]*|hast[-\w]*|unified|lowlight|highlight\.js)\//, "the markdown renderer"],
  [/^packages\/compiler\//, "the compiler"],
  [/^packages\/checks\//, "the plan check"],
  [/node_modules\/.*\/(?:three|@react-three\/[\w-]+|postprocessing)\//, "the 3D renderer"],
  [/^src\/explore\/render\//, "the walkthrough renderer"],
  [/^packages\/words\/src\/compiled\/[^/]+\/(?!(?:shell|formats|findings|catalogue)\.ts$)/, "the words of later screens (the ledger's, the AI feedback's, the chat's, the walkthrough's and 3D's)"],
];
const found = new Map();
for (const m of modulesOf(studio)) for (const [pattern, what] of WAITS) if (pattern.test(m)) found.set(what, [...(found.get(what) ?? []), m]);
for (const [what, list] of found) problems.push(`studio: ${what} is in the first load (${list[0]}${list.length > 1 ? ` and ${list.length - 1} more` : ""})`);

// the words: never the parser or a source table, anywhere in the build; in the first load, within budget (bytes of the modules as rendered, before minifying)
// The first load holds the words of the screens it holds (the frame, the menus, the plan check, settings and the first run); the chat's, the walkthrough's and 3D's load with their screens.
const WORDS_BUDGET = { all: 88 * 1024, runtime: 20 * 1024 };
const isWords = (m) => /^packages\/words\/|node_modules\/.*\/@lingui\/core\//.test(m);
const isWordsRuntime = (m) => /node_modules\/.*\/@lingui\/core\/|^packages\/words\/src\/(?:index|runtime|format|pseudo)\.ts$/.test(m);
for (const m of modulesOf(Object.keys(report))) {
  if (/node_modules\/.*\/(?:@lingui\/message-utils|@messageformat)\//.test(m)) problems.push(`build: the message parser (${m}) is in the build; the tables are compiled at build time`);
  if (/^packages\/words\/(?:src\/(?:en|fr-CA|compile)|scripts)\b/.test(m)) problems.push(`build: ${m} is in the build; the studio reads the compiled tables only`);
}
const bytesOf = (chunks, which) => chunks.reduce((t, c) => t + Object.entries(report[c].moduleBytes ?? {}).filter(([m]) => which(m)).reduce((n, [, b]) => n + b, 0), 0);
const words = { all: bytesOf(studio, isWords), runtime: bytesOf(studio, isWordsRuntime) };
if (words.all > WORDS_BUDGET.all) problems.push(`studio: the words in the first load are ${Math.round(words.all / 1024)} KB, over their budget of ${WORDS_BUDGET.all / 1024} KB`);
if (words.runtime > WORDS_BUDGET.runtime) problems.push(`studio: the words' formatter is ${Math.round(words.runtime / 1024)} KB, over its budget of ${WORDS_BUDGET.runtime / 1024} KB`);

console.log(`First load: boot ${boot.length} file, ${kb(boot)} KB (${modulesOf(boot).length} modules, all bootstrap); studio ${studio.length} files, ${kb(studio)} KB (${modulesOf(studio).length} modules).`);
console.log(`Not in the first load: ${WAITS.map(([, what]) => what).join(", ")}.`);
console.log(`Words in the first load: ${Math.round(words.all / 1024)} KB of ${WORDS_BUDGET.all / 1024} KB, the formatter ${Math.round(words.runtime / 1024)} KB of ${WORDS_BUDGET.runtime / 1024} KB; no message parser in the build.`);
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
