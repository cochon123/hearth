import { expect, it } from "vitest";
import { buildSampleHouse } from "@hearth/engine/src/systems/sample";
import { modelToDoc } from "./doc";
import { runScript } from "./script";

// A wall-clock bound: it holds when nothing else is running and fails under load, so it is in the full tier, run alone (docs/test-tiers.md).
it("stops a script that never ends soon after its limit", async () => {
  const started = Date.now();
  const out = await runScript(modelToDoc(buildSampleHouse("2026-01-01T00:00:00.000Z")), "while (true) {}", { limits: { timeoutMs: 300 } });
  expect(out.ok).toBe(false);
  expect(Date.now() - started).toBeLessThan(2500);
});
