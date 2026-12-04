import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint, forgetAllowlists, REPO } from "./ratchet.mjs";
import { layoutReads, reads, RULE } from "./layout-reads.mjs";

const repo = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-layout-reads-"));
const lists = path.join(repo, "allowlists");

/** The allow-list as the tree had it when the rule was switched on: for each file, what it read (`<message id>:<the code>`). */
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

/** What the rule refuses in `code`, placed in a file of the pretend repo: one message id per refusal. */
function lint(code: string, file = "src/editor/canvas/Thing.tsx"): string[] {
  const linter = new Linter({ cwd: repo, configType: "flat" });
  const messages = linter.verify(
    code,
    [
      {
        files: ["**/*.{ts,tsx}"],
        languageOptions: { parser: tseslint.parser as never, parserOptions: { ecmaFeatures: { jsx: true } } },
        settings: { hearthRatchet: { dir: lists, root: repo } },
        plugins: { hearth: { rules: { [RULE]: layoutReads } } },
        rules: { [`hearth/${RULE}`]: "error" },
      },
    ],
    { filename: path.join(repo, file) },
  );
  expect(messages.filter((m) => m.fatal)).toEqual([]);
  return messages.map((m) => (m.message.startsWith("Only the layouts") ? "mode" : m.message.startsWith("A part asks") ? "layoutId" : "attribute"));
}

beforeEach(() => allow("on"));
afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true });
  forgetAllowlists();
});

describe("only the layouts read which mode is chosen", () => {
  it("refuses a planted read of the mode, however the state is reached", () => {
    expect(lint(`const simple = useExperienceStore((s) => s.mode !== "architect");`)).toEqual(["mode"]);
    expect(lint(`const simple = useExperienceStore.getState().mode === "beginner";`)).toEqual(["mode"]);
    expect(lint(`const m = useExperienceStore(({ mode }) => mode);`)).toEqual(["mode"]);
    expect(lint(`const m = useExperienceStore(useShallow((state) => ({ m: state.mode, p: state.project })));`)).toEqual(["mode"]);
    expect(lint(`useExperienceStore.subscribe((state, previous) => { if (state.mode !== previous.mode) go(); });`)).toEqual(["mode", "mode"]);
    expect(lint(`const experience = useExperienceStore.getState(); export const a = experience.mode;`)).toEqual(["mode"]);
    expect(lint(`const { mode, project } = useExperienceStore();`)).toEqual(["mode"]);
    expect(lint(`const { mode } = useExperienceStore.getState();`)).toEqual(["mode"]);
  });

  it("lets the rest of the experience be read, and a mode that is not the experience's", () => {
    expect(lint(`const project = useExperienceStore((s) => s.project);`)).toEqual([]);
    expect(lint(`const setMode = useExperienceStore((s) => s.setMode);`)).toEqual([]);
    expect(lint(`const { project } = useExperienceStore.getState();`)).toEqual([]);
    expect(lint(`const view = useEditorStore((s) => s.mode); export const m = useExploreStore.getState().mode;`)).toEqual([]);
    expect(lint(`export function f(input: { mode: string }) { return input.mode; }`)).toEqual([]);
  });

  it("refuses asking a layout which it is, and lets a part ask it what differs", () => {
    expect(lint(`const architect = useLayout().id === "architect";`)).toEqual(["layoutId"]);
    expect(lint(`const simple = currentLayout().id === "simple";`)).toEqual(["layoutId"]);
    expect(lint(`const { id } = useChosenLayout();`)).toEqual(["layoutId"]);
    expect(lint(`const layout = layoutFor(mode); export const a = layout.id;`)).toEqual(["layoutId"]);
    expect(lint(`const { profile, tools } = useLayout(); const { camera } = useProfile(); export const t = currentLayout().tools;`)).toEqual([]);
  });

  it("refuses reading the page's layout attribute, and lets the root write it", () => {
    expect(lint(`export const s = document.documentElement.dataset.hearthLayout === "simple";`)).toEqual(["attribute"]);
    expect(lint(`export const s = document.documentElement.getAttribute("data-hearth-layout");`)).toEqual(["attribute"]);
    expect(lint("export const a = document.querySelector(`[data-hearth-mode='architect']`);")).toEqual(["attribute"]);
    expect(lint(`document.documentElement.dataset.hearthLayout = layout.id;`, "src/shell/Root.tsx")).toEqual([]);
    expect(lint(`const architect = useLayout().id === "architect";`, "src/shell/LayoutProvider.tsx")).toEqual([]);
  });

  it("lets the layouts, the mode setting, the onboarding chooser and tests read the mode", () => {
    const planted = `const m = useExperienceStore((s) => s.mode);`;
    expect(lint(planted, "src/shell/layouts/index.ts")).toEqual([]);
    expect(lint(planted, "src/editor/settings/StudioSettings.tsx")).toEqual([]);
    expect(lint(planted, "src/editor/onboarding/OnboardingFlow.tsx")).toEqual([]);
    expect(lint(planted, "src/editor/experience/store.ts")).toEqual([]);
    expect(lint(planted, "src/three/HouseScene.test.tsx")).toEqual([]);
    expect(lint(planted, "src/shell/Root.tsx")).toEqual(["mode"]);
    expect(lint(planted, "src/editor/experience/project.ts")).toEqual(["mode"]);
    expect(reads("desktop/main.ts")).toBe(true);
    expect(reads("packages/engine/src/index.ts")).toBe(false);
  });

  it("lets through what its list holds, as many times as listed, in that file only", () => {
    const planted = `useExperienceStore.getState().mode`;
    allow("on", { "src/editor/canvas/Thing.tsx": [`mode:${planted}`] });
    expect(lint(`export const a = ${planted};`)).toEqual([]);
    expect(lint(`export const a = ${planted}; export const b = ${planted};`)).toEqual(["mode"]);
    expect(lint(`export const a = ${planted};`, "src/editor/canvas/Other.tsx")).toEqual(["mode"]);
  });

  it("refuses nothing while its list is off", () => {
    allow("off");
    expect(lint(`const simple = useExperienceStore((s) => s.mode !== "architect");`)).toEqual([]);
  });
});

describe("the tree", () => {
  it("is switched on", () => {
    const committed = JSON.parse(fs.readFileSync(path.join(REPO, "eslint-rules", "allowlists", `${RULE}.json`), "utf8"));
    expect(committed.state).toBe("on");
  });
});
