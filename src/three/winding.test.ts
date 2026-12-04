import { describe, expect, it } from "vitest";
import { signedPolygonArea } from "@/core/geometry/polygons";
import { planPolygonForShape } from "./winding";

describe("planPolygonForShape", () => {
  it("flips Y and produces a CCW shape for the sample clockwise plan rectangle", () => {
    const plan = [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
      { x: 4000, y: 3000 },
      { x: 0, y: 3000 },
    ];
    expect(signedPolygonArea(plan)).toBeGreaterThan(0);
    const shape = planPolygonForShape(plan);
    expect(shape).toHaveLength(4);
    expect(signedPolygonArea(shape)).toBeGreaterThan(0);
  });

  it("keeps an already-CCW flipped polygon", () => {
    const plan = [
      { x: 0, y: 0 },
      { x: 0, y: 3000 },
      { x: 4000, y: 3000 },
      { x: 4000, y: 0 },
    ];
    const shape = planPolygonForShape(plan);
    expect(signedPolygonArea(shape)).toBeGreaterThan(0);
  });
});
