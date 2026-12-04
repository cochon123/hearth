import { describe, expect, it } from "vitest";
import { ENTRY_TARGETS, entryResolution, entryTarget, fitResolution, medianMs } from "./resolution";

describe("entry resolution", () => {
  const gpu = entryTarget(false);
  const software = entryTarget(true);

  it("keeps the starting resolution when the frame is already quick", () => {
    expect(entryResolution(4, 1.5, 1.5, gpu)).toBe(1.5);
    expect(entryResolution(gpu.targetMs, 1, 1, gpu)).toBe(1);
  });

  it("draws coarser in proportion to how far over the target a frame is", () => {
    // Four times the budget: half the width and height.
    expect(entryResolution(software.targetMs * 4, 1, 1, software)).toBe(0.5);
    // A GPU is never asked to draw under its floor, however slow.
    expect(entryResolution(gpu.targetMs * 4, 1, 1, gpu)).toBe(gpu.floor);
  });

  it("lands on a step and never finer than where it started", () => {
    const value = entryResolution(gpu.targetMs * 1.3, 1.5, 1.5, gpu);
    expect([0.3, 0.4, 0.5, 0.6, 0.75, 0.9, 1, 1.25, 1.5]).toContain(value);
    expect(value).toBeLessThanOrEqual(1.5);
    expect(entryResolution(1, 1, 0.75, gpu)).toBe(0.75);
  });

  it("never goes under the floor of its kind of machine", () => {
    expect(entryResolution(500, 1, 1, gpu)).toBe(gpu.floor);
    expect(entryResolution(5000, 1, 1, software)).toBe(software.floor);
    expect(software.floor).toBeLessThan(gpu.floor);
  });

  it("holds when nothing could be measured", () => {
    expect(entryResolution(0, 1, 1, gpu)).toBe(1);
    expect(entryResolution(Number.NaN, 1, 1, gpu)).toBe(1);
  });

  it("reads the median of a few frames", () => {
    expect(medianMs([30, 9, 10, 11, 12])).toBe(11);
    expect(medianMs([])).toBe(0);
    expect(ENTRY_TARGETS.gpu.targetMs).toBeLessThan(ENTRY_TARGETS.software.targetMs);
  });

  it("splits a frame into what shrinks with the picture and what does not", () => {
    const software = entryTarget(true);
    // 10 ms fixed + 90 ms per unit of ratio²: at 1 it takes 100, at 0.5 it takes 32.5.
    expect(fitResolution({ ratio: 1, ms: 100 }, { ratio: 0.5, ms: 32.5 }, 1, software)).toBe(0.3);
    // 2 ms fixed: a 22 ms frame takes √(20 / 98) ≈ 0.45 → the 0.4 step; with a lighter 5 ms per ratio² it is 0.6+.
    expect(fitResolution({ ratio: 1, ms: 40 }, { ratio: 0.5, ms: 12.5 }, 1, software)).toBeGreaterThanOrEqual(0.5);
    // A fixed cost over the target leaves only the floor.
    expect(fitResolution({ ratio: 1, ms: 80 }, { ratio: 0.5, ms: 65 }, 1, software)).toBe(software.floor);
    // Nothing to fit (the same size twice): the single-point rule decides.
    expect(fitResolution({ ratio: 1, ms: 90 }, { ratio: 1, ms: 90 }, 1, software)).toBe(entryResolution(90, 1, 1, software));
  });
});
