import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { detectStudioPartners, findStudioPartners, parseClaudeAuthStatus, parseGrokModelsStatus, resolvePartnerBinary } from "./studio-providers";

const previousUserData = process.env.HEARTH_USER_DATA_DIR;

afterEach(() => {
  if (previousUserData === undefined) delete process.env.HEARTH_USER_DATA_DIR;
  else process.env.HEARTH_USER_DATA_DIR = previousUserData;
});

describe("Claude sign-in status", () => {
  it("reads the JSON answer", () => {
    expect(parseClaudeAuthStatus('{\n  "loggedIn": true,\n  "authMethod": "claude.ai"\n}\n')).toBe(true);
    expect(parseClaudeAuthStatus('{ "loggedIn": false, "authMethod": "none" }')).toBe(false);
  });

  it("still reads it when a warning follows the JSON", () => {
    expect(parseClaudeAuthStatus('{ "loggedIn": true }\nWarning: update available', "")).toBe(true);
  });

  it("falls back to plain words from older versions", () => {
    expect(parseClaudeAuthStatus("Logged in as someone@example.com")).toBe(true);
    expect(parseClaudeAuthStatus("Not logged in")).toBe(false);
  });
});

describe("finding Hearth's own ChatGPT", () => {
  it("looks in app data, which is not on PATH", () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-userdata-"));
    const dir = path.join(userData, "codex-cli");
    fs.mkdirSync(dir, { recursive: true });
    const bin = path.join(dir, process.platform === "win32" ? "codex.exe" : "codex");
    fs.writeFileSync(bin, "");
    fs.chmodSync(bin, 0o755);
    const emptyPath = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-path-"));

    delete process.env.HEARTH_USER_DATA_DIR;
    expect(resolvePartnerBinary("codex", emptyPath)).not.toBe(bin);

    process.env.HEARTH_USER_DATA_DIR = userData;
    expect(resolvePartnerBinary("codex", emptyPath)).toBe(bin);
    expect(findStudioPartners(emptyPath).find((partner) => partner.id === "codex")?.installed).toBe(true);
  });
});

describe("Grok Build, which Cursor became", () => {
  const keys = ["HEARTH_GROK_BIN", "HEARTH_CURSOR_BIN", "XAI_API_KEY"] as const;
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  afterEach(() => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });
  /** A program that answers each run with the next of `answers` (the last one repeated), and counts its runs. */
  function program(dir: string, name: string, answers: string[]): { bin: string; runs: () => number } {
    const bin = path.join(dir, name);
    const count = path.join(dir, `${name}.runs`);
    fs.writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs");
const n = fs.existsSync(${JSON.stringify(count)}) ? Number(fs.readFileSync(${JSON.stringify(count)}, "utf8")) : 0;
fs.writeFileSync(${JSON.stringify(count)}, String(n + 1));
const answers = ${JSON.stringify(answers)};
process.stdout.write(answers[Math.min(n, answers.length - 1)]);
`);
    fs.chmodSync(bin, 0o755);
    return { bin, runs: () => (fs.existsSync(count) ? Number(fs.readFileSync(count, "utf8")) : 0) };
  }

  it("reads whether it is signed in from `grok models`", () => {
    expect(parseGrokModelsStatus("You are logged in with grok.com.\n\nDefault model: grok-4.7\n")).toBe(true);
    expect(parseGrokModelsStatus("You are not authenticated.\n\nDefault model: grok-4.7\n")).toBe(false);
    expect(parseGrokModelsStatus("error: unexpected argument")).toBeUndefined();
  });

  it.skipIf(process.platform === "win32")("asks again when the first answer is signed out, as an expired token is renewed by that same run", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-grok-"));
    delete process.env.XAI_API_KEY;
    const grok = program(dir, "grok", ["You are not authenticated.\n", "You are logged in with grok.com.\n"]);
    process.env.HEARTH_GROK_BIN = grok.bin;
    process.env.HEARTH_CURSOR_BIN = path.join(dir, "missing");
    const partner = (await detectStudioPartners(dir)).find((p) => p.id === "grok");
    expect(partner).toMatchObject({ label: "Grok Build", installed: true, authenticated: true });
    expect(grok.runs()).toBe(2);
  });

  it.skipIf(process.platform === "win32")("says it is not signed in when it says so twice", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-grok-"));
    delete process.env.XAI_API_KEY;
    process.env.HEARTH_GROK_BIN = program(dir, "grok", ["You are not authenticated.\n"]).bin;
    process.env.HEARTH_CURSOR_BIN = path.join(dir, "missing");
    const partner = (await detectStudioPartners(dir)).find((p) => p.id === "grok");
    expect(partner).toMatchObject({ authenticated: false, message: "Grok Build is installed but not signed in." });
  });

  it.skipIf(process.platform === "win32")("still finds and asks the older Cursor beside Grok Build, so its saved conversations go on", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-grok-"));
    delete process.env.XAI_API_KEY;
    process.env.HEARTH_CURSOR_BIN = program(dir, "cursor-agent", ["User Email  a@b.c\n"]).bin;
    process.env.HEARTH_GROK_BIN = program(dir, "grok", ["You are logged in with grok.com.\n"]).bin;
    const partners = await detectStudioPartners(dir);
    expect(partners.find((p) => p.id === "cursor")).toMatchObject({ installed: true, authenticated: true });
    expect(partners.find((p) => p.id === "grok")).toMatchObject({ installed: true, authenticated: true });
  });
});
