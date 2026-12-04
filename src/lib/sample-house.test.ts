import { describe, expect, it } from "vitest";
import { buildSampleHouse } from "@/systems/sample";

// The sample house places its electrical through the room reader that `@hearth/checks` gives (without it, 304 elements: the engine falls back quietly, and says so in `quiet-fallbacks`). Every file that runs
// beside the app's code is given the checks (`vitest.node.setup.ts`, and the studio fixture), so every test is about the same house, whatever order the files run in.
describe("the sample house", () => {
  it("has the same 339 elements in every test file, the app's", () => {
    expect(Object.keys(buildSampleHouse("2026-01-01T00:00:00.000Z").elements)).toHaveLength(339);
  });
});
