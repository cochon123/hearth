import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { forgetAllowlists, REPO } from "./ratchet.mjs";
import { noDesktopBridge, reads, RULE } from "./no-desktop-bridge.mjs";

const repo = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-bridge-"));
const lists = path.join(repo, "allowlists");

function list(state: "on" | "off") {
  fs.mkdirSync(lists, { recursive: true });
  fs.writeFileSync(path.join(lists, `${RULE}.json`), JSON.stringify({ rule: RULE, state, files: {} }));
  forgetAllowlists();
}

/** What the rule refuses in `code`, placed in a file of the pretend repo: one message id per refusal. */
function lint(code: string, file = "src/editor/panels/Thing.tsx"): string[] {
  const linter = new Linter({ cwd: repo, configType: "flat" });
  const messages = linter.verify(
    code,
    [
      {
        files: ["**/*.{ts,tsx}"],
        languageOptions: { parser: tseslint.parser as never, parserOptions: { ecmaFeatures: { jsx: true } } },
        settings: { hearthRatchet: { dir: lists, root: repo } },
        plugins: { hearth: { rules: { [RULE]: noDesktopBridge } } },
        rules: { [`hearth/${RULE}`]: "error" },
      },
    ],
    { filename: path.join(repo, file) },
  );
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.map((m) => (m.message.startsWith("`hearthDesktop`") ? "name" : m.message.includes("replaced by the Platform") ? "accessors" : "bridge"));
}

beforeEach(() => list("on"));
afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true });
  forgetAllowlists();
});

describe("the desktop bridge is read only in src/platform", () => {
  it("refuses a planted window.hearthDesktop, however it is reached", () => {
    expect(lint(`export const isDesktop = () => Boolean(window.hearthDesktop);`)).toEqual(["name"]);
    expect(lint(`export const bridge = window["hearthDesktop"];`)).toEqual(["name"]);
    expect(lint(`export const { hearthDesktop } = window;`)).toEqual(["name"]);
    expect(lint(`document.documentElement.dataset.hearthDesktop = "linux";`)).toEqual(["name"]);
  });

  it("refuses values from the bridge's module, and lets its types through", () => {
    expect(lint(`import { isHearthDesktopBridge } from "@/desktop/bridge";`)).toEqual(["bridge"]);
    expect(lint(`import { isHearthDesktopBridge } from "../../desktop/bridge";`)).toEqual(["bridge"]);
    expect(lint(`export { isHearthDesktopBridge } from "@/desktop/bridge";`)).toEqual(["bridge"]);
    expect(lint(`export const load = () => import("@/desktop/bridge");`)).toEqual(["bridge"]);
    expect(lint(`import { type CodexStatus, isHearthDesktopBridge } from "@/desktop/bridge";`)).toEqual(["bridge"]);
    expect(lint(`import type { HearthDesktopBridge } from "@/desktop/bridge";`)).toEqual([]);
    expect(lint(`import { type CodexStatus } from "@/desktop/bridge";`)).toEqual([]);
    expect(lint(`import type { CodexStatus } from "../src/desktop/bridge";`, "desktop/chatgpt.ts")).toEqual([]);
    expect(lint(`import { isHearthDesktopBridge } from "../src/desktop/bridge";`, "desktop/chatgpt.ts")).toEqual(["bridge"]);
  });

  it("refuses the accessors the Platform replaced, even for a type", () => {
    expect(lint(`import { getHearthDesktop } from "@/editor/experience/desktop";`)).toEqual(["accessors"]);
    expect(lint(`import { getDesktopPhase2 } from "@/editor/experience/desktop-ext";`)).toEqual(["accessors"]);
    expect(lint(`import type { X } from "../experience/desktop";`, "src/editor/panels/Thing.tsx")).toEqual(["accessors"]);
    expect(lint(`import { x } from "@/editor/experience/desktop-icons/a";`)).toEqual([]);
  });

  it("lets the Platform and the two ends of the bridge read it", () => {
    const planted = `import { isHearthDesktopBridge } from "@/desktop/bridge"; export const b = window.hearthDesktop;`;
    expect(lint(planted, "src/platform/desktop.ts")).toEqual([]);
    expect(lint(`declare global { interface Window { hearthDesktop?: unknown } }`, "src/desktop/bridge.ts")).toEqual([]);
    expect(lint(`const hearthDesktop = {}; contextBridge.exposeInMainWorld("hearthDesktop", hearthDesktop);`, "desktop/preload.ts")).toEqual([]);
    expect(reads("src/editor/Studio.tsx")).toBe(true);
    expect(reads("desktop/main.ts")).toBe(true);
    expect(reads("packages/engine/src/index.ts")).toBe(false);
  });

  it("refuses nothing while its list is off", () => {
    list("off");
    expect(lint(`export const b = window.hearthDesktop;`)).toEqual([]);
  });
});

describe("the tree", () => {
  it("is switched on, with an empty list: nothing outside the Platform is let through", () => {
    const committed = JSON.parse(fs.readFileSync(path.join(REPO, "eslint-rules", "allowlists", `${RULE}.json`), "utf8"));
    expect(committed).toEqual({ rule: RULE, state: "on", files: {} });
  });
});
