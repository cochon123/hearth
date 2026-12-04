import { describe, expect, it } from "vitest";
import { contrastRatio, planAgentDurations, planPaintFor, relativeLuminance } from "./plan-paint";

describe("plan paint contrast", () => {
  it("keeps light canvas ivory with dark labels and wall strokes", () => {
    const paint = planPaintFor("light");
    expect(relativeLuminance(paint.background)).toBeGreaterThan(0.7);
    expect(contrastRatio(paint.label, paint.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(paint.dim, paint.background)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(paint.wallStroke, paint.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(paint.door, paint.background)).toBeGreaterThanOrEqual(3);
    expect(paint.knockout).toBe(paint.background);
    expect(paint.background.toLowerCase()).not.toBe("#12100e");
  });

  it("keeps dark canvas near-black with cream labels", () => {
    const paint = planPaintFor("dark");
    expect(relativeLuminance(paint.background)).toBeLessThan(0.05);
    expect(contrastRatio(paint.label, paint.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(paint.accent, paint.background)).toBeGreaterThanOrEqual(3);
    expect(paint.knockout).toBe(paint.background);
  });
});

describe("plan agent motion", () => {
  it("zeros draw, fade, and camera times when motion is reduced", () => {
    const reduced = planAgentDurations(true);
    const full = planAgentDurations(false);
    expect(reduced).toEqual({ draw: 0, fade: 0, camera: 0, camera3d: 0 });
    expect(full.draw).toBeGreaterThan(0);
    expect(full.fade).toBeGreaterThan(0);
    expect(full.camera).toBeGreaterThan(0);
    expect(full.camera3d).toBeGreaterThan(0);
  });
});
