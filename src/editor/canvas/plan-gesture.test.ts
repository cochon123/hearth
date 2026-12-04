import { describe, expect, it } from "vitest";
import { PLAN_SCALE_MAX, PLAN_SCALE_MIN } from "./plan-wheel";
import { KEY_ZOOM_STEP, pinchPlanCamera, planCameraFromKey, zoomPlanCameraAt } from "./plan-gesture";

const camera = { panX: 100, panY: 50, scale: 0.05 };
const size = { w: 800, h: 600 };
const keys = { shiftKey: false, ctrlKey: false, metaKey: false, altKey: false };

function worldAt(c: typeof camera, p: { x: number; y: number }) {
  return { x: (p.x - c.panX) / c.scale, y: (p.y - c.panY) / c.scale };
}

describe("pinching the plan", () => {
  it("doubles the plan when the fingers spread to twice their gap", () => {
    const next = pinchPlanCamera(
      { camera, a: { x: 300, y: 300 }, b: { x: 400, y: 300 } },
      { a: { x: 250, y: 300 }, b: { x: 450, y: 300 } },
    );
    expect(next.scale).toBeCloseTo(0.1, 10);
  });

  it("keeps the spot between the fingers under them", () => {
    const start = { a: { x: 300, y: 300 }, b: { x: 400, y: 340 } };
    const now = { a: { x: 200, y: 280 }, b: { x: 480, y: 380 } };
    const next = pinchPlanCamera({ camera, ...start }, now);
    const before = worldAt(camera, { x: 350, y: 320 });
    const after = worldAt(next, { x: 340, y: 330 });
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it("slides the plan along when both fingers move together", () => {
    const next = pinchPlanCamera(
      { camera, a: { x: 300, y: 300 }, b: { x: 400, y: 300 } },
      { a: { x: 330, y: 280 }, b: { x: 430, y: 280 } },
    );
    expect(next.scale).toBeCloseTo(camera.scale, 10);
    expect(next.panX).toBeCloseTo(camera.panX + 30, 10);
    expect(next.panY).toBeCloseTo(camera.panY - 20, 10);
  });

  it("never zooms past the limits the wheel keeps", () => {
    const far = pinchPlanCamera(
      { camera, a: { x: 300, y: 300 }, b: { x: 330, y: 300 } },
      { a: { x: 0, y: 300 }, b: { x: 800, y: 300 } },
    );
    expect(far.scale).toBe(PLAN_SCALE_MAX);
    const near = pinchPlanCamera(
      { camera, a: { x: 0, y: 300 }, b: { x: 800, y: 300 } },
      { a: { x: 399, y: 300 }, b: { x: 401, y: 300 } },
    );
    expect(near.scale).toBe(PLAN_SCALE_MIN);
  });

  it("does not read a zoom from two fingers that began on top of each other", () => {
    const start = { camera, a: { x: 300, y: 300 }, b: { x: 302, y: 300 } };
    expect(pinchPlanCamera(start, { a: { x: 100, y: 300 }, b: { x: 500, y: 300 } })).toBe(camera);
  });
});

describe("moving the plan from the keyboard", () => {
  it("slides the way the arrow points, by a share of the view", () => {
    const step = 600 * 0.18;
    expect(planCameraFromKey(camera, { ...keys, key: "ArrowRight" }, size)).toEqual({ ...camera, panX: camera.panX - step });
    expect(planCameraFromKey(camera, { ...keys, key: "ArrowLeft" }, size)).toEqual({ ...camera, panX: camera.panX + step });
    expect(planCameraFromKey(camera, { ...keys, key: "ArrowDown" }, size)).toEqual({ ...camera, panY: camera.panY - step });
    expect(planCameraFromKey(camera, { ...keys, key: "ArrowUp" }, size)).toEqual({ ...camera, panY: camera.panY + step });
  });

  it("slides three times as far with Shift", () => {
    const next = planCameraFromKey(camera, { ...keys, shiftKey: true, key: "ArrowRight" }, size);
    expect(next?.panX).toBeCloseTo(camera.panX - 600 * 0.18 * 3, 10);
  });

  it("zooms about the middle of the view with plus and minus", () => {
    const middle = { x: 400, y: 300 };
    for (const key of ["+", "="]) {
      const next = planCameraFromKey(camera, { ...keys, key }, size)!;
      expect(next.scale).toBeCloseTo(camera.scale * KEY_ZOOM_STEP, 10);
      const before = worldAt(camera, middle);
      const after = worldAt(next, middle);
      expect(after.x).toBeCloseTo(before.x, 6);
      expect(after.y).toBeCloseTo(before.y, 6);
    }
    for (const key of ["-", "_"]) {
      expect(planCameraFromKey(camera, { ...keys, key }, size)!.scale).toBeCloseTo(camera.scale / KEY_ZOOM_STEP, 10);
    }
  });

  it("leaves other keys, and keys held with Ctrl, Cmd or Alt, alone", () => {
    expect(planCameraFromKey(camera, { ...keys, key: "a" }, size)).toBeNull();
    expect(planCameraFromKey(camera, { ...keys, key: "Tab" }, size)).toBeNull();
    for (const held of ["ctrlKey", "metaKey", "altKey"] as const) {
      expect(planCameraFromKey(camera, { ...keys, [held]: true, key: "+" }, size)).toBeNull();
      expect(planCameraFromKey(camera, { ...keys, [held]: true, key: "ArrowLeft" }, size)).toBeNull();
    }
  });

  it("zooms about any point and clamps at the limits", () => {
    const at = { x: 200, y: 160 };
    const next = zoomPlanCameraAt(camera, 2, at);
    expect(worldAt(next, at).x).toBeCloseTo(worldAt(camera, at).x, 6);
    expect(zoomPlanCameraAt(camera, 1e6, at).scale).toBe(PLAN_SCALE_MAX);
    expect(zoomPlanCameraAt(camera, 1e-9, at).scale).toBe(PLAN_SCALE_MIN);
  });
});
