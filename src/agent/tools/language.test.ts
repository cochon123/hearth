import { afterEach, describe, expect, it, vi } from "vitest";
import { LANGUAGE_TOOL_NAMES, languageToolsOffered, withLanguageInstructions } from "./language";
import { LANGUAGE_TOOL_NAMES as PACKAGE_NAMES } from "@hearth/language";
import { ensureLanguageTools, languageToolsLoaded, toolByName } from "./registry";

const saved = process.env.HEARTH_LANGUAGE_TOOLS;
afterEach(() => {
  if (saved === undefined) delete process.env.HEARTH_LANGUAGE_TOOLS;
  else process.env.HEARTH_LANGUAGE_TOOLS = saved;
});

describe("the language actions in the studio", () => {
  it("are not in the first load: the catalogue has none of them until something asks, and the names match the package", async () => {
    delete process.env.HEARTH_LANGUAGE_TOOLS;
    // Files share a worker: another file may already have asked for them, so look at a registry that has not been asked.
    vi.resetModules();
    const { STUDIO_TOOL_CATALOG, languageToolsLoaded, toolByName } = await import("./registry");
    expect(languageToolsLoaded()).toBe(false);
    for (const name of LANGUAGE_TOOL_NAMES) expect(toolByName(name)).toBeUndefined();
    expect(STUDIO_TOOL_CATALOG.toDynamicToolSpecs().flatMap((ns) => ("tools" in ns ? ns.tools : [ns])).map((t) => t.name)).not.toContain("house_change");
    expect(languageToolsOffered()).toBe(false);
    expect(withLanguageInstructions("base")).toBe("base");
    expect([...LANGUAGE_TOOL_NAMES]).toEqual([...PACKAGE_NAMES]);
  });

  it("come in when asked for, then resolve and have labels", async () => {
    await ensureLanguageTools();
    expect(languageToolsLoaded()).toBe(true);
    for (const name of LANGUAGE_TOOL_NAMES) expect(toolByName(name)).toBeDefined();
  });

  it("add their paragraph to the instructions when offered, and more when asked to be preferred", () => {
    process.env.HEARTH_LANGUAGE_TOOLS = "1";
    expect(languageToolsOffered()).toBe(true);
    const offered = withLanguageInstructions("base");
    expect(offered).toContain("house_change");
    expect(offered).not.toContain("Make every change");
    process.env.HEARTH_LANGUAGE_TOOLS = "prefer";
    expect(withLanguageInstructions("base")).toContain("Make every change");
  });

  it("keep the words a person sees free of coding words in their labels", async () => {
    await ensureLanguageTools();
    for (const name of LANGUAGE_TOOL_NAMES) {
      const tool = toolByName(name)!;
      expect(`${tool.title} ${tool.summarize({})}`).not.toMatch(/\b(script|diff|terminal|worktree|repo|file|command|tool call|json|code)\b/i);
    }
  });
});
