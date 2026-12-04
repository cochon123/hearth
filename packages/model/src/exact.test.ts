import { describe, expect, it } from "vitest";
import { overlapArea, q, cmp } from "./exact";
import { area2, type P } from "./geometry";

const rect = (x0: number, y0: number, x1: number, y1: number): P[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const eq = (a: ReturnType<typeof q>, n: number, d = 1) => expect(cmp(a, q(n, d))).toBe(0);

describe("exact overlap area", () => {
  it("rectangles: the shared part, none, all, and a touching edge", () => {
    eq(overlapArea([rect(0, 0, 4000, 3000)], [rect(3000, 0, 7000, 3000)]), 1000 * 3000);
    eq(overlapArea([rect(0, 0, 4000, 3000)], [rect(2000, 0, 6000, 3000)]), 2000 * 3000);
    eq(overlapArea([rect(0, 0, 4000, 3000)], [rect(4000, 0, 8000, 3000)]), 0);
    eq(overlapArea([rect(0, 0, 4000, 3000)], [rect(0, 0, 4000, 3000)]), 4000 * 3000);
    eq(overlapArea([rect(0, 0, 4000, 3000)], [rect(1000, 1000, 2000, 2000)]), 1000 * 1000);
  });

  it("a hole is not overlap", () => {
    const withHole = [rect(0, 0, 10, 10), rect(3, 3, 3, 3).length ? [{ x: 3, y: 3 }, { x: 3, y: 6 }, { x: 6, y: 6 }, { x: 6, y: 3 }] : []];
    eq(overlapArea(withHole, [rect(0, 0, 10, 10)]), 100 - 9);
    eq(overlapArea(withHole, [rect(2, 2, 7, 7)]), 25 - 9);
    eq(overlapArea(withHole, [rect(4, 4, 5, 5)]), 0);
  });

  it("a triangle against a square: exact, with a crossing that is not on the grid", () => {
    const tri: P[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }];
    eq(overlapArea([tri], [rect(0, 0, 10, 10)]), 50);
    eq(overlapArea([tri], [rect(0, 0, 5, 5)]), 25 - 0);
    // The square [4,9]x[4,9] against the triangle x + y <= 10: the part under the diagonal is a triangle of legs 2.
    eq(overlapArea([tri], [rect(4, 4, 9, 9)]), 2);
    // A triangle with a corner at a rational crossing.
    const other: P[] = [{ x: 0, y: 3 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
    const area = overlapArea([tri], [other]);
    // Symmetric: overlap with itself is its own area.
    eq(overlapArea([tri], [tri]), 50);
    expect(cmp(area, q(0))).toBeGreaterThan(0);
    expect(cmp(area, q(50))).toBeLessThan(0);
  });

  it("is symmetric, and the overlap of a polygon with itself is its area, for a concave polygon", () => {
    const ell: P[] = [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 2 }, { x: 2, y: 2 }, { x: 2, y: 6 }, { x: 0, y: 6 }];
    eq(overlapArea([ell], [ell]), area2(ell) / 2);
    const other = rect(1, 1, 5, 5);
    expect(cmp(overlapArea([ell], [other]), overlapArea([other], [ell]))).toBe(0);
    // The L is 6x2 plus 2x4; the box [1,5]^2 takes 4x1 of the foot and 1x3 of the stem and the corner... counted by hand: x in [1,5], y in [1,2] is 4; x in [1,2], y in [2,5] is 3.
    eq(overlapArea([ell], [other]), 7);
  });

  it("is exact on the diagonals of a rotated square against an axis-aligned one", () => {
    const diamond: P[] = [{ x: 5, y: 0 }, { x: 10, y: 5 }, { x: 5, y: 10 }, { x: 0, y: 5 }];
    eq(overlapArea([diamond], [rect(0, 0, 10, 10)]), 50);
    expect(cmp(overlapArea([diamond], [rect(0, 0, 5, 5)]), q(25, 2))).toBe(0);
  });
});
