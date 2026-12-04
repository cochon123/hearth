import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  defaultUserCodexHome,
  ensureCodexHome,
  isolatedHearthCodexHome,
  readAccountPolicy,
  resolveHearthCodexHome,
  writeAccountPolicy,
} from "./codex-home";

const dirs: string[] = [];

function tmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-policy-"));
  dirs.push(dir);
  return dir;
}

describe("codex home policy", () => {
  const previousHome = process.env.HEARTH_CODEX_HOME;
  const previousState = process.env.HEARTH_STATE_DIR;

  afterEach(() => {
    if (previousHome === undefined) delete process.env.HEARTH_CODEX_HOME;
    else process.env.HEARTH_CODEX_HOME = previousHome;
    if (previousState === undefined) delete process.env.HEARTH_STATE_DIR;
    else process.env.HEARTH_STATE_DIR = previousState;
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("defaults resolve to ~/.codex when no policy file exists", () => {
    process.env.HEARTH_STATE_DIR = tmpDir();
    delete process.env.HEARTH_CODEX_HOME;
    expect(readAccountPolicy()).toEqual({ mode: "machine" });
    expect(resolveHearthCodexHome()).toBe(defaultUserCodexHome());
  });

  it("uses the isolated home when policy is hearth", () => {
    const state = tmpDir();
    process.env.HEARTH_STATE_DIR = state;
    delete process.env.HEARTH_CODEX_HOME;
    writeAccountPolicy({ mode: "hearth" });
    expect(resolveHearthCodexHome()).toBe(isolatedHearthCodexHome());
    expect(resolveHearthCodexHome()).toBe(path.join(state, "codex-home"));
  });

  it("lets HEARTH_CODEX_HOME override policy", () => {
    const state = tmpDir();
    const override = path.join(tmpDir(), "env-home");
    process.env.HEARTH_STATE_DIR = state;
    process.env.HEARTH_CODEX_HOME = override;
    writeAccountPolicy({ mode: "hearth" });
    expect(resolveHearthCodexHome()).toBe(path.resolve(override));
  });

  it("lets an explicit override win over env and policy", () => {
    process.env.HEARTH_STATE_DIR = tmpDir();
    process.env.HEARTH_CODEX_HOME = path.join(tmpDir(), "env-home");
    writeAccountPolicy({ mode: "hearth" });
    const explicit = path.join(tmpDir(), "explicit");
    expect(resolveHearthCodexHome(explicit)).toBe(path.resolve(explicit));
  });

  it("does not write ~/.codex/config.toml in machine mode", () => {
    process.env.HEARTH_STATE_DIR = tmpDir();
    delete process.env.HEARTH_CODEX_HOME;
    const userHome = defaultUserCodexHome();
    const configPath = path.join(userHome, "config.toml");
    const existed = fs.existsSync(configPath);
    const before = existed ? fs.readFileSync(configPath) : null;
    const result = ensureCodexHome(userHome);
    expect(result.scratch).toBe(path.join(process.env.HEARTH_STATE_DIR, "scratch"));
    expect(fs.existsSync(result.scratch)).toBe(true);
    if (!existed) {
      expect(fs.existsSync(configPath)).toBe(false);
    } else {
      expect(fs.readFileSync(configPath)).toEqual(before);
    }
  });

  it("writes Hearth config into an isolated home", () => {
    const home = path.join(tmpDir(), "codex-home");
    const result = ensureCodexHome(home);
    expect(fs.existsSync(path.join(result.home, "config.toml"))).toBe(true);
    expect(fs.readFileSync(path.join(result.home, "config.toml"), "utf8")).toContain("skills = false");
  });
});
