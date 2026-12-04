import { describe, expect, it } from "vitest";
import manifest from "@/agent/host/model-manifest.json";
import { HEARTH_DEFAULT_MODEL } from "@/agent/host/codex-home";
import { HEARTH_DEFAULT_CODEX_MODEL } from "@/agent/default-model";
import { buildCodexLoginArgs, parseCodexLoginStatus } from "./codex";

describe("Codex argv and login parsing", () => {
  it("defaults the studio model to a current Codex model in the bundled manifest", () => {
    expect(manifest.currentModels.codex).toContain(HEARTH_DEFAULT_CODEX_MODEL);
    expect(HEARTH_DEFAULT_MODEL).toBe(HEARTH_DEFAULT_CODEX_MODEL);
  });

  it("distinguishes ChatGPT vs API-key login status without reading tokens", () => {
    expect(parseCodexLoginStatus("Logged in using ChatGPT\n")).toMatchObject({
      installed: true,
      authenticated: true,
      authMethod: "chatgpt",
    });
    expect(parseCodexLoginStatus("Logged in using an API key")).toMatchObject({
      authenticated: true,
      authMethod: "api-key",
    });
    expect(parseCodexLoginStatus("Not logged in")).toMatchObject({
      authenticated: false,
      authMethod: "none",
    });
  });

  it("uses browser login by default and device-auth when requested", () => {
    expect(buildCodexLoginArgs(false)).toEqual(["login"]);
    expect(buildCodexLoginArgs(true)).toEqual(["login", "--device-auth"]);
  });

  it("does not authenticate failed or unrecognized login status output", () => {
    for (const [output, code] of [
      ["Logged in using ChatGPT", 1],
      ["Logged in using an API key", 1],
      ["Previously logged in using ChatGPT", 0],
      ["Logged in using an unknown service", 0],
    ] as const) {
      expect(parseCodexLoginStatus(output, "", code)).toMatchObject({
        authenticated: false,
        authMethod: "none",
      });
    }
  });
});
