import { visitFixture } from "./compiled-fixture.test-support";
import { describe, expect, it } from "vitest";
import type { HouseModel } from "@/core/model/types";
import { DEFAULT_XRAY } from "@/explore/contracts";
import { buildAnnotationScene, dimensionSegments, elementHighlight, liftDrawnMeasure, scopedLevelIds } from "./scene-specs";
import { xrayPaint } from "./paint";

const house: HouseModel = {
  schemaVersion: 1, id: "scene", name: "Scene", createdAt: "2026-01-01", updatedAt: "2026-01-01",
  levels: [
    { id: "ground", name: "Ground", elevationMm: 0, heightMm: 2700, order: 0 },
    { id: "upper", name: "Upper", elevationMm: 2900, heightMm: 2700, order: 1 },
  ],
  elements: {
    wall: { id: "wall", kind: "wall", systemId: "architecture", levelId: "upper", a: { x: 0, y: 0 }, b: { x: 3000, y: 0 }, heightMm: 2700, thicknessMm: 200, wallRole: "external", isLoadBearing: true },
  },
};

const model = visitFixture(house);

it("scopes X-ray to the walker's storey, then the editor's, and supports all storeys", () => {
  expect(scopedLevelIds(model, DEFAULT_XRAY, "upper", "ground")).toEqual(["upper"]);
  expect(scopedLevelIds(model, DEFAULT_XRAY, null, "ground")).toEqual(["ground"]);
  expect(scopedLevelIds(model, DEFAULT_XRAY, "deleted", "ground")).toEqual(["ground"]);
  expect(scopedLevelIds(model, { scope: "all" }, "upper", "ground")).toEqual(["ground", "upper"]);
});

describe("annotation scene", () => {
  const paint = xrayPaint("light");
  it("places all four kinds independently of X-ray, including a cross-storey measure", () => {
    const built = buildAnnotationScene(model, [
      { id: "point", type: "label", at: { x: 1000, y: 2000, heightMm: 1200 }, text: "Clear", tone: "good" },
      { id: "element", type: "label", at: { elementId: "wall" }, text: "Bearing" },
      { id: "measure", type: "measure", from: { x: 0, y: 0, levelId: "ground" }, to: { x: 0, y: 0, levelId: "upper" } },
      { id: "highlight", type: "highlight", elementIds: ["wall", "gone"], color: "#ff8800", label: "Retain" },
      { id: "zone", type: "zone", levelId: "ground", polygon: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1000 }], label: "Clearance" },
    ], "upper", paint);
    expect(built.labels).toHaveLength(5);
    expect(built.labels[0]?.position).toEqual([1, 4.1, 2]);
    expect(built.labels[0]?.color).toBe(paint.good);
    expect(built.labels.find((label) => label.id === "element")!.position[1]).toBeGreaterThan(5.6);
    expect(built.labels.find((label) => label.id === "measure")?.text).toBe("2.90 m");
    expect(built.highlights[0]?.color).toBe("#ff8800");
    expect(built.zones[0]?.heightMm).toBe(2100);
  });

  it("ignores stale element references instead of highlighting the entire house", () => {
    expect(elementHighlight(model, ["gone"], paint.info, "old")).toBeNull();
    expect(buildAnnotationScene(model, [
      { id: "old", type: "label", at: { elementId: "gone" }, text: "Old" },
      { id: "old-highlight", type: "highlight", elementIds: ["gone"] },
      { id: "old-zone", type: "zone", levelId: "gone", polygon: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }] },
    ], "ground", paint)).toEqual({ labels: [], measures: [], highlights: [], zones: [] });
  });
});

it("lifts a tape for drawing without changing the named length", () => {
  const drawn = liftDrawnMeasure([0, 1.2, 0], [0, 1.2, 3]);
  expect(drawn.a[1]).toBeCloseTo(1.218);
  expect(drawn.b[1]).toBeCloseTo(1.218);
  expect(Math.hypot(drawn.b[0] - drawn.a[0], drawn.b[1] - drawn.a[1], drawn.b[2] - drawn.a[2])).toBeCloseTo(3);
});

it("batches extensions and ticks and handles vertical or zero-length measures", () => {
  const points = dimensionSegments([{ a: [0, 1.2, 0.2], b: [4, 1.2, 0.2], extA: [0, 1.2, 0], extB: [4, 1.2, 0] }]);
  expect(points).toHaveLength(10);
  expect(points.slice(0, 2)).toEqual([[0, 1.2, 0.2], [4, 1.2, 0.2]]);
  expect(dimensionSegments([{ a: [0, 0, 0], b: [0, 2.9, 0] }]).flat().every(Number.isFinite)).toBe(true);
  expect(dimensionSegments([{ a: [0, 0, 0], b: [0, 0, 0] }])).toEqual([]);
});
