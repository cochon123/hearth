import { buildSite, readVisit } from "@hearth/scene";
import { expect, it } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { createFinishResolver } from "@/systems/finishes/resolve";
import { buildArchitecture } from "./architecture";
import { compiledFor } from "./compiled-sync";

// Runs alone, before the other suites, so the budget measures building rather than waiting for the CPU.
it("builds all storeys plus site within the 150 ms / 400k triangle budget", () => {
  const sample = buildSampleHouse("2026-10-06T00:00:00Z");
  const times: number[] = []; let triangles = 0;
  const compiled = compiledFor(sample);
  for (let run = 0; run < 5; run++) {
    const start = performance.now();
    const pieces = sample.levels.flatMap((level) => buildArchitecture({ model: sample, level, finishes: createFinishResolver(sample), quality: "smooth", compiled }))
      .concat(buildSite(readVisit(compiled), { quality: "smooth" }));
    times.push(performance.now() - start); triangles = pieces.reduce((n, p) => n + p.geometry.getAttribute("position").count / 3, 0);
    pieces.forEach((piece) => piece.geometry.dispose());
  }
  times.sort((a, b) => a - b);
  console.info(`Explore sample: median ${times[2]!.toFixed(1)} ms, ${triangles} triangles`);
  expect(times[2]).toBeLessThan(process.env.CI ? 250 : 150); expect(triangles).toBeLessThan(400000);
});
