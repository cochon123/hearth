import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { parseHouseModel } from "@/core/model/schema";
import { mergeCommandHandlers } from "@/core/registry";
import {
  FURNISHING_CATALOG,
  FURNISHING_TYPES,
  specFor,
} from "@/systems/furnishings/catalog";
import { isFurnishing } from "@/systems/furnishings/elements";
import { partsFor } from "./parts";
import { seedFurnishings } from "@/systems/furnishings/seed";
import { createSampleHouse } from "@/core/samples/two-storey";
import { buildSampleHouse } from "@/systems/sample";
import { SYSTEM_MODULES } from "@/systems/registry";

describe("furnishings catalog", () => {
  it("registers without a store import cycle", () => {
    expect(SYSTEM_MODULES.map((s) => s.id)).toContain("furnishings");
  });

  it("ships fifty unique everyday pieces", () => {
    expect(FURNISHING_TYPES).toHaveLength(50);
    expect(new Set(FURNISHING_TYPES).size).toBe(50);
    expect(Object.keys(FURNISHING_CATALOG)).toHaveLength(50);
    for (const type of FURNISHING_TYPES) {
      const spec = specFor(type);
      expect(spec.type).toBe(type);
      expect(spec.label.length).toBeGreaterThan(2);
      expect(spec.widthMm).toBeGreaterThan(0);
      expect(spec.depthMm).toBeGreaterThan(0);
      expect(spec.heightMm).toBeGreaterThan(0);
      expect(partsFor(type, spec.widthMm, spec.depthMm, spec.heightMm).length).toBeGreaterThan(0);
    }
  });
});

describe("furnishings.addObject", () => {
  it("places a sofa on the sample house", () => {
    const reduce = createReduce(mergeCommandHandlers(SYSTEM_MODULES));
    const start = buildSampleHouse("2026-01-01T00:00:00.000Z");
    const next = reduce(start, {
      type: "furnishings.addObject",
      payload: {
        id: "furn_probe",
        levelId: start.levels[0]!.id,
        objectType: "sofa-3",
        position: { x: 2800, y: 1200 },
        name: "Probe sofa",
      },
    });
    const el = next.elements.furn_probe;
    expect(el).toBeDefined();
    expect(isFurnishing(el!)).toBe(true);
    if (!isFurnishing(el!)) return;
    expect(el.objectType).toBe("sofa-3");
    expect(el.name).toBe("Probe sofa");
    expect(parseHouseModel(JSON.parse(JSON.stringify(next))).elements.furn_probe?.kind).toBe(
      "furnishings.object",
    );
  });
});

describe("seedFurnishings", () => {
  it("returns commands that add furnishings.object elements", () => {
    const model = createSampleHouse("2026-01-01T00:00:00.000Z");
    const cmds = seedFurnishings(model);
    expect(cmds.length).toBeGreaterThan(8);
    expect(cmds.every((c) => c.type === "furnishings.addObject")).toBe(true);
    expect(Object.values(model.elements).some(isFurnishing)).toBe(false);
  });

  it("skips pieces already on the furnished sample house", () => {
    const model = buildSampleHouse("2026-01-01T00:00:00.000Z");
    expect(Object.values(model.elements).some(isFurnishing)).toBe(true);
    expect(seedFurnishings(model)).toEqual([]);
  });
});
