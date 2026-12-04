/**
 * Regression tests from the review of #180: the ledger's building is compiled from the document a house came from, and every entry point that builds a ledger loads the checks first (the test
 * runner preloads them for the packages' tests, which is why a script that forgot them passed every test and failed on its first house).
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { grid } from "@hearth/compiler/testing";
import { STAMP, ledgerOf, toEngine } from "@hearth/model/adapter";
import { buildContext } from "@hearth/rules";
import "./index";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

describe("the ledger's building comes from the document", () => {
  it("keeps what the shape lost: a roof's overhang is the document's, not the importer's default", () => {
    const doc = structuredClone(grid(1, false).head);
    doc.roofs.roof!.overhang = 9000 as never;
    // the path `ledgerOf` takes: the shape is derived from the document, and the ledger reads its building
    const context = buildContext(toEngine(doc, { stamp: STAMP }));
    expect(context.building?.building.roofs.map((roof) => roof.overhang)).toEqual([9000]);
    expect(() => ledgerOf(doc)).not.toThrow();
  });

  it("imports a shape nobody derived from a document (a copy has no document)", () => {
    const doc = structuredClone(grid(1, false).head);
    doc.roofs.roof!.overhang = 9000 as never;
    const copy = { ...toEngine(doc, { stamp: STAMP }) };
    // the importer gives the roof its default overhang: nothing says where this copy came from
    expect(buildContext(copy).building?.building.roofs.map((roof) => roof.overhang)).toEqual([4500]);
  });
});

describe("every entry point loads the checks before it builds a ledger", () => {
  it("runs the rule-records script (`pnpm ledger:records`) to its end", () => {
    const run = spawnSync(join(root, "node_modules/.bin/tsx"), ["tools/ledger/rule-records.ts", "--no-write"], { cwd: root, encoding: "utf8", timeout: 240_000 });
    expect(run.stderr.split("\n").filter((l) => /load @hearth\/checks|Error/.test(l))).toEqual([]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("# Rule records");
  }, 300_000);

  it("has no script or tool that builds a ledger and neither loads the checks nor imports one that does", () => {
    const USES_LEDGER = /\b(buildLedger|buildContext|ledgerOf|scoreboard\(|readinessOfRun|runAllValidation)\b/;
    const LOADS = /(checks\/src\/index|@hearth\/checks)["']/;
    const entries = [
      ...readdirSync(join(root, "tools/ledger")).map((f) => join(root, "tools/ledger", f)),
      ...readdirSync(join(root, "tools/bench")).map((f) => join(root, "tools/bench", f)),
    ].filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    const loads = (file: string, seen = new Set<string>()): boolean => {
      if (seen.has(file) || !existsSync(file)) return false;
      seen.add(file);
      const text = readFileSync(file, "utf8");
      if (LOADS.test(text)) return true;
      // a relative import that itself loads them (tools/bench/runner.ts does)
      return [...text.matchAll(/from\s+["'](\.[^"']+)["']/g)].some((m) => {
        const base = resolve(dirname(file), m[1]!);
        return [`${base}.ts`, join(base, "index.ts")].some((candidate) => candidate.startsWith(root) && !candidate.includes("/packages/rules/src/") && loads(candidate, seen));
      });
    };
    const missing = entries.filter((f) => USES_LEDGER.test(readFileSync(f, "utf8")) && !loads(f)).map((f) => f.slice(root.length + 1));
    expect(missing).toEqual([]);
  });
});
