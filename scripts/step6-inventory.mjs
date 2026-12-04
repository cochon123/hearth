#!/usr/bin/env node
/**
 * The counts in section 1 of docs/rebuild/step6-layouts.md, measured again on the current tree. Read-only: it writes nothing.
 *
 *   node scripts/step6-inventory.mjs                 # every count, with what it measures
 *   node scripts/step6-inventory.mjs --list mode     # and the places behind one of them: mode, platform, words, kit
 *
 * It needs the TypeScript compiler for the words count. It is taken from this repository's node_modules; in a worktree without
 * them, point at another copy: HEARTH_TYPESCRIPT=/path/to/node_modules/typescript node scripts/step6-inventory.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const listing = process.argv.includes("--list") ? process.argv[process.argv.indexOf("--list") + 1] : null;
if (listing && !["mode", "platform", "words", "kit"].includes(listing)) {
  console.error(`unknown list "${listing}": mode, platform, words or kit`);
  process.exit(2);
}

const TEST = /(\.test\.|__tests__|__golden__|__fixtures__|\.fixtures\.|fixtures\.ts$)/;
function walk(dir, keep, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules") walk(p, keep, out); }
    else if (keep(p)) out.push(p);
  }
  return out;
}
const rel = (p) => path.relative(ROOT, p);
const source = (dirs) => dirs.flatMap((d) => walk(path.join(ROOT, d), (p) => /\.(ts|tsx|mts)$/.test(p) && !/\.d\.ts$/.test(p) && !TEST.test(p)));
const read = (p) => fs.readFileSync(p, "utf8");
const lines = (p) => read(p).split("\n");

/** Every line of these files matching `re`, as `file:line text`. */
function grep(files, re, skip = null) {
  const hits = [];
  for (const f of files) lines(f).forEach((l, i) => { if (re.test(l) && !(skip && skip.test(l))) hits.push({ file: rel(f), line: i + 1, text: l.trim() }); });
  return hits;
}
/** Every occurrence (not line) of `re` (global) in these files. */
function occurrences(files, re, skip = null) {
  const hits = [];
  for (const f of files) lines(f).forEach((l, i) => { if (!(skip && skip.test(l))) hits.push(...Array.from(l.matchAll(re), () => ({ file: rel(f), line: i + 1, text: l.trim() }))); });
  return hits;
}
const fileCount = (hits) => new Set(hits.map((h) => h.file)).size;
function show(title, what, hits, key) {
  console.log(`\n${title}: ${hits.length} in ${fileCount(hits)} files`);
  console.log(`  measures: ${what}`);
  if (listing === key) for (const h of hits) console.log(`    ${h.file}:${h.line}  ${h.text.slice(0, 140)}`);
}

const SRC = source(["src"]);

