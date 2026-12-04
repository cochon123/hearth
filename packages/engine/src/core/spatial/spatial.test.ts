import { describe, expect, it } from "vitest";
import { prismsOverlap, rectangleFootprint, scanSpatialRules } from "@/core/spatial";
import type { SpatialBody } from "@/core/spatial";

function body(id: string, x: number, category = "solid"): SpatialBody {
  return {
    id,
    elementId: id,
    levelId: "ground",
    category,
    label: id,
    footprint: rectangleFootprint({ x, y: 0 }, 100, 100),
    zMinMm: 0,
    zMaxMm: 100,
  };
}

describe("spatial rule engine", () => {
  it("finds a true 3D collision and ignores plan overlap at a different height", () => {
    const result = scanSpatialRules(
      [body("a", 0), body("b", 40), { ...body("c", 0), zMinMm: 200, zMaxMm: 300 }],
      [{ id: "solid", categoriesA: ["solid"], categoriesB: ["solid"], mode: "collision", severity: "error" }],
    );
    expect(result.hits.map((hit) => [hit.a.elementId, hit.b.elementId])).toEqual([["a", "b"]]);
  });

  it("checks bodies on different levels when their absolute elevations overlap", () => {
    const result = scanSpatialRules(
      [body("lower", 0), { ...body("upper", 0), levelId: "upper" }],
      [{ id: "solid", categoriesA: ["solid"], categoriesB: ["solid"], mode: "collision", severity: "error" }],
    );
    expect(result.hits).toHaveLength(1);
  });

  it("uses a grid broad phase instead of comparing every element", () => {
    const bodies = Array.from({ length: 2000 }, (_, index) => body(`b${index}`, index * 2000));
    const result = scanSpatialRules(
      bodies,
      [{ id: "solid", categoriesA: ["solid"], categoriesB: ["solid"], mode: "collision", severity: "error" }],
    );
    expect(result.hits).toEqual([]);
    expect(result.stats.candidatePairs).toBeLessThan(bodies.length * 2);
  });

  it("ignores rotated footprints that only touch at a corner despite AABB overlap", () => {
    const first: SpatialBody = {
      ...body("first", 0),
      footprint: rectangleFootprint({ x: 0, y: 0 }, 200, 40, 45),
    };
    const second: SpatialBody = {
      ...body("second", 0),
      footprint: rectangleFootprint({ x: 0, y: 0 }, 200, 40, 45),
    };
    second.footprint = second.footprint.map((point) => ({ x: point.x - 28.284271, y: point.y + 28.284271 }));
    expect(prismsOverlap(first, second, 1)).toBe(false);
  });
});
