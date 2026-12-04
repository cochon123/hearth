import { describe, expect, it } from "vitest";
import {
  largestInscribedAabb,
  polygonArea,
  polygonCentroid,
  pointInPolygon,
  poleOfInaccessibility,
  signedDistanceToPolygon,
} from "./polygons";
import { distance, point } from "./points";
import { projectPointOnSegment, rangesOverlap, segmentLength } from "./segments";
import { snapPoint } from "./snap";
import { doorSwingLayout, svgArcCenter } from "./doors";
import { wallPolygon, wallRunPolygon, wallRunsMinusOpenings, findWallJoins } from "./walls";
import { formatArea, formatLength, formatQuantity } from "./units";

describe("geometry", () => {
  it("measures a 3-4-5 segment", () => {
    expect(segmentLength(point(0, 0), point(3000, 4000))).toBe(5000);
    expect(distance(point(0, 0), point(3000, 4000))).toBe(5000);
  });

  it("snaps to 50 mm and 100 mm", () => {
    expect(snapPoint({ x: 126, y: 174 }, 50)).toEqual({ x: 150, y: 150 });
    expect(snapPoint({ x: 126, y: 174 }, 100)).toEqual({ x: 100, y: 200 });
  });

  it("projects a point onto a segment", () => {
    const proj = projectPointOnSegment({ x: 2, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 });
    expect(proj.onSegment).toBe(true);
    expect(proj.offsetMm).toBe(2);
    expect(proj.distanceMm).toBe(5);
  });

  it("detects overlapping ranges used by door checks", () => {
    expect(rangesOverlap(0, 900, 800, 1700)).toBe(true);
    expect(rangesOverlap(0, 900, 900, 1800)).toBe(false);
  });

  it("builds a wall thickness polygon of the expected width", () => {
    const poly = wallPolygon({ x: 0, y: 0 }, { x: 1000, y: 0 }, 200);
    expect(poly).toHaveLength(4);
    expect(polygonArea(poly)).toBe(200 * 1000);
  });

  it("cuts wall runs around openings", () => {
    const runs = wallRunsMinusOpenings(4000, [{ offsetMm: 1000, widthMm: 900 }]);
    expect(runs).toEqual([
      { start: 0, end: 1000 },
      { start: 1900, end: 4000 },
    ]);
  });
});

describe("formatLength / formatArea", () => {
  it("formats metric metres and square metres", () => {
    expect(formatLength(3600, "metric")).toBe("3.60 m");
    expect(formatArea(35_800_000, "metric")).toBe("35.8 m²");
  });

  it("formats imperial feet-inches and square feet", () => {
    expect(formatLength(3658, "imperial")).toBe("12'-0\"");
    expect(formatArea(1_000_000, "imperial", 1)).toBe("10.8 ft²");
  });

  it("formats quantity lines for display units", () => {
    expect(formatQuantity(3.6, "m", "metric")).toEqual({ value: "3.60 m", unit: "" });
    expect(formatQuantity(3.6, "m", "imperial")).toEqual({ value: "11'-10\"", unit: "" });
    expect(formatQuantity(12, "ea", "metric")).toEqual({ value: "12", unit: "ea" });
    expect(formatQuantity(35.8, "m²", "metric")).toEqual({ value: "35.8 m²", unit: "" });
  });
});

describe("room area", () => {
  it("computes area for an explicit rectangle (shoelace)", () => {
    const poly = [
      { x: 0, y: 0 },
      { x: 7000, y: 0 },
      { x: 7000, y: 5300 },
      { x: 0, y: 5300 },
    ];
    expect(polygonArea(poly)).toBe(7000 * 5300);
    const c = polygonCentroid(poly);
    expect(c.x).toBe(3500);
    expect(c.y).toBe(2650);
    expect(pointInPolygon({ x: 100, y: 100 }, poly)).toBe(true);
    expect(pointInPolygon({ x: 8000, y: 100 }, poly)).toBe(false);
  });
});