// ---------------------------------------------------------------- 1.2 Simple and Architect
console.log("== 1.2 Where the studio decides between Simple and Architect");
const modeReads = grep(SRC, /useExperienceStore\(\(?\w+\)? => [^;]*\.mode\b|useExperienceStore\.getState\(\)\.mode\b|\binput\.mode !== "beginner"|set\(\{ mode, chatRevealed: mode ===|selected=\{mode === "(architect|beginner)"\}|\{mode === "architect" \? "Architect" : "Simple"\}/);
show("reads of the experience mode", "lines outside tests that read the mode from the experience store, plus the onboarding chooser, its rule and the store's own setMode. The plan groups them by hand into 24 decisions (table 1.2): a decision is one thing the mode changes, and one may span several lines.", modeReads, "mode");
const downstream = [
  ...grep(source(["src/editor/shell"]), /architect: true|options\.simple && item\.architect/).filter((h) => h.file.endsWith("keybindings.ts")),
  ...grep(source(["src/systems"]), /if \(!opts\.simple\)/),
  ...grep(source(["src/three"]), /export function viewLimits\(.*simple/),
  ...grep(source(["src/editor/chat/timeline"]), /simple \? simplifyRows|!handlers\.simple/),
  ...grep(source(["src/editor/panels"]), /export function IssuesStrip\(\{ compact|const ARCHITECT_ONLY_GAPS/),
];
show("flags passed down from those reads", "places that receive a mode-derived flag (simple, compact, the shortcuts' `architect: true`) and decide something with it: the four Architect shortcuts and their filter, the layers left out, the 3D view's limits, the plain timeline rows, the capacity switch, IssuesStrip's `compact` prop (one item, 12 branches inside) and ARCHITECT_ONLY_GAPS. 24 + these = the plan's decision count.", downstream, "mode");
const compactBranches = grep(source(["src/editor/panels"]), /\bcompact\b/).filter((h) => h.file.endsWith("IssuesStrip.tsx") && !/^\s*\*|export function|data-hearth-issues-compact/.test(h.text));
console.log(`  (IssuesStrip.tsx lines that branch on compact: ${compactBranches.length})`);
const modeTests = walk(path.join(ROOT, "src"), (p) => /\.test\.tsx?$/.test(p)).filter((p) => /setMode\(|mode: "(architect|beginner)"/.test(read(p)));
console.log(`  test files that set the mode: ${modeTests.length}`);

// ---------------------------------------------------------------- 1.3 desktop and browser
console.log("\n== 1.3 Where the studio decides between desktop and browser");
const defs = /export function (getHearthDesktop|getDesktopPhase2|getDesktopPlatform|touchpadPinchArrives)/;
// a place is a line: one line that names the bridge twice (a cast and a read) is one place
const bridgeCalls = grep(SRC, /getHearthDesktop\(\)/, defs);
show("getHearthDesktop() calls", "lines that call the accessor returning the desktop bridge or undefined (its definition excluded)", bridgeCalls, "platform");
const otherUses = grep(SRC.filter((f) => !f.endsWith("src/desktop/bridge.ts")), /\bhearthDesktop\b/);
show("other uses of hearthDesktop", "lines that read window.hearthDesktop directly or write the data-hearth-desktop attribute, outside the bridge's own type file", otherUses, "platform");
const shim = grep(SRC, /getDesktopPhase2\(\)/, defs);
show("the cast shim", "lines that call getDesktopPhase2(), which re-types two bridge members with a cast", shim, "platform");
const platformReads = grep(SRC, /\b(getDesktopPlatform|touchpadPinchArrives)\(\)/, defs);
show("platform and touchpad reads", "lines that ask which operating system the desktop app runs on, or whether a touchpad pinch reaches the window", platformReads, "platform");
const allPlatform = [...bridgeCalls, ...otherUses, ...shim, ...platformReads];
console.log(`\n  together: ${allPlatform.length} places in ${fileCount(allPlatform)} files (the plan's count; attribute writes included)`);
const bridgeMembers = (() => {
  const t = read(path.join(ROOT, "src/desktop/bridge.ts"));
  const body = t.slice(t.indexOf("export interface HearthDesktopBridge"), t.indexOf("declare global"));
  return (body.match(/^\s{2}\w+\??[(:]/gm) ?? []).length;
})();
console.log(`  members of HearthDesktopBridge: ${bridgeMembers}`);
const desktopTests = walk(path.join(ROOT, "src"), (p) => /\.test\.tsx?$/.test(p)).concat(walk(path.join(ROOT, "desktop"), (p) => /\.test\.tsx?$/.test(p))).filter((p) => /experience\/desktop|hearthDesktop|getHearthDesktop/.test(read(p)));
console.log(`  test files that stub the desktop: ${desktopTests.length}`);

// ---------------------------------------------------------------- 1.4 words
console.log("\n== 1.4 Where the sentences come from");
let ts;
try { ts = require(process.env.HEARTH_TYPESCRIPT || "typescript"); } catch { ts = null; }
if (!ts) {
  console.log("  (skipped: no TypeScript compiler found; set HEARTH_TYPESCRIPT)");
} else {
  const AREA = [
    [/^packages\/engine\/src\/agent\/(tools|skills)\/|^src\/agent\/prompt|^packages\/engine\/src\/ai\/|^packages\/language\/src\/(tools|prelude|doc|usual)/, "the AI's own words: prompt, tools, skills, guidance"],
    [/^packages\/language\/src\/feedback|^packages\/engine\/src\/agent\/executor\/|^src\/service\//, "AI feedback and the service's notes"],
    [/^packages\/rules\/src\/(words|left-out)\./, "ledger words (rules/words.ts, left-out.ts)"],
    [/^packages\/rules\//, "ledger records, scoreboard, defect reports"],
    [/^packages\/checks\//, "checks (findings)"],
    [/^packages\/engine\/src\/core\/validation\/catalog\./, "engine finding catalogue"],
    [/^packages\/engine\/src\/(core|systems)\//, "engine core and systems, other"],
    [/^packages\/(model|compiler|quantities|scene|look)\//, "model, compiler, readers"],
    [/^packages\//, "other packages (ai-loop, bench)"],
    [/^src\/agent\//, "AI host and client: status, errors"],
    [/^src\/(export|delivery)\//, "drawings and exports"],
    [/^src\/(cli|studio-server)\//, "CLI and studio server"],
    [/^desktop\/|^src\/desktop\//, "desktop main"],
    [/^src\/explore\//, "UI: walkthrough"],
    [/^src\/systems\//, "UI: system screens"],
    [/^src\/(editor|three|components|entry|lib|library|shell|platform)\//, "UI: shell, chat, plan, 3D, settings"],
  ];
  const areaOf = (r) => (AREA.find(([re]) => re.test(r)) ?? [null, "other"])[1];
  const SKIP = /(\/qa\/|\/perf\/|\/bench\/|\/_generated\/|practice-recording|\/rehearsal\/)/;
  const ATTRS = new Set(["aria-label", "aria-description", "aria-valuetext", "aria-roledescription", "title", "placeholder", "alt", "label", "description", "hint"]);
  const CLASSY = /(^|\s)(flex|grid|inline-|px-|py-|p-\d|m[xytrbl]?-|text-|bg-|rounded|border|items-|justify-|gap-|w-|h-|size-|absolute|relative|fixed|hidden|opacity-|shadow|ring-|hover:|focus|dark:|data-|aria-|group|pointer-|transition|duration|ease|translate|z-\d|top-|left-|right-|bottom-|overflow|truncate|font-|leading-|tracking-|select-|cursor-|sr-only|max-|min-|shrink|grow|backdrop|outline|space-|divide-|whitespace|col-|row-|order-|sm:|md:|lg:|@)/;
  const NOISE = /^(use client)$|color-mix\(|var\(--|^\s*[a-z]+( [a-z0-9-]+){3,}$/;
  const looks = (s) => {
    const t = s.trim();
    if (t.length < 3 || !/[A-Za-z]/.test(t) || CLASSY.test(t) || NOISE.test(t)) return false;
    if (/^(https?:|\.{0,2}\/|@\/|[a-z]+:\/\/)/.test(t)) return false;
    if (/^[a-z0-9_.:/#@-]+$/i.test(t) && !/\s/.test(t)) return /^[A-Z][a-z]+$/.test(t) ? "word" : false;
    if (/[{};=<>]|=>|\(\)|\$\{/.test(t) && !/[.!?]$/.test(t)) return false;
    const words = t.split(/\s+/).filter((w) => /[A-Za-z]{2,}/.test(w));
    if (words.length < 2) return /^[A-Z][a-z]+/.test(t) ? "word" : false;
    return "sentence";
  };
  const files = source(["src", "packages", "desktop"]).filter((f) => !SKIP.test(f));
  const by = new Map();
  for (const file of files) {
    const r = rel(file);
    const area = areaOf(r);
    const row = by.get(area) ?? { literals: 0, jsx: 0, words: 0, files: new Set() };
    by.set(area, row);
    const sf = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const hit = (node, text, jsx) => {
      row.literals++; if (jsx) row.jsx++; row.files.add(r);
      if (listing === "words") console.log(`    ${r}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}  ${text.trim().replace(/\s+/g, " ").slice(0, 110)}`);
    };
    const visit = (node) => {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
      if (ts.isCallExpression(node)) {
        const callee = node.expression.getText(sf);
        if (/^(console\.|require$|import$)/.test(callee) || /\b(querySelector|getAttribute|setAttribute|closest|getElementById|addEventListener|startsWith|endsWith|includes|split|replace|match|test)$/.test(callee)) return;
      }
      if (ts.isJsxText(node)) { if (looks(node.text)) hit(node, node.text, true); return; }
      if (ts.isJsxAttribute(node)) {
        const name = node.name.getText(sf);
        if (/^(className|key|id|href|type|role|src)$/.test(name) || name.startsWith("data-")) return;
        if (node.initializer && ts.isStringLiteral(node.initializer)) { if (ATTRS.has(name) && looks(node.initializer.text)) hit(node, node.initializer.text, true); return; }
      }
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
        const k = looks(node.text);
        const p = node.parent;
        if (k && !(ts.isLiteralTypeNode(p) || (ts.isPropertyAssignment(p) && p.name === node) || ts.isCaseClause(p) || ts.isElementAccessExpression(p) || (ts.isBinaryExpression(p) && /===|!==|==|!=/.test(p.operatorToken.getText(sf))))) {
          if (k === "word") row.words++; else hit(node, node.text, false);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  console.log("  measures: string and template literals of two words or more, JSX text with a letter, and literals in aria-label, aria-description, aria-valuetext, title, placeholder, alt and label, in every file outside tests, fixtures, studies and benches. Class lists, CSS values, paths, identifiers and lowercase search-keyword lists are left out. Single capitalised words are counted apart. It counts literals, not sentences: a finding glued from four pieces counts four; and it counts words a person reads, the AI reads, or a developer reads (reports, logs) alike, which the area separates.");
  let total = 0;
  for (const [area, row] of [...by].sort((a, b) => b[1].literals - a[1].literals)) {
    total += row.literals;
    console.log(`  ${String(row.literals).padStart(5)} literals (${String(row.jsx).padStart(3)} in JSX) in ${String(row.files.size).padStart(3)} files, ${String(row.words).padStart(3)} single words   ${area}`);
  }
  console.log(`  ${String(total).padStart(5)} in all`);
}

// codes that already exist
const catalogue = read(path.join(ROOT, "packages/engine/src/core/validation/catalog.ts"));
console.log(`\n  finding catalogue codes (d(...) entries in validation/catalog.ts): ${(catalogue.match(/^\s+d\(/gm) ?? []).length}`);
const reasons = read(path.join(ROOT, "packages/model/src/reasons.ts"));
const reasonBody = reasons.slice(reasons.indexOf("REASON_CODES = ["), reasons.indexOf("] as const"));
console.log(`  transaction rejection codes (REASON_CODES in model/reasons.ts): ${(reasonBody.match(/^\s+"[a-z-]+\.[a-z0-9.-]+",/gm) ?? []).length}`);
const kinds = read(path.join(ROOT, "packages/rules/src/kinds.ts"));
console.log(`  obligation kinds (rules/kinds.ts): ${(kinds.match(/^\s+"[a-z-]+\.[a-z0-9.-]+": (IMPLEMENTED|MISSING)/gm) ?? []).length}`);
console.log(`  readiness codes (code: "..." in core/readiness/readiness.ts): ${(read(path.join(ROOT, "packages/engine/src/core/readiness/readiness.ts")).match(/code: "/g) ?? []).length}`);
const findingSources = source(["packages/checks/src", "packages/engine/src/core", "packages/engine/src/systems"]);
console.log(`  "message:" producers in checks and the engine's core and systems (where a finding's free sentence is written): ${grep(findingSources, /\bmessage:/).length}`);
if (ts) {
  let literal = 0, coded = 0, pieced = 0;
  for (const f of source(["packages/engine/src", "packages/checks/src", "src"])) {
    const sf = ts.createSourceFile(f, read(f), ts.ScriptTarget.Latest, true, f.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (n) => {
      if (ts.isObjectLiteralExpression(n)) {
        const names = n.properties.map((p) => (p.name ? p.name.getText(sf) : ""));
        if (names.includes("message") && (names.includes("severity") || names.includes("systemId") || names.includes("elementIds"))) {
          literal++;
          if (names.includes("code")) coded++;
          const m = n.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText(sf) === "message");
          if (m && (ts.isTemplateExpression(m.initializer) || ts.isBinaryExpression(m.initializer) || ts.isCallExpression(m.initializer))) pieced++;
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  console.log(`  finding literals (objects with message and severity, systemId or elementIds): ${literal}; with a code: ${coded}; message built from pieces: ${pieced}`);
}
const enUs = grep(source(["src", "packages"]), /en-US|toLocaleString\(\)|toLocaleString\("en/);
console.log(`  number and date formatting pinned to en-US or to no locale: ${enUs.length} lines in ${fileCount(enUs)} files`);
const describedBy = grep(source(["src"]), /aria-(description|valuetext|roledescription)=/);
console.log(`  accessible descriptions and values written in place (aria-description, aria-valuetext, aria-roledescription): ${describedBy.length}`);
const nativeDialogs = grep(source(["desktop"]), /dialog\.(showErrorBox|showMessageBox|showOpenDialog|showSaveDialog)\(/);
console.log(`  native dialogs opened by the desktop's main process: ${nativeDialogs.length} in ${fileCount(nativeDialogs)} files`);

// ---------------------------------------------------------------- 1.5 the design kit
console.log("\n== 1.5 The design kit");
const NOT_UI = (h) => !h.file.startsWith("src/components/ui/");
const rawButtons = occurrences(SRC.filter((f) => f.endsWith(".tsx")), /<button\b/g).filter(NOT_UI);
show("raw <button> elements", "<button> written outside src/components/ui, so styled on their own instead of by Button", rawButtons, "kit");
for (const c of ["button", "dialog", "panel", "sheet", "toggle", "choice-card"]) {
  const users = SRC.filter((f) => !rel(f).startsWith("src/components/ui/") && read(f).includes(`@/components/ui/${c}"`));
  console.log(`  files that use components/ui/${c}: ${users.length}`);
}
for (const t of ["GLASS", "GLASS_CARD", "ICON_BUTTON", "CAPTION", "HudSlider", "HudSwitch", "HudChoice"]) {
  const users = SRC.filter((f) => !/hud-styles\.ts$|primitives\.tsx$/.test(f) && new RegExp(`\\b${t}\\b`).test(read(f)));
  console.log(`  files that use the walkthrough's ${t}: ${users.length}`);
}
const arbitrary = SRC.filter((f) => f.endsWith(".tsx")).reduce((n, f) => n + (read(f).match(/[a-z-]+-\[[^\] "]+\]/g) ?? []).length, 0);
console.log(`  arbitrary-value classes in .tsx (text-[11px], pl-[76px], ...): ${arbitrary}`);
const tokens = (read(path.join(ROOT, "src/app/globals.css")).match(/^\s*--[\w-]+:/gm) ?? []).length;
console.log(`  custom properties in src/app/globals.css: ${tokens}`);

// ---------------------------------------------------------------- 2.5 the editor store
console.log("\n== 2.5 The editor store");
console.log(`  src/editor/store.ts: ${lines(path.join(ROOT, "src/editor/store.ts")).length} lines`);
console.log(`  files outside tests that use useEditorStore: ${SRC.filter((f) => /\buseEditorStore\b/.test(read(f)) && !f.endsWith("src/editor/store.ts")).length}`);
console.log(`  useEditorStore.getState() calls outside tests: ${occurrences(SRC, /useEditorStore\.getState\(\)/g).length}`);
