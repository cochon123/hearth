import { describe, expect, it } from "vitest";
import { followProgress } from "./plan-ink";

function run(shown: number, target: number, ready: boolean, seconds: number): number {
  for (let t = 0; t < seconds; t += 1 / 60) shown = followProgress(shown, target, ready, 1 / 60);
  return shown;
}

describe("plan ink pace", () => {
  it("glides toward the progress rather than jumping", () => {
    const first = followProgress(0, 0.5, false, 1 / 60);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(0.1);
    expect(run(0, 0.5, false, 2)).toBeGreaterThan(0.49);
  });

  it("keeps drifting while a step takes long, but never runs far ahead", () => {
    const settled = run(0, 0.4, false, 3);
    const later = run(settled, 0.4, false, 2);
    expect(later).toBeGreaterThan(settled);
    expect(run(0, 0.4, false, 60)).toBeLessThanOrEqual(0.46 + 1e-9);
    expect(run(0, 0.98, false, 60)).toBeLessThanOrEqual(0.99);
  });

  it("finishes the drawing quickly once the house is ready", () => {
    expect(run(0.6, 0.6, true, 1)).toBe(1);
  });
});
