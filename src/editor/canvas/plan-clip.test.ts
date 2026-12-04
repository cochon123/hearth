import { describe, expect, it } from "vitest";
import { clippedOutline } from "./plan-clip";

const clip = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
describe("visible lot outline", () => {
  it("keeps kilometre-long edges bounded to the visible area with their dash phase", () => {
    const result = clippedOutline([{ x: -2_500_000, y: 50 }, { x: 2_500_000, y: 50 }, { x: 2_500_000, y: -5_000_000 }, { x: -2_500_000, y: -5_000_000 }], clip);
    expect(result).toEqual([{ a: { x: 0, y: 50 }, b: { x: 100, y: 50 }, offset: 2_500_000 }]);
  });
  it("draws no border when the lot surrounds the view with its edges off-screen", () => {
    expect(clippedOutline([{ x: -100, y: -100 }, { x: 200, y: -100 }, { x: 200, y: 200 }, { x: -100, y: 200 }], clip)).toEqual([]);
  });
  it("keeps the whole outline when it fits, including the closing edge", () => {
    const points = [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 90 }, { x: 10, y: 90 }];
    const lines = clippedOutline(points, clip);
    expect(lines).toHaveLength(4);
    expect(lines.at(-1)).toEqual({ a: points[3], b: points[0], offset: 240 });
  });
  it("clips diagonals without drawing across disjoint polygon edges", () => {
    const lines = clippedOutline([{ x: -50, y: -50 }, { x: 150, y: 150 }, { x: 150, y: -50 }], clip);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.a).toEqual({ x: 0, y: 0 });
    expect(lines[0]!.b).toEqual({ x: 100, y: 100 });
  });
});
