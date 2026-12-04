import { describe, expect, it } from "vitest";
import { textureResources } from "./resources";

describe("background resource budgets", () => {
  it.each([
    [1, 2, 1, 32], [2, 8, 2, 120], [3, 8, 2, 120], [8, 2, 1, 32], [8, 4, 2, 64], [16, 8, 4, 120],
  ])("adapts %i cores / %i GiB without touching visual settings", (hardwareConcurrency, deviceMemory, workers, cacheMiB) => {
    expect(textureResources({ hardwareConcurrency, deviceMemory })).toMatchObject({ textureWorkers: workers, textureCacheBytes: cacheMiB * 1024 * 1024, retiredTextureBytes: (deviceMemory <= 2 ? 16 : deviceMemory <= 4 ? 24 : 32) * 1024 * 1024 });
  });
  it("has conservative defaults when hints are unavailable or invalid", () => {
    expect(textureResources({})).toMatchObject({ textureWorkers: 2, textureCacheBytes: 120 * 1024 * 1024 });
    expect(textureResources({ hardwareConcurrency: NaN, deviceMemory: -1 })).toEqual(textureResources({}));
  });
});
