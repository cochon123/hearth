import { describe, expect, it } from "vitest";
import { HEARTH_DEFAULT_CODEX_MODEL } from "@/agent/default-model";
import {
  DEFAULT_AI_SETTINGS,
  migrateAiSettings,
} from "./settings";

describe("migrateAiSettings", () => {
  it("fills defaults for an empty blob", () => {
    expect(migrateAiSettings(null)).toEqual(DEFAULT_AI_SETTINGS);
    expect(migrateAiSettings({})).toMatchObject({
      model: HEARTH_DEFAULT_CODEX_MODEL,
      effort: "medium",
      rehearsal: false,
      topEffort: false,
    });
  });

  it("migrates the old provider shape", () => {
    const next = migrateAiSettings({
      preset: "codex-cli",
      baseUrl: "",
      model: "",
      apiKey: "",
      agentMode: true,
      mockOptIn: true,
    });
    expect(next).toEqual({
      model: HEARTH_DEFAULT_CODEX_MODEL,
      effort: "medium",
      rehearsal: true,
      topEffort: false,
    });
  });

  it("keeps a stored model and drops the retired apply mode", () => {
    const next = migrateAiSettings({
      model: "gpt-5.6-terra",
      effort: "high",
      applyMode: "live",
      rehearsal: false,
      topEffort: false,
    });
    expect(next.model).toBe("gpt-5.6-terra");
    expect(next.effort).toBe("high");
    expect(next).not.toHaveProperty("applyMode");
  });
});
