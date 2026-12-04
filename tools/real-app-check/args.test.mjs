import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseArgs, shellVariables, STEPS, UsageError } from "./args.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const run = (...argv) => spawnSync(process.execPath, [path.join(here, "args.mjs"), ...argv], { encoding: "utf8" });

describe("the real-app check's arguments", () => {
  it("run the named steps in the asked mode, and in Simple when none is asked", () => {
    expect(parseArgs(["--mode", "architect", "browser", "ai", "houses"])).toMatchObject({ steps: ["browser", "ai", "houses"], mode: "architect", modeOf: { browser: "architect", ai: "architect", houses: "architect" }, dev: true, qa: true, desktop: false });
    expect(parseArgs(["browser"]).mode).toBe("simple");
    expect(parseArgs(["--mode=simple", "edits"]).modeOf).toEqual({ edits: "simple" });
  });

  it("keep a step's own mode where it forces one", () => {
    expect(parseArgs(["plan", "phone"]).modeOf).toEqual({ plan: "architect", phone: "simple" });
    expect(parseArgs(["--mode", "architect", "plan", "three", "walk", "views"]).modeOf).toEqual({ plan: "architect", three: "architect", walk: "architect", views: "architect" });
  });

  it("refuse an unknown option, an unknown step, an option with no value, and --lang until there is a language setting", () => {
    for (const argv of [["--fast", "browser"], ["browser", "everything"], ["--mode"], ["--mode", "beginner", "browser"], ["--lang", "qps", "browser"], ["--mode", "simple", "--mode", "architect", "browser"]]) {
      expect(() => parseArgs(argv), argv.join(" ")).toThrow(UsageError);
    }
  });

  it("refuse a selection that would check nothing", () => {
    expect(() => parseArgs([])).toThrow(/no step named/);
    // what the review ran: options and no step, which used to run zero checks and pass
    expect(() => parseArgs(["--mode", "architect", "--lang", "qps"])).toThrow(UsageError);
    expect(() => parseArgs(["--mode", "architect"])).toThrow(/no step named/);
  });

  it("refuse a mode that contradicts a step that forces one", () => {
    expect(() => parseArgs(["--mode", "simple", "plan"])).toThrow(/plan always runs in Architect/);
    expect(() => parseArgs(["--mode", "architect", "phone"])).toThrow(/phone always runs in Simple/);
  });

  it("run the desktop shell on its own", () => {
    expect(parseArgs(["--mode", "architect", "desktop"])).toMatchObject({ steps: ["desktop"], dev: false, desktop: true });
    expect(() => parseArgs(["desktop", "browser"])).toThrow(/runs on its own/);
  });

  it("tell run.sh what to start", () => {
    expect(parseArgs(["practice"])).toMatchObject({ dev: false, qa: true });
    expect(parseArgs(["claude", "grok"]).fakes).toEqual(["claude", "grok"]);
    expect(shellVariables(parseArgs(["--mode", "architect", "houses"]))).toBe("RAC_STEPS='houses'\nRAC_MODE='architect'\nRAC_DEV=1\nRAC_QA=1\nRAC_DESKTOP=0\nRAC_FAKES=''");
  });

  it("say what is wrong and exit 2 from the command line, before anything is started", () => {
    const bad = run("--mode", "architect", "--lang", "qps");
    expect(bad.status).toBe(2);
    expect(bad.stdout).toBe("");
    expect(bad.stderr).toMatch(/--lang is not available yet/);
    expect(run().status).toBe(2);
    expect(run("--mode", "simple", "views").status).toBe(2);
    const good = run("--mode", "architect", "browser");
    expect(good.status).toBe(0);
    expect(good.stdout).toMatch(/^RAC_STEPS='browser'$/m);
  });

  it("describe every step, and name a host for each", () => {
    for (const [name, step] of Object.entries(STEPS)) {
      expect(step.what, name).toMatch(/\w/);
      expect([step.host].flat().every((h) => ["daemon", "browser", "desktop"].includes(h)), name).toBe(true);
    }
  });
});
