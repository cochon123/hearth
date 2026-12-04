/**
 * The only-shrinks allow-list of the step 6 rules (docs/rebuild/step6-layouts.md, sections 2.3 and 3.1).
 *
 * A rule that finds something it would refuse asks the ratchet first. The allow-list (`eslint-rules/allowlists/<rule>.json`) records what was there when the rule was switched on: for each file, the
 * fingerprints of what the rule found (a hash of the text, its spaces folded) and how many times. What is on the list passes, as many times as that file lists it and no more. Anything else fails:
 * a new text, the same text once more, a text that took an old one's place in the same file, or one moved to another file.
 *
 * The list also says whether its rule is on (`"state": "on"`): a rule whose list is off reports nothing, so a slice can merge a rule before it switches it on over the tree, and switching it on is a
 * change to the list, never to `eslint.config.mjs`. Once a list is on, it only shrinks: `node scripts/ratchet.mjs check` compares it with the same list on the base branch and fails on any fingerprint
 * added or count raised; `node scripts/ratchet.mjs record <rule>` writes it from the tree (when the rule is switched on, and to drop what is gone).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ALLOWLIST_DIR = path.join(REPO, "eslint-rules", "allowlists");

/** The fingerprint of a text: its spaces folded, hashed, cut to 16 hex characters. */
export function fingerprint(text) {
  return crypto.createHash("sha256").update(String(text).replace(/\s+/g, " ").trim()).digest("hex").slice(0, 16);
}

export function emptyAllowlist(rule) {
  return { rule, state: "off", files: {} };
}

const lists = new Map();

/** The allow-list of `rule`, read once per process (a missing list is an empty one that is off). */
export function loadAllowlist(rule, dir = ALLOWLIST_DIR) {
  const file = path.join(dir, `${rule}.json`);
  if (!lists.has(file)) lists.set(file, fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : emptyAllowlist(rule));
  return lists.get(file);
}

/** Read the lists again (a test that writes one). */
export function forgetAllowlists() {
  lists.clear();
}

const recordings = new Map();

/** `scripts/ratchet.mjs record`: from now on every text `rule` asks about is counted into a new list instead of being judged. */
export function startRecording(rule) {
  recordings.set(rule, { rule, state: "on", files: {} });
}

/** The list counted since `startRecording`, written the one way lists are written. */
export function takeRecording(rule) {
  const recorded = recordings.get(rule) ?? { rule, state: "on", files: {} };
  recordings.delete(rule);
  return canonical(recorded);
}

/**
 * The ratchet for one file in one lint run. `on` says whether the rule judges anything at all; `allows(text)` says whether this occurrence of `text` is on the list, counting the ones the file has
 * already had.
 */
export function ratchetFor(rule, filename, { dir = ALLOWLIST_DIR, root = REPO } = {}) {
  const file = path.relative(root, filename).split(path.sep).join("/");
  const recording = recordings.get(rule);
  const list = loadAllowlist(rule, dir);
  const allowed = list.files?.[file] ?? {};
  const seen = new Map();
  return {
    file,
    on: Boolean(recording) || list.state === "on",
    allows(text) {
      const print = fingerprint(text);
      if (recording) {
        const counts = (recording.files[file] ??= {});
        counts[print] = (counts[print] ?? 0) + 1;
        return true;
      }
      const n = (seen.get(print) ?? 0) + 1;
      seen.set(print, n);
      return n <= (allowed[print] ?? 0);
    },
  };
}

/** Files and fingerprints sorted, zero counts and empty files dropped: one way to write a list, so that its diff shows only what changed. */
export function canonical(list) {
  const files = {};
  for (const file of Object.keys(list.files ?? {}).sort()) {
    const counts = list.files[file];
    const prints = Object.keys(counts).filter((print) => counts[print] > 0).sort();
    if (prints.length) files[file] = Object.fromEntries(prints.map((print) => [print, counts[print]]));
  }
  return { rule: list.rule, state: list.state === "on" ? "on" : "off", files };
}

/** What `now` allows that `base` did not: fingerprints added and counts raised, by file. Empty when the list only shrank. */
export function grownSince(base, now) {
  const grown = [];
  for (const [file, counts] of Object.entries(now.files ?? {})) {
    for (const [print, n] of Object.entries(counts)) {
      const was = base.files?.[file]?.[print] ?? 0;
      if (n > was) grown.push({ file, fingerprint: print, was, now: n });
    }
  }
  return grown;
}