describe("pole of inaccessibility", () => {
  it("returns the centre of a square", () => {
    const square = [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
      { x: 4000, y: 4000 },
      { x: 0, y: 4000 },
    ];
    const pole = poleOfInaccessibility(square, 150);
    expect(pole.x).toBeCloseTo(2000, 0);
    expect(pole.y).toBeCloseTo(2000, 0);
    expect(signedDistanceToPolygon(pole, square)).toBeGreaterThan(1800);
  });

  it("sits in the fatter arm of an L, not at the centroid", () => {
    // 8 m × 3 m bar with a 2 m × 3 m stem. Max clearance is 1.5 m along the bar.
    const L = [
      { x: 0, y: 0 },
      { x: 8000, y: 0 },
      { x: 8000, y: 3000 },
      { x: 2000, y: 3000 },
      { x: 2000, y: 6000 },
      { x: 0, y: 6000 },
    ];
    const centroid = polygonCentroid(L);
    const pole = poleOfInaccessibility(L, 200);
    const stemPoint = { x: 1000, y: 4500 };
    expect(pointInPolygon(pole, L)).toBe(true);
    expect(signedDistanceToPolygon(pole, L)).toBeGreaterThan(signedDistanceToPolygon(centroid, L) - 1);
    expect(signedDistanceToPolygon(pole, L)).toBeGreaterThan(signedDistanceToPolygon(stemPoint, L));
    expect(pole.y).toBeLessThan(3000);
    expect(pole.y).toBeGreaterThan(0);
    expect(signedDistanceToPolygon(pole, L)).toBeGreaterThan(1200);
  });

  it("finds a large inscribed AABB inside a rectangle", () => {
    const rect = [
      { x: 0, y: 0 },
      { x: 1600, y: 0 },
      { x: 1600, y: 2800 },
      { x: 0, y: 2800 },
    ];
    const box = largestInscribedAabb(rect);
    expect(box.width).toBeGreaterThan(1400);
    expect(box.height).toBeGreaterThan(2400);
    expect(box.x).toBeCloseTo(800, 0);
    expect(box.y).toBeCloseTo(1400, 0);
  });

  it("steers away from a disc obstacle such as a door swing", () => {
    const rect = [
      { x: 0, y: 0 },
      { x: 1600, y: 0 },
      { x: 1600, y: 2800 },
      { x: 0, y: 2800 },
    ];
    const pole = poleOfInaccessibility(rect, 120, [{ x: 0, y: 1400, r: 720 }]);
    expect(pointInPolygon(pole, rect)).toBe(true);
    expect(pole.x).toBeGreaterThan(800);
  });
});

describe("doorSwingLayout", () => {
  const wallA = { x: 0, y: 4000 };
  const wallB = { x: 5000, y: 4000 };

  it("centers the SVG arc on the hinge for a left swing", () => {
    const layout = doorSwingLayout(wallA, wallB, { offsetMm: 1500, widthMm: 910, swing: "left" });
    expect(distance(layout.hinge, layout.leafTip)).toBeCloseTo(910, 5);
    expect(distance(layout.hinge, layout.latch)).toBeCloseTo(910, 5);
    const center = svgArcCenter(layout.leafTip, layout.latch, layout.radiusMm, 0, layout.sweepFlag);
    expect(center.x).toBeCloseTo(layout.hinge.x, 5);
    expect(center.y).toBeCloseTo(layout.hinge.y, 5);
    expect(layout.leafTip.x).toBeCloseTo(layout.hinge.x, 5);
    expect(layout.leafTip.y).toBeCloseTo(layout.hinge.y + 910, 5);
    const wrong = svgArcCenter(layout.leafTip, layout.latch, layout.radiusMm, 0, layout.sweepFlag === 1 ? 0 : 1);
    expect(Math.hypot(wrong.x - layout.hinge.x, wrong.y - layout.hinge.y)).toBeGreaterThan(500);
  });

  it("centers the SVG arc on the hinge for a right swing", () => {
    const layout = doorSwingLayout(wallA, wallB, { offsetMm: 1500, widthMm: 910, swing: "right" });
    const center = svgArcCenter(layout.leafTip, layout.latch, layout.radiusMm, 0, layout.sweepFlag);
    expect(center.x).toBeCloseTo(layout.hinge.x, 5);
    expect(center.y).toBeCloseTo(layout.hinge.y, 5);
    expect(layout.leafTip.y).toBeCloseTo(layout.hinge.y - 910, 5);
  });

  it("keeps the hinge at the opening start on a vertical wall", () => {
    const layout = doorSwingLayout({ x: 0, y: 4000 }, { x: 0, y: 0 }, {
      offsetMm: 800,
      widthMm: 900,
      swing: "left",
    });
    expect(layout.hinge).toEqual({ x: 0, y: 3200 });
    const center = svgArcCenter(layout.leafTip, layout.latch, layout.radiusMm, 0, layout.sweepFlag);
    expect(center.x).toBeCloseTo(0, 5);
    expect(center.y).toBeCloseTo(3200, 5);
  });
});

