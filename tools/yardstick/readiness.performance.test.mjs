import { test } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// The yardstick's readiness probe waits for a quiet machine (`waitForQuiet`, up to 30 minutes) and retakes a sample taken under load: seconds on a quiet machine, and as long as the machine is busy otherwise. This
// test takes it once, at once (`quiet: false`), because what it asserts are counts. It is still the slowest of the timing stage (the ledger over every frozen and bench house), so it is in the `performance` project:
// run alone and last by `pnpm test:full` (docs/test-tiers.md), not in the parallel stage.
test("the mission number: a revision without the engine reports nothing and says why; this one scores the frozen and bench houses, by shares that add up", async () => {
  const { readiness } = await import("./code.mjs");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "readiness-"));
  const empty = { metrics: {} };
  await readiness(dir, dir, [], empty);
  assert.equal(empty.metrics["readiness.housesReady"].value, null);
  assert.match(empty.metrics["readiness.housesReady"].reason, /engine modules/);
  const here = path.resolve(import.meta.dirname, "../..");
  const houses = [];
  for (const d of ["tools/yardstick/houses", "tools/bench/houses"]) for (const f of (await fs.readdir(path.join(here, d))).filter((p) => p.endsWith(".json")).sort()) houses.push(path.join(here, d, f));
  const result = { metrics: {} };
  // the shares are counts: taken at once, whatever the machine is doing (the yardstick itself waits for a quiet one)
  await readiness(here, dir, houses, result, { quiet: false });
  const v = (k) => result.metrics[`readiness.${k}`].value;
  assert.equal(result.readiness.houses, houses.length);
  assert.equal(v("housesReady"), 0, "no house is ready while kinds are not checked");
  assert.ok(v("provenShare") >= 0 && v("provenShare") < 100);
  assert.ok(Math.abs(v("provenShare") + v("provisionalShare") + v("needsInputShare") + v("notMetShare") - 100) < 0.2, "the classes add up to all of it");
  assert.ok(v("kindsNotChecked") > 0);
  const causes = ["no-finding", "stand-in", "unverified-record", "rule-of-thumb", "no-source", "typed-in-fact"].reduce((n, c) => n + v(`cause.${c}`), 0);
  assert.equal(causes, Math.round(((v("provisionalShare") / 100) * result.readiness.obligations)), "the causes add up to the provisional");
  assert.equal(result.metrics["readiness.provenShare"].direction, "higher");
  assert.equal(result.metrics["readiness.notMetShare"].direction, "lower");
}, 2_400_000);
