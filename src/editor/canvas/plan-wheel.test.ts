import { describe, expect, it } from "vitest";
import { nextPlanViewportFromWheel, PLAN_SCALE_MIN } from "./plan-wheel";

const viewport = { panX: 40, panY: 20, scale: 0.05 };
const screen = { x: 120, y: 80 };

function worldUnder(vp: { panX: number; panY: number; scale: number }, pt: { x: number; y: number }) {
  return {
    x: (pt.x - vp.panX) / vp.scale,
    y: (pt.y - vp.panY) / vp.scale,
  };
}

describe("Google Earth plan wheel", () => {
  it("zooms toward the cursor on a mouse wheel notch", () => {
    const before = worldUnder(viewport, screen);
    const next = nextPlanViewportFromWheel(
      viewport,
      { deltaX: 0, deltaY: -100, deltaMode: 0, ctrlKey: false, metaKey: false },
      screen,
    );
    expect(next.scale).toBeGreaterThan(viewport.scale);
    expect(next.scale / viewport.scale).toBeCloseTo(Math.exp(0.125), 5);
    const after = worldUnder(next, screen);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it("zooms out on a downward wheel, still around the cursor", () => {
    const before = worldUnder(viewport, screen);
    const next = nextPlanViewportFromWheel(
      viewport,
      { deltaX: 30, deltaY: 100, deltaMode: 0, ctrlKey: false, metaKey: false },
      screen,
    );
    expect(next.scale).toBeLessThan(viewport.scale);
    expect(worldUnder(next, screen).x).toBeCloseTo(before.x);
    expect(worldUnder(next, screen).y).toBeCloseTo(before.y);
  });

  it("zooms on pinch (ctrl + wheel) the same way", () => {
    const next = nextPlanViewportFromWheel(
      viewport,
      { deltaX: 0, deltaY: -20, deltaMode: 0, ctrlKey: true, metaKey: false },
      screen,
    );
    expect(next.scale).toBeGreaterThan(viewport.scale);
  });

  it("zooms out well past a house-sized frame", () => {
    const next = nextPlanViewportFromWheel(
      viewport,
      { deltaX: 0, deltaY: 8000, deltaMode: 0, ctrlKey: false, metaKey: false },
      screen,
    );
    expect(next.scale).toBeLessThan(0.008);
    expect(next.scale).toBe(PLAN_SCALE_MIN);
  });

  it("does not pan when the wheel only tilts sideways", () => {
    const next = nextPlanViewportFromWheel(
      viewport,
      { deltaX: 40, deltaY: 0, deltaMode: 0, ctrlKey: false, metaKey: false },
      screen,
    );
    expect(next).toEqual(viewport);
  });
});

describe("trackpad plan wheel", () => {
  it("slides the plan under two fingers without zooming", () => {
    const next = nextPlanViewportFromWheel(
      viewport,
      { deltaX: 12, deltaY: -30, deltaMode: 0, ctrlKey: false, metaKey: false, gesture: "swipe" },
      screen,
    );
    expect(next).toEqual({ scale: viewport.scale, panX: viewport.panX - 12, panY: viewport.panY + 30 });
  });

  it("zooms around the fingers on a pinch, harder than a wheel pixel", () => {
    const before = worldUnder(viewport, screen);
    const pinch = nextPlanViewportFromWheel(
      viewport,
      { deltaX: 0, deltaY: -20, deltaMode: 0, ctrlKey: true, metaKey: false, gesture: "pinch" },
      screen,
    );
    const wheel = nextPlanViewportFromWheel(
      viewport,
      { deltaX: 0, deltaY: -20, deltaMode: 0, ctrlKey: false, metaKey: false, gesture: "wheel" },
      screen,
    );
    expect(pinch.scale).toBeGreaterThan(wheel.scale);
    expect(worldUnder(pinch, screen).x).toBeCloseTo(before.x);
    expect(worldUnder(pinch, screen).y).toBeCloseTo(before.y);
  });
});
