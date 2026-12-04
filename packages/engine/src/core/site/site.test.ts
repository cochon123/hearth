import { describe, expect, it } from "vitest";
import { DEFAULT_SETBACKS, buildableOutline, lotEdges, lotSize, rectangularLot, siteNorthDeg } from "./site";

const footprint = { minX: 0, minY: 0, maxX: 10000, maxY: 8000 };

describe("site", () => {
  it("puts a rectangular lot round the house, street below it at the front setback", () => {
    const lot = rectangularLot(footprint, 20000, 30000);
    expect(lot.streetEdge).toBe(0);
    expect(lotSize({ boundary: lot.boundary! })).toEqual({ widthMm: 20000, depthMm: 30000 });
    const ys = lot.boundary!.map((p) => p.y);
    expect(Math.max(...ys)).toBe(footprint.maxY + DEFAULT_SETBACKS.frontMm);
  });

  it("names the street edge front, the far edge rear and the rest sides", () => {
    const lot = rectangularLot(footprint, 20000, 30000);
    expect(lotEdges({ ...lot, boundary: lot.boundary! }).map((e) => e.side)).toEqual(["front", "side", "rear", "side"]);
  });

  it("takes the edge nearest the bottom of the plan as the street when none is set", () => {
    const lot = rectangularLot(footprint, 20000, 30000);
    const sides = lotEdges({ boundary: lot.boundary! }).map((e) => e.side);
    expect(sides[0]).toBe("front");
  });

  it("keeps north within a turn", () => {
    expect(siteNorthDeg({ northDeg: -90 })).toBe(270);
    expect(siteNorthDeg({ northDeg: 450 })).toBe(90);
    expect(siteNorthDeg(undefined)).toBe(0);
  });

  it("shrinks the lot by each setback to where the house may stand", () => {
    const lot = rectangularLot(footprint, 20000, 30000);
    const site = { ...lot, boundary: lot.boundary!, setbacks: { frontMm: 6000, sideMm: 1500, rearMm: 7000 } };
    const inner = buildableOutline(site)!;
    const xs = inner.map((p) => p.x);
    const ys = inner.map((p) => p.y);
    const front = Math.max(...site.boundary.map((p) => p.y));
    const rear = Math.min(...site.boundary.map((p) => p.y));
    const left = Math.min(...site.boundary.map((p) => p.x));
    expect(Math.max(...ys)).toBeCloseTo(front - 6000);
    expect(Math.min(...ys)).toBeCloseTo(rear + 7000);
    expect(Math.min(...xs)).toBeCloseTo(left + 1500);
    const reversed = { ...site, boundary: [...site.boundary].reverse(), streetEdge: 2 };
    const again = buildableOutline(reversed)!;
    expect(Math.max(...again.map((p) => p.y))).toBeCloseTo(front - 6000);
  });
});
