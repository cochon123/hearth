import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { noRawButton, reads, RULE } from "./no-raw-button.mjs";
import { fingerprint, forgetAllowlists } from "./ratchet.mjs";

const repo = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-raw-button-"));
const lists = path.join(repo, "allowlists");

/** The allow-list as the tree had it when the rule was switched on: for each file, the elements it held. */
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

/** How many raw buttons the rule refuses in `code`. */
function lint(code: string, file = "src/editor/panels/Thing.tsx"): number {
  const linter = new Linter({ cwd: repo, configType: "flat" });
  const messages = linter.verify(
    code,
    [
      {
        files: ["**/*.{ts,tsx}"],
        languageOptions: { parser: tseslint.parser as never, parserOptions: { ecmaFeatures: { jsx: true } } },
        settings: { hearthRatchet: { dir: lists, root: repo } },
        plugins: { hearth: { rules: { [RULE]: noRawButton } } },
        rules: { [`hearth/${RULE}`]: "error" },
      },
    ],
    { filename: path.join(repo, file) },
  );
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.length;
}

beforeEach(() => allow("on"));
afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true });
  forgetAllowlists();
});

describe("no raw button", () => {
  it("refuses a planted raw button, and a new one where an old one was listed", () => {
    const planted = "<button>Delete the wall</button>";
    allow("on", { "src/editor/panels/Thing.tsx": [planted] });
    expect(lint(`export const A = () => ${planted};`)).toBe(0);
    expect(lint(`export const A = () => <button>Remove the wall</button>;`)).toBe(1);
    expect(lint(`export const A = () => <><button>Delete the wall</button><button>Delete the wall</button></>;`)).toBe(1);
    expect(lint(`export const A = () => ${planted};`, "src/editor/panels/Other.tsx")).toBe(1);
  });

  it("does not read the kit, and a string that mentions a button is not one", () => {
    expect(reads("src/editor/panels/Thing.tsx")).toBe(true);
    expect(reads("src/components/ui/button.tsx")).toBe(false);
    expect(lint(`export const A = () => <button type="button">Leave</button>;`, "src/components/ui/button.tsx")).toBe(0);
    expect(lint(`export const html = '<div><button>not a button</button></div>';`)).toBe(0);
    expect(lint(`export const A = () => <Button>Leave</Button>;`)).toBe(0);
  });

  it("reports nothing while its list is off", () => {
    allow("off");
    expect(lint(`export const A = () => <button>Anything</button>;`)).toBe(0);
  });
});
