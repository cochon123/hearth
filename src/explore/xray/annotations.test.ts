import { visitFixture } from "./compiled-fixture.test-support";
import { describe, expect, it } from "vitest";
import { DEFAULT_HOUSE_SETTINGS } from "@/core/model/settings";
import type { HouseModel } from "@/core/model/types";
import { measureWorld, planPointToWorld, zoneWorld, ZONE_HEIGHT_MM } from "./annotations";
import { glyphSafeText } from "./font";
import { selectVisibleLabels } from "./visibility";

function house(): HouseModel {
  return {
    schemaVersion: 1,
    id: "ann",
    name: "Ann",
    levels: [
      { id: "ground", name: "Ground", elevationMm: 0, heightMm: 2700, order: 0 },
      { id: "upper", name: "Upper", elevationMm: 2700, heightMm: 2700, order: 1 },
    ],
    elements: {},
    settings: { ...DEFAULT_HOUSE_SETTINGS },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("annotation world positions", () => {
  const model = visitFixture(house());

  it("stacks a plan point on the storey floor", () => {
    expect(planPointToWorld(model, { x: 1000, y: 2000, heightMm: 1200, levelId: "upper" }, null)).toEqual([
      1, 3.9, 2,
    ]);
    expect(planPointToWorld(model, { x: 500, y: 0 }, "ground")).toEqual([0.5, 0, 0]);
  });

  it("labels a measure with its length unless one was written", () => {
    const auto = measureWorld(
      model,
      { x: 0, y: 0, levelId: "ground" },
      { x: 3000, y: 4000, levelId: "ground" },
      undefined,
      "ground",
      "m1",
    );
    expect(auto.lengthMm).toBeCloseTo(5000, 3);
    expect(auto.label).toBe("5.00 m");
    expect(auto.a).toEqual([0, 0, 0]);
    expect(auto.b).toEqual([3, 0, 4]);

    const named = measureWorld(model, { x: 0, y: 0 }, { x: 1000, y: 0 }, "Clear", "ground", "m2");
    expect(named.label).toBe("Clear");
  });

  it("extrudes a zone to 2.1 m when no height is given", () => {
    const zone = zoneWorld(model, {
      id: "z",
      type: "zone",
      levelId: "upper",
      polygon: [
        { x: 0, y: 0 },
        { x: 1500, y: 0 },
        { x: 1500, y: 1500 },
      ],
      label: "Turning",
    });
    expect(zone?.heightMm).toBe(ZONE_HEIGHT_MM);
    expect(zone?.baseMm).toBe(2700);
    expect(zone?.labelAt[1]).toBeCloseTo(2.7 + 2.1 * 0.55, 2);
    expect(zoneWorld(model, { id: "bad", type: "zone", levelId: "ground", polygon: [{ x: 0, y: 0 }] })).toBeNull();
  });
});

describe("glyph safety", () => {
  it("keeps units and replaces letters the face cannot draw", () => {
    expect(glyphSafeText("18.2 m²")).toBe("18.2 m²");
    expect(glyphSafeText("FFL +9'-6\"")).toBe("FFL +9'-6\"");
    expect(glyphSafeText("壁 wall")).toBe("? wall");
    expect(glyphSafeText("Living\n18.2 m²\n2.70 m high")).toBe("Living\n18.2 m²\n2.70 m high");
    expect(glyphSafeText("\nLiving")).toBe("Living");
  });
});

describe("label visibility", () => {
  const camera = { x: 0, y: 1.6, z: 0, fx: 0, fy: 0, fz: 1 };

  it("hides notes behind the camera or past 14 m, and fades the far ones", () => {
    const visible = selectVisibleLabels(
      [
        { x: 0, y: 1.6, z: 3 },
        { x: 0, y: 1.6, z: -2 },
        { x: 0, y: 1.6, z: 20 },
        { x: 0, y: 1.6, z: 12 },
      ],
      camera,
    );
    expect(visible.map((item) => item.index).sort()).toEqual([0, 3]);
    const near = visible.find((item) => item.index === 0)!;
    const far = visible.find((item) => item.index === 3)!;
    expect(near.opacity).toBe(1);
    expect(far.opacity).toBeLessThan(0.5);
    expect(near.scale).toBe(1);
    expect(far.scale).toBe(1);
  });

  it("keeps the nearest notes when there are too many", () => {
    const points = Array.from({ length: 130 }, (_, index) => ({ x: 0, y: 1.6, z: 1 + index * 0.05 }));
    const visible = selectVisibleLabels(points, camera);
    expect(visible).toHaveLength(120);
    expect(Math.max(...visible.map((item) => item.index))).toBe(119);
  });
});