describe("wall joins and opening jambs", () => {
  const T = 200;
  const north = { id: "n", a: { x: 0, y: 0 }, b: { x: 5000, y: 0 }, thicknessMm: T };
  const east = { id: "e", a: { x: 5000, y: 0 }, b: { x: 5000, y: 4000 }, thicknessMm: T };
  const south = { id: "s", a: { x: 0, y: 4000 }, b: { x: 5000, y: 4000 }, thicknessMm: T };
  const west = { id: "w", a: { x: 0, y: 4000 }, b: { x: 0, y: 0 }, thicknessMm: T };

  it("miters a 90° corner to one inner and one outer right angle", () => {
    const joins = findWallJoins([north, east, south, west]);
    const southPoly = wallRunPolygon(south.a, south.b, T, 0, 5000, joins.get("s")?.atA, joins.get("s")?.atB);
    const westPoly = wallRunPolygon(west.a, west.b, T, 0, 4000, joins.get("w")?.atA, joins.get("w")?.atB);
    const inner = { x: 100, y: 3900 };
    const outer = { x: -100, y: 4100 };
    const has = (poly: { x: number; y: number }[], p: { x: number; y: number }) =>
      poly.some((q) => Math.abs(q.x - p.x) < 0.5 && Math.abs(q.y - p.y) < 0.5);
    expect(has(southPoly, inner)).toBe(true);
    expect(has(southPoly, outer)).toBe(true);
    expect(has(westPoly, inner)).toBe(true);
    expect(has(westPoly, outer)).toBe(true);
    const oldOverlap = { x: 40, y: 3970 };
    expect(pointInPolygon(oldOverlap, wallPolygon(south.a, south.b, T))).toBe(true);
    expect(pointInPolygon(oldOverlap, wallPolygon(west.a, west.b, T))).toBe(true);
    expect(pointInPolygon(oldOverlap, southPoly) && pointInPolygon(oldOverlap, westPoly)).toBe(false);
  });

  it("cuts a door jamb as a square end perpendicular to the wall", () => {
    const joins = findWallJoins([north, east, south, west]);
    const openingStart = 1500;
    const leftRun = wallRunPolygon(south.a, south.b, T, 0, openingStart, joins.get("s")?.atA, joins.get("s")?.atB);
    const jamb = leftRun.filter((p) => Math.abs(p.x - openingStart) < 0.5);
    expect(jamb).toHaveLength(2);
    const ys = jamb.map((p) => p.y).sort((a, b) => a - b);
    expect(ys[0]).toBeCloseTo(3900, 5);
    expect(ys[1]).toBeCloseTo(4100, 5);
    expect(leftRun).toHaveLength(4);
  });

  it("still builds a square-cap polygon when a wall has no neighbour", () => {
    const poly = wallPolygon({ x: 0, y: 0 }, { x: 1000, y: 0 }, 200);
    const run = wallRunPolygon({ x: 0, y: 0 }, { x: 1000, y: 0 }, 200, 0, 1000);
    expect(run).toEqual(poly);
  });

  it("butts a T-join to the through-wall face instead of overlapping the thickness", () => {
    const through = { id: "h", a: { x: 0, y: 2000 }, b: { x: 4000, y: 2000 }, thicknessMm: 200 };
    const stem = { id: "v", a: { x: 2000, y: 2000 }, b: { x: 2000, y: 4000 }, thicknessMm: 100 };
    const joins = findWallJoins([through, stem]);
    expect(joins.get("v")?.atA?.kind).toBe("tee");
    const stemPoly = wallRunPolygon(stem.a, stem.b, 100, 0, 2000, joins.get("v")?.atA, joins.get("v")?.atB);
    const cap = stemPoly.filter((p) => Math.abs(p.y - 2100) < 0.5);
    expect(cap).toHaveLength(2);
    const overlap = { x: 2000, y: 2050 };
    expect(pointInPolygon(overlap, wallPolygon(through.a, through.b, 200))).toBe(true);
    expect(pointInPolygon(overlap, stemPoly)).toBe(false);
  });
});
