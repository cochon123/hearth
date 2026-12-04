import { expect, it } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { createFinishResolver } from "@/systems/finishes/resolve";
import { compiledFor } from "../build/compiled-sync";
import { buildProps } from "./index";
import { clearPropGeometryCache } from "@hearth/look/props/shapes";

// Run before other suites so the CPU budget measures building, rather than
// time spent waiting for unrelated tests to release the CPU.
it("builds every sample storey within 120 ms", () => {
  const model = buildSampleHouse();
  const compiled = compiledFor(model);
  const finishes = createFinishResolver(model);
  // The original catalogue suite warmed the JS builders before measuring a
  // cold geometry cache. Preserve that distinction in the isolated project.
  for (let pass = 0; pass < 3; pass++) {
    clearPropGeometryCache();
    for (const level of model.levels) {
      const result = buildProps({ compiled, model, level, finishes, quality: "beautiful" });
      for (const piece of result.pieces) piece.geometry.dispose();
    }
  }
  const times: number[] = [];
  for (let pass = 0; pass < 7; pass++) {
    clearPropGeometryCache();
    const start = performance.now();
    const results = model.levels.map((level) => buildProps({ compiled, model, level, finishes, quality: "beautiful" }));
    times.push(performance.now() - start);
    for (const result of results) for (const piece of result.pieces) piece.geometry.dispose();
  }
  clearPropGeometryCache();
  times.sort((a, b) => a - b);
  // Judge the fastest pass: on a shared CI machine the slower passes measure other work, not this build.
  // A real slowdown still raises the fastest pass, so the budget keeps its meaning.
  console.info(`Sample furniture build with a cold geometry cache: fastest ${times[0]!.toFixed(1)} ms, median ${times[3]!.toFixed(1)} ms`);
  expect(times[0]).toBeLessThan(120);
});
