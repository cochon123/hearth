import { describe, expect, it } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import type { ClimatePreset } from "@/core/model/settings";
import { MAX_GUTTER_PER_DOWNPIPE_MM, deriveDrainage } from "./drainage";

function houseWithRoof(roof: Record<string, unknown>, climate: ClimatePreset = "mixed"): HouseModel {
  const house = createEmptyHouse();
  const levelId = house.levels[0]!.id;
  return {
    ...house,
    settings: { ...house.settings, climate },
    elements: {
      r: {
        id: "r",
        kind: "roof",
        systemId: "architecture",
        levelId,
        polygon: [{ x: 0, y: 0 }, { x: 12000, y: 0 }, { x: 12000, y: 8000 }, { x: 0, y: 8000 }],
        pitchDeg: 30,
        roofType: "gable",
        ...roof,
      } as never,
    },
  };
}

describe("roof drainage by rule of thumb", () => {
  it("puts gutters on both long sides of a gable, none on the gable ends", () => {
    const [roof] = deriveDrainage(houseWithRoof({})).roofs;
    expect(roof!.kind).toBe("gutter");
    expect(roof!.eaves.map((e) => Math.round(e.lengthMm))).toEqual([12000, 12000]);
    expect(roof!.gutterRunMm).toBe(24000);
    // Plan area plus half the rise of a 30° slope.
    expect(roof!.planAreaM2).toBe(96);
    expect(roof!.rainAreaM2).toBeCloseTo(96 * (1 + Math.tan(Math.PI / 6) / 2), 0);
    expect(roof!.downpipes.length).toBeGreaterThanOrEqual(2);
    expect(roof!.downpipes.every((p) => p.y === 0 || p.y === 8000)).toBe(true);
  });

  it("sizes up for heavier rain", () => {
    const cold = deriveDrainage(houseWithRoof({}, "cold")).roofs[0]!;
    const tropical = deriveDrainage(houseWithRoof({}, "hot-humid")).roofs[0]!;
    expect(tropical.flowLps).toBeGreaterThan(cold.flowLps * 2);
    expect(
      (tropical.gutterMm ?? 0) > (cold.gutterMm ?? 0) || tropical.downpipes.length > cold.downpipes.length,
    ).toBe(true);
  });

  it("keeps a downpipe at least every 12 m of gutter", () => {
    const long = deriveDrainage(
      houseWithRoof({ polygon: [{ x: 0, y: 0 }, { x: 30000, y: 0 }, { x: 30000, y: 6000 }, { x: 0, y: 6000 }] }, "cold"),
    ).roofs[0]!;
    expect(long.downpipes.length).toBeGreaterThanOrEqual(2 * Math.ceil(30000 / MAX_GUTTER_PER_DOWNPIPE_MM));
  });

  it("drains a lean-to off its low side only", () => {
    const roof = deriveDrainage(houseWithRoof({ roofType: "shed", pitchDeg: 10 })).roofs[0]!;
    expect(roof.eaves).toHaveLength(1);
    expect(roof.downpipes.every((p) => p.y === 0)).toBe(true);
  });

  it("gives a flat roof outlets, two at least so one blocked outlet does not flood it", () => {
    const roof = deriveDrainage(houseWithRoof({ roofType: "flat", pitchDeg: 0 })).roofs[0]!;
    expect(roof.kind).toBe("outlet");
    expect(roof.gutterMm).toBeNull();
    expect(roof.downpipes.length).toBeGreaterThanOrEqual(2);
    expect(roof.problem).toBeUndefined();
  });

  it("says where the rain goes, never into a septic system", () => {
    const house = houseWithRoof({});
    const septic = { ...house, settings: { ...house.settings, site: { waste: "septic" as const } } };
    expect(deriveDrainage(septic).discharge).toMatch(/never into the septic system/);
  });
});
