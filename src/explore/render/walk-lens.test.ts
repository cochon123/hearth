import { describe, expect, it } from "vitest";
import { LOOK } from "./look";
import { walkLens } from "./walk-lens";

const DEG = Math.PI / 180;
/** What the width of a view sees, degrees. */
const across = (fov: number, aspect: number) => (2 * Math.atan(Math.tan((fov * DEG) / 2) * aspect)) / DEG;

describe("walking lens", () => {
  it("keeps the usual lens on a wide or square view", () => {
    for (const aspect of [1, 4 / 3, 16 / 9, 844 / 390, 32 / 9]) expect(walkLens(aspect).fov).toBe(LOOK.walk.lens.fovDeg);
  });

  it("opens an upright phone's view so its sides still show", () => {
    const phone = walkLens(390 / 844);
    expect(phone.fov).toBeGreaterThan(LOOK.walk.lens.fovDeg);
    expect(phone.fov).toBeLessThanOrEqual(LOOK.walk.lens.maxFovDeg);
    expect(across(phone.fov, 390 / 844)).toBeGreaterThan(57);
    // A less slender phone reaches the full width.
    expect(across(walkLens(0.6).fov, 0.6)).toBeCloseTo(LOOK.walk.lens.portraitWideDeg, 5);
    // A tablet held upright too.
    expect(across(walkLens(0.75).fov, 0.75)).toBeCloseTo(LOOK.walk.lens.portraitWideDeg, 5);
  });

  it("widens smoothly as the view turns upright", () => {
    let previous = walkLens(1.2).fov;
    for (let aspect = 1.19; aspect > 0.3; aspect -= 0.01) {
      const fov = walkLens(aspect).fov;
      expect(fov).toBeGreaterThanOrEqual(previous);
      expect(fov - previous).toBeLessThan(1.5);
      previous = fov;
    }
  });

  it("keeps the near plane inside the body, so a wall it touches never opens", () => {
    for (const aspect of [0.4, 390 / 844, 0.75, 1, 16 / 9, 844 / 390, 21 / 9, 32 / 9]) {
      const { fov, near } = walkLens(aspect);
      const tall = Math.tan((fov * DEG) / 2);
      expect(near * Math.hypot(1, tall, tall * aspect)).toBeLessThanOrEqual(LOOK.walk.radius * LOOK.walk.lens.nearShare + 1e-9);
      expect(near).toBeLessThanOrEqual(LOOK.walk.lens.near);
      expect(near).toBeGreaterThan(0.03);
    }
  });

  it("falls back to the usual lens before the view has a size", () => {
    for (const aspect of [0, Number.NaN, Number.POSITIVE_INFINITY]) expect(walkLens(aspect).fov).toBe(LOOK.walk.lens.fovDeg);
  });
});
