import { describe, expect, it } from "vitest";
import { contrastRatio, relativeLuminance } from "@/systems/plan-paint";
import { sceneAgentEmissive, scenePaintFor } from "./scene-paint";

describe("3D scene paint", () => {
  it("stands light walls on a lot, under a light sky and a darker roof", () => {
    const paint = scenePaintFor("light");
    expect(relativeLuminance(paint.background)).toBeGreaterThan(0.7);
    expect(relativeLuminance(paint.wallExternal)).toBeGreaterThan(relativeLuminance(paint.ground));
    expect(contrastRatio(paint.wallExternal, paint.ground)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(paint.wallExternal, paint.roofFlat)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(paint.wallExternal, paint.roofPitched)).toBeGreaterThanOrEqual(3);
    expect(paint.background.toLowerCase()).not.toBe("#12100e");
  });

  it("keeps dark-mode scene under a near-black sky, on grass", () => {
    const paint = scenePaintFor("dark");
    expect(relativeLuminance(paint.background)).toBeLessThan(0.05);
    expect(contrastRatio(paint.select, paint.background)).toBeGreaterThanOrEqual(3);
    for (const theme of ["light", "dark"] as const) {
      const ground = scenePaintFor(theme).ground;
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(ground.slice(i, i + 2), 16));
      expect(g).toBeGreaterThan(r!);
      expect(g).toBeGreaterThan(b!);
    }
    expect(contrastRatio(paint.wallExternal, paint.ground)).toBeGreaterThanOrEqual(3);
  });

  it("pulses added and changed ids with an emissive accent", () => {
    const paint = scenePaintFor("light");
    const added = sceneAgentEmissive(paint, "added", false, false);
    const changed = sceneAgentEmissive(paint, "changed", false, false);
    const idle = sceneAgentEmissive(paint, undefined, false, false);
    expect(added.intensity).toBeGreaterThan(idle.intensity);
    expect(changed.intensity).toBeGreaterThan(idle.intensity);
    expect(added.emissive).toBe(paint.addedEmissive);
    expect(changed.emissive).toBe(paint.changedEmissive);
    expect(idle.intensity).toBe(0);
  });
});
