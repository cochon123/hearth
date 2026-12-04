import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MeshStandardMaterial } from "three";
import { buildExploreHouse, disposeBuild } from "./prepare";
import { batchTriangles } from "./assemble";
import { compile } from "@hearth/compiler";
import { realHouses } from "@hearth/compiler/testing";
import { buildScene, disposeScene, sceneStats } from "@hearth/scene";

/**
 * What a house costs to draw, counted rather than timed: the merged meshes the walkthrough keeps (each is a draw call) and the triangles in them.
 * They are numbers of the build, so they are the same on every machine and under any load; the budgets are the quiet-window figures of the
 * floor commit plus a tenth (tools/visual-bench/budgets.json). A visual change that goes over one has to say so and move the budget in the open.
 */
const budgets = JSON.parse(readFileSync("tools/visual-bench/budgets.json", "utf8")) as {
  build: Record<string, Record<"full" | "lite", { batches: number; triangles: number }>>;
  /** The new scene (`packages/scene`): meshes and triangles of the building the compiler makes of an old house, by the importer's name for it. */
  scene: Record<string, { meshes: number; triangles: number }>;
};

async function counted(house: string, lite: boolean) {
  const model = JSON.parse(readFileSync(`tools/yardstick/houses/${house}.json`, "utf8"));
  const material = new MeshStandardMaterial();
  const build = await buildExploreHouse({
    model,
    quality: lite ? "smooth" : "beautiful",
    lite,
    hiddenIds: [],
    materials: { prepare: async () => {}, get: () => material, dispose: () => {} },
  });
  const triangles = batchTriangles(build.batches);
  const result = { batches: build.batches.length, triangles };
  disposeBuild(build);
  material.dispose();
  return result;
}

describe("the cost of drawing the sample houses", () => {
  for (const house of Object.keys(budgets.build)) {
    for (const mode of ["full", "lite"] as const) {
      it(`${house}, ${mode === "lite" ? "on the CPU path" : "with a GPU"}: stays inside its budget of merged meshes and triangles`, async () => {
        const got = await counted(house, mode === "lite");
        const budget = budgets.build[house]![mode];
        // Printed so a budget can be set or moved with the number in hand.
        console.info(`[budget] ${house} ${mode}: ${got.batches} meshes, ${got.triangles} triangles (budget ${budget.batches}, ${budget.triangles})`);
        expect(got.batches).toBeLessThanOrEqual(budget.batches);
        expect(got.triangles).toBeLessThanOrEqual(budget.triangles);
      }, 60_000);
    }
  }
});

describe("the cost of the new scene", () => {
  const houses = realHouses();
  for (const name of Object.keys(budgets.scene)) {
    it(`${name}: the building the compiler makes of it stays inside its budget of meshes and triangles`, () => {
      const house = houses.find((h) => h.label === name);
      expect(house, `${name} is one of the old houses the importer brings in`).toBeDefined();
      const scene = buildScene(compile(house!.history.head));
      const got = sceneStats(scene);
      const budget = budgets.scene[name]!;
      console.info(`[budget] scene ${name}: ${got.meshes} meshes, ${got.triangles} triangles (budget ${budget.meshes}, ${budget.triangles})`);
      expect(got.meshes).toBeLessThanOrEqual(budget.meshes);
      expect(got.triangles).toBeLessThanOrEqual(budget.triangles);
      disposeScene(scene);
    }, 60_000);
  }
});
