import { buildSite } from "@hearth/scene";
import { compiledFor } from "@/explore/build/compiled-sync";
import { readVisit } from "@hearth/scene";
import { expect, it } from "vitest";
import { buildSampleHouse } from "@/systems/sample";


// Runs alone, before the other suites, so the budget measures building rather than waiting for the CPU.
it("builds the sample yard, trees and tree line within 150 ms", () => {
  const model = buildSampleHouse("2026-10-06T00:00:00Z");
  const visit = readVisit(compiledFor(model));
  const times: number[] = [];
  for (let run = 0; run < 7; run++) {
    const start = performance.now();
    const pieces = buildSite(visit, { quality: "beautiful" });
    times.push(performance.now() - start);
    pieces.forEach(piece => piece.geometry.dispose());
  }
  times.sort((a, b) => a - b);
  console.info(`Explore site, beautiful: median ${times[3]!.toFixed(1)} ms`);
  // Shared CI runners are noisier than a local machine; keep the 150 ms local budget.
  expect(times[3]).toBeLessThan(process.env.CI ? 250 : 150);
});
