import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint, forgetAllowlists } from "./ratchet.mjs";
import { reads, RULE, wordsFromTables } from "./words-from-tables.mjs";

const repo = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-words-"));
const lists = path.join(repo, "allowlists");

/** The allow-list as the tree had it when the rule was switched on: for each file, the texts it held. */
function allow(state: "on" | "off", files: Record<string, string[]> = {}) {
  const counted: Record<string, Record<string, number>> = {};
  for (const [file, texts] of Object.entries(files)) {
    counted[file] = {};
    for (const text of texts) counted[file]![fingerprint(text)] = (counted[file]![fingerprint(text)] ?? 0) + 1;
  }
  fs.mkdirSync(lists, { recursive: true });
  fs.writeFileSync(path.join(lists, `${RULE}.json`), JSON.stringify({ rule: RULE, state, files: counted }));
  forgetAllowlists();
}

/** What the rule refuses in `code`, placed in a file of the pretend repo: the texts it names. */
function lint(code: string, file = "src/editor/panels/Thing.tsx"): string[] {
  const linter = new Linter({ cwd: repo, configType: "flat" });
  const messages = linter.verify(
    code,
    [
      {
        files: ["**/*.{ts,tsx}"],
        languageOptions: { parser: tseslint.parser as never, parserOptions: { ecmaFeatures: { jsx: true } } },
        settings: { hearthRatchet: { dir: lists, root: repo } },
        plugins: { hearth: { rules: { [RULE]: wordsFromTables } } },
        rules: { [`hearth/${RULE}`]: "error" },
      },
    ],
    { filename: path.join(repo, file) },
  );
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.map((m) => /^"(.*)" is written/.exec(m.message)?.[1] ?? m.message);
}

beforeEach(() => allow("on"));
afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true });
  forgetAllowlists();
});

describe("words from the tables", () => {
  it("refuses a new sentence in a file that lost an old one: the list counts texts, not lines", () => {
    allow("on", { "src/editor/panels/Thing.tsx": ["Delete the wall"] });
    expect(lint(`export const A = () => <button>Delete the wall</button>;`)).toEqual([]);
    expect(lint(`export const A = () => <button>Remove the wall</button>;`)).toEqual(["Remove the wall"]);
    expect(lint(`export const A = () => <><b>Delete the wall</b><b>Delete the wall</b></>;`)).toEqual(["Delete the wall"]);
    // the same text moved to another file is not on that file's list
    expect(lint(`export const A = () => <button>Delete the wall</button>;`, "src/editor/panels/Other.tsx")).toEqual(["Delete the wall"]);
  });

  it("refuses an accessible description written in place, and the other person-facing attributes", () => {
    expect(lint(`export const A = () => <div aria-description="Drag to look around" />;`)).toEqual(["Drag to look around"]);
    expect(lint(`export const A = (p: { on: boolean }) => <img alt={p.on ? "House on" : \`House \${p.on}\`} title="3D" aria-valuetext={"Half"} placeholder="Ask" aria-roledescription="slider" aria-label="Zoom" label="Plan" />;`)).toEqual([
      "House on",
      "House {}",
      "3D",
      "Half",
      "Ask",
      "slider",
      "Zoom",
      "Plan",
    ]);
  });

  it("refuses a sentence given to say(), which takes a code and its parameters", () => {
    expect(lint(`say("I couldn't add my changes");`, "src/service/turns.ts")).toEqual(["I couldn't add my changes"]);
    expect(lint(`say(\`Saved \${n} houses\`);`, "src/service/turns.ts")).toEqual(["Saved {} houses"]);
    expect(lint(`say({ code: "conversation:merge-stopped", params: { name: "Kitchen" } });`, "src/service/turns.ts")).toEqual([]);
  });

  it("refuses words under a person-facing key and in a native dialog", () => {
    expect(lint(`export const items = [{ id: "plan", label: "Plan", hint: done ? "Ready" : "Not yet" }];`, "src/editor/x.ts")).toEqual(["Plan", "Ready", "Not yet"]);
    expect(lint(`dialog.showErrorBox("Hearth failed to start", detail);`, "desktop/main.ts")).toEqual(["Hearth failed to start"]);
    expect(lint(`dialog.showMessageBox(win, { type: "question", buttons: ["Quit", "Cancel"], message: "Quit Hearth?" });`, "desktop/main.ts")).toEqual(["Quit", "Cancel", "Quit Hearth?"]);
  });

  it("lets through words from the tables, and text with no letter in it", () => {
    expect(lint(`export const A = (w: { t(c: string): string }) => <button title={w.t("shell:view.plan")} aria-label={label}>{w.t("shell:view.three")} · 3 {"→"}</button>;`)).toEqual([]);
    expect(lint(`const id = "plan"; const cls = "flex items-center"; export const x = { kind: "wall", label };`, "src/editor/x.ts")).toEqual([]);
  });

  it("reads the UI folders only, and none of their tests or the AI's own words", () => {
    expect(["src/editor/a.tsx", "src/explore/ui/b.tsx", "src/three/c.tsx", "src/systems/plumbing/Inspector.tsx", "src/components/ui/d.tsx", "src/shell/e.tsx", "src/platform/f.ts", "src/agent/host/g.ts", "src/service/turns.ts", "desktop/main.ts"].every(reads)).toBe(true);
    expect(["src/systems/plumbing/catalog.ts", "src/core/a.ts", "src/editor/a.test.tsx", "src/editor/a.fixtures.ts", "src/agent/prompt.ts", "src/agent/skills/x.ts", "src/agent/tools/y.ts", "packages/words/src/en/shell.ts", "src/export/sheet.ts"].some(reads)).toBe(false);
    expect(lint(`export const A = () => <p>Plain words</p>;`, "src/export/sheet.tsx")).toEqual([]);
  });

  it("reports nothing while its list is off, so it can merge before it is switched on over the tree", () => {
    allow("off");
    expect(lint(`export const A = () => <p aria-description="Anything">Anything at all</p>;`)).toEqual([]);
  });
});
