import { describe, expect, it } from "vitest";
import { applyWorldTransform, screenToWorld, viewportsEqual, worldCssTransform } from "./plan-camera";
import { planGridFade, planHairMm, PLAN_GRID_MAJOR_MM, PLAN_GRID_MINOR_MM } from "./plan-camera";

describe("plan camera", () => {
  it("round-trips screen and world through the camera", () => {
    const viewport = { panX: 40, panY: -12, scale: 0.05 };
    const world = screenToWorld({ x: 140, y: 88 }, viewport);
    expect(world.x).toBeCloseTo((140 - 40) / 0.05);
    expect(world.y).toBeCloseTo((88 - -12) / 0.05);
  });

  it("compares cameras by pan and scale, not object identity", () => {
    const a = { panX: 1, panY: 2, scale: 0.04 };
    expect(viewportsEqual(a, { ...a })).toBe(true);
    expect(viewportsEqual(a, { ...a, panX: 2 })).toBe(false);
  });

  it("writes the camera onto the composited SVG style", () => {
    const g = {
      style: { transform: "" },
    };
    applyWorldTransform(g as unknown as SVGElement, { panX: 10, panY: 20, scale: 0.1 });
    expect(g.style.transform).toBe("translate3d(10px, 20px, 0) scale(0.1)");
    expect(worldCssTransform({ panX: 10, panY: 20, scale: 0.1 })).toBe(
      "translate3d(10px, 20px, 0) scale(0.1)",
    );
    applyWorldTransform(null, { panX: 0, panY: 0, scale: 1 });
  });

  it("fades the tiled grid the same way the old line grid did", () => {
    expect(planGridFade(0.01).fade).toBe(0);
    expect(planGridFade(0.08).fade).toBe(1);
    expect(planGridFade(0.08).minorFade).toBe(1);
    expect(planHairMm(0.05)).toBeCloseTo(20);
    expect(PLAN_GRID_MAJOR_MM).toBe(PLAN_GRID_MINOR_MM * 2);
  });
});
