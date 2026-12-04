#!/usr/bin/env node
/**
 * The allow-lists of the step 6 rules (`eslint-rules/ratchet.mjs`; docs/rebuild/step6-layouts.md, section 3.1).
 *
 *   node scripts/ratchet.mjs check [--base <ref>]    every list against the same list on the base (the merge base with github/main unless given): a list that is on must not have grown
 *   node scripts/ratchet.mjs record <rule>           writes eslint-rules/allowlists/<rule>.json from the tree, switched on: what the rule finds today, file by file
 *
 * `check` passes a list that is off on the base (its slice is switching it on in this branch: the PR shows the list whole), and fails a list that was on and gained a fingerprint or a count, that
 * was switched off again, or that was deleted. It runs in CI beside the lint (`.github/workflows/agent.yml`).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ALLOWLIST_DIR, canonical, grownSince, REPO, startRecording, takeRecording } from "../eslint-rules/ratchet.mjs";

const [command, ...rest] = process.argv.slice(2);
const git = (...args) => execFileSync("git", args, { cwd: REPO, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function baseRef() {
  const i = rest.indexOf("--base");
  if (i >= 0 && rest[i + 1]) return rest[i + 1];
  // the owner's checkouts call GitHub `github`; a CI checkout calls it `origin`
  for (const main of ["github/main", "origin/main"]) {
    try {
      return git("merge-base", "HEAD", main);
    } catch {
      /* not this name */
    }
  }
  console.error("ratchet: no main branch to compare with (github/main or origin/main); fetch it, or name one with --base <ref>");
  process.exit(2);
}

/** The lists on the base, by rule. */
function listsAt(ref) {
  try {
    return git("ls-tree", "--name-only", ref, "eslint-rules/allowlists/").split("\n").filter((f) => f.endsWith(".json")).map((f) => path.basename(f, ".json"));
  } catch {
    return [];
  }
}

function listAt(ref, rule) {
  try {
    return JSON.parse(git("show", `${ref}:eslint-rules/allowlists/${rule}.json`));
  } catch {
    return null;
  }
}

if (command === "check") {
  const base = baseRef();
  let failed = false;
  for (const rule of listsAt(base)) {
    if (fs.existsSync(path.join(ALLOWLIST_DIR, `${rule}.json`))) continue;
    if (listAt(base, rule)?.state === "on") {
      console.log(`${rule}: was on at ${base.slice(0, 8)} and its list is gone; a rule that is on keeps its list`);
      failed = true;
    }
  }
  for (const name of fs.readdirSync(ALLOWLIST_DIR).filter((f) => f.endsWith(".json")).sort()) {
    const rule = name.replace(/\.json$/, "");
    const now = JSON.parse(fs.readFileSync(path.join(ALLOWLIST_DIR, name), "utf8"));
    const was = listAt(base, rule);
    const written = `${JSON.stringify(canonical(now), null, 2)}\n`;
    if (fs.readFileSync(path.join(ALLOWLIST_DIR, name), "utf8") !== written) {
      console.log(`${rule}: not written the one way lists are written (node scripts/ratchet.mjs record ${rule} writes it so)`);
      failed = true;
    }
    if (!was || was.state !== "on") {
      console.log(`${rule}: ${now.state === "on" ? "switched on in this branch" : "off"}${was ? "" : " (new)"}; ${Object.keys(now.files ?? {}).length} files listed`);
      continue;
    }
    if (now.state !== "on") {
      console.log(`${rule}: was on at ${base.slice(0, 8)} and is off now; a rule that is on stays on`);
      failed = true;
      continue;
    }
    const grown = grownSince(was, now);
    if (grown.length) {
      failed = true;
      console.log(`${rule}: the list grew since ${base.slice(0, 8)}; it may only shrink:`);
      for (const g of grown) console.log(`  ${g.file} ${g.fingerprint}: ${g.was} -> ${g.now}`);
    } else {
      console.log(`${rule}: on; nothing added since ${base.slice(0, 8)}`);
    }
  }
  process.exit(failed ? 1 : 0);
} else if (command === "record" && rest[0]) {
  const rule = rest[0];
  const { ESLint } = await import("eslint");
  startRecording(rule);
  const eslint = new ESLint({ cwd: REPO, overrideConfig: { rules: { [`hearth/${rule}`]: "error" } } });
  await eslint.lintFiles(["src", "desktop"]);
  const list = takeRecording(rule);
  fs.writeFileSync(path.join(ALLOWLIST_DIR, `${rule}.json`), `${JSON.stringify(list, null, 2)}\n`);
  const count = Object.values(list.files).reduce((n, counts) => n + Object.values(counts).reduce((a, b) => a + b, 0), 0);
  console.log(`${rule}: ${count} found in ${Object.keys(list.files).length} files, written to eslint-rules/allowlists/${rule}.json (on)`);
} else {
  console.error("usage: node scripts/ratchet.mjs check [--base <ref>] | record <rule>");
  process.exit(2);
}
