import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_AI_SETTINGS, loadAiSettings, saveAiSettings } from "./settings";

describe("load/save AiSettings", () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it("round-trips the harness shape", () => {
    saveAiSettings({
      ...DEFAULT_AI_SETTINGS,
      model: "gpt-5.6-luna",
      effort: "low",
      rehearsal: true,
      topEffort: true,
    });
    const loaded = loadAiSettings();
    expect(loaded).toEqual({
      model: "gpt-5.6-luna",
      effort: "low",
      rehearsal: true,
      topEffort: true,
    });
    expect(window.localStorage.getItem("hearth.agent.settings.v1")).toBeNull();
  });

  it("reads the legacy v1 key", () => {
    window.localStorage.setItem(
      "hearth.ai.settings.v1",
      JSON.stringify({ preset: "codex-cli", model: "gpt-5.5", mockOptIn: false }),
    );
    const loaded = loadAiSettings();
    expect(loaded.model).toBe("gpt-5.5");
    expect(loaded.effort).toBe("medium");
    expect(loaded.rehearsal).toBe(false);
  });

  it("reads the old agent overlay key", () => {
    window.localStorage.setItem(
      "hearth.agent.settings.v1",
      JSON.stringify({ model: "gpt-5.6-terra", effort: "high", applyMode: "review", rehearsal: true }),
    );
    const loaded = loadAiSettings();
    expect(loaded.model).toBe("gpt-5.6-terra");
    expect(loaded.effort).toBe("high");
    expect(loaded.rehearsal).toBe(true);
  });
});
