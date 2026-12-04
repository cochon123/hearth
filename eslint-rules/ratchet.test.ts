import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ESLint, Linter, type Rule } from "eslint";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ALLOWLIST_DIR, canonical, fingerprint, forgetAllowlists, grownSince, ratchetFor, REPO, startRecording, takeRecording } from "./ratchet.mjs";
import { step6Rules } from "./step6.mjs";

let root = "";
let dir = "";

/** A rule that refuses every string literal its allow-list does not list: the ratchet's whole job, on the smallest rule there is. */
const toy: Rule.RuleModule = {
  meta: { type: "problem", schema: [], messages: { refused: "refused: {{text}}" } },
  create(context) {
    const ratchet = ratchetFor("toy", context.filename, { dir, root });
    if (!ratchet.on) return {};
    return {
      Literal(node) {
        if (typeof node.value === "string" && !ratchet.allows(node.value)) context.report({ node, messageId: "refused", data: { text: node.value } });
      },
    };
  },
};

/** The texts refused in `code`, linted as `file` of the pretend repository. */
function refused(code: string, file = "src/a.js"): string[] {
  const linter = new Linter({ cwd: root, configType: "flat" });
  const messages = linter.verify(
    code,
    [{ files: ["**/*.js"], languageOptions: { ecmaVersion: "latest", sourceType: "module" }, plugins: { t: { rules: { toy } } }, rules: { "t/toy": "error" } }],
    { filename: path.join(root, file) },
  );
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.map((m) => m.message.replace(/^refused: /, ""));
}

function writeList(list: { state: string; files: Record<string, Record<string, number>> }) {
  fs.writeFileSync(path.join(dir, "toy.json"), JSON.stringify({ rule: "toy", ...list }));
  forgetAllowlists();
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-ratchet-"));
  dir = path.join(root, "allowlists");
  fs.mkdirSync(dir);
  forgetAllowlists();
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  forgetAllowlists();
});

describe("the ratchet", () => {
  it("judges nothing while its list is off, or missing", () => {
    expect(refused('const a = "Hello there";')).toEqual([]);
    writeList({ state: "off", files: {} });
    expect(refused('const a = "Hello there";')).toEqual([]);
  });

  it("passes what the list holds, as many times as the file lists it and no more", () => {
    writeList({ state: "on", files: { "src/a.js": { [fingerprint("Hello there")]: 1 } } });
    expect(refused('const a = "Hello there";')).toEqual([]);
    expect(refused('const a = "Hello there"; const b = "Hello there";')).toEqual(["Hello there"]);
  });

  it("fails a new text that took an old one's place in the same file, though the file's count is the same", () => {
    writeList({ state: "on", files: { "src/a.js": { [fingerprint("Old words")]: 1 } } });
    expect(refused('const a = "New words";')).toEqual(["New words"]);
  });

  it("fails a text moved to another file", () => {
    writeList({ state: "on", files: { "src/a.js": { [fingerprint("Hello there")]: 1 } } });
    expect(refused('const a = "Hello there";', "src/b.js")).toEqual(["Hello there"]);
  });

  it("folds spaces, so moving a line about does not count as a new text", () => {
    expect(fingerprint("Hello   there\n")).toBe(fingerprint(" Hello there"));
    expect(fingerprint("Hello there")).not.toBe(fingerprint("Hello, there"));
  });

  it("records what the tree has, and the list it records lets exactly that tree through", () => {
    startRecording("toy");
    expect(refused('const a = "One"; const b = "One"; const c = "Two";')).toEqual([]);
    expect(refused('const d = "Three";', "src/b.js")).toEqual([]);
    const list = takeRecording("toy");
    expect(list).toEqual({ rule: "toy", state: "on", files: { "src/a.js": { [fingerprint("One")]: 2, [fingerprint("Two")]: 1 }, "src/b.js": { [fingerprint("Three")]: 1 } } });
    writeList(list);
    expect(refused('const a = "One"; const b = "One"; const c = "Two";')).toEqual([]);
    expect(refused('const a = "One"; const b = "One"; const c = "Two"; const e = "Four";')).toEqual(["Four"]);
  });

  it("says what grew: a fingerprint added, a count raised, a file added; nothing when the list only shrank", () => {
    const base = { rule: "toy", files: { "src/a.js": { x: 2, y: 1 } } };
    expect(grownSince(base, { rule: "toy", files: { "src/a.js": { x: 1 } } })).toEqual([]);
    expect(grownSince(base, { rule: "toy", files: { "src/a.js": { x: 3, y: 1 } } })).toEqual([{ file: "src/a.js", fingerprint: "x", was: 2, now: 3 }]);
    expect(grownSince(base, { rule: "toy", files: { "src/a.js": { x: 2, y: 1, z: 1 } } })).toEqual([{ file: "src/a.js", fingerprint: "z", was: 0, now: 1 }]);
    expect(grownSince(base, { rule: "toy", files: { "src/b.js": { x: 1 } } })).toEqual([{ file: "src/b.js", fingerprint: "x", was: 0, now: 1 }]);
  });

  it("writes a list one way: sorted, without zero counts or empty files", () => {
    expect(canonical({ rule: "toy", state: "on", files: { "src/b.js": { b: 1, a: 2 }, "src/a.js": { c: 0 } } })).toEqual({ rule: "toy", state: "on", files: { "src/b.js": { a: 2, b: 1 } } });
  });
});

describe("the four rule slots of step 6", () => {
  const names = Object.keys(step6Rules).sort();

  it("each has its allow-list, written the one way, and no list is left without its rule", () => {
    const lists = fs.readdirSync(ALLOWLIST_DIR).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, "")).sort();
    expect(lists).toEqual(names);
    for (const name of names) {
      const text = fs.readFileSync(path.join(ALLOWLIST_DIR, `${name}.json`), "utf8");
      const list = JSON.parse(text);
      expect(list.rule).toBe(name);
      expect(text).toBe(`${JSON.stringify(canonical(list), null, 2)}\n`);
    }
  });

  it("are registered at error for the app and the desktop shell, so that no slice edits the config to switch one on", async () => {
    const eslint = new ESLint({ cwd: REPO });
    for (const file of ["src/editor/store.ts", "src/editor/shell/AppShell.tsx", "desktop/main.ts"]) {
      const config = await eslint.calculateConfigForFile(path.join(REPO, file));
      for (const name of names) expect(config.rules?.[`hearth/${name}`]?.[0] ?? config.rules?.[`hearth/${name}`], `${file} hearth/${name}`).toBe(2);
    }
  });
});
