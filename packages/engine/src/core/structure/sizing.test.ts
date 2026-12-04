import { describe, expect, it } from "vitest";
import { minLintelDepthMm, sizedLintel } from "./lintel";
import {
  MAX_CEILING_JOIST_SPAN_MM,
  MAX_JOIST_SPAN_MM,
  MAX_PITCHED_ROOF_SPAN_MM,
  maxRoofSpanMm,
  minBeamDepthMm,
  minPostSizeMm,
} from "./sizing";

describe("beam sizing", () => {
  it("needs more depth for a longer span and for a floor than for the roof alone", () => {
    for (const material of ["timber", "lvl", "steel"] as const) {
      expect(minBeamDepthMm(material, 4000, "floor")).toBeGreaterThan(minBeamDepthMm(material, 4000, "roof"));
      expect(minBeamDepthMm(material, 5000, "floor")).toBeGreaterThan(minBeamDepthMm(material, 3000, "floor"));
    }
  });

  it("rounds up to a buildable step and never goes below the material minimum", () => {
    expect(minBeamDepthMm("lvl", 3900, "floor")).toBe(330);
    expect(minBeamDepthMm("lvl", 3900, "roof")).toBe(250);
    expect(minBeamDepthMm("lvl", 500, "floor")).toBe(140);
    expect(minBeamDepthMm("steel", 500, "roof")).toBe(100);
  });

  it("steel needs less depth than timber for the same span", () => {
    expect(minBeamDepthMm("steel", 4000, "floor")).toBeLessThan(minBeamDepthMm("timber", 4000, "floor"));
  });

  it("keeps headers sized exactly as before", () => {
    expect(minLintelDepthMm("lvl", 1500)).toBe(140);
    expect(minLintelDepthMm("lvl", 3000)).toBe(270);
    expect(minLintelDepthMm("timber", 3000)).toBe(320);
    expect(minLintelDepthMm("steel", 3000)).toBe(160);
    expect(minLintelDepthMm("concrete", 1800)).toBe(200);
    expect(sizedLintel(2400)).toEqual({ material: "lvl", depthMm: 220, bearingMm: 150 });
  });
});

describe("post sizing", () => {
  it("widens with height and with storeys carried", () => {
    expect(minPostSizeMm("timber", 2700, 0)).toBe(140);
    expect(minPostSizeMm("timber", 2700, 2)).toBe(190);
    expect(minPostSizeMm("timber", 3600, 0)).toBe(180);
    expect(minPostSizeMm("timber", 2700, 3)).toBeGreaterThan(minPostSizeMm("timber", 2700, 2));
    expect(minPostSizeMm("steel", 2700, 0)).toBe(80);
    expect(minPostSizeMm("steel", 2700, 2)).toBe(120);
  });
});

describe("span limits", () => {
  it("keeps the documented limits ordered", () => {
    expect(MAX_JOIST_SPAN_MM).toBeGreaterThanOrEqual(4200);
    expect(MAX_JOIST_SPAN_MM).toBeLessThanOrEqual(4800);
    expect(MAX_CEILING_JOIST_SPAN_MM).toBeGreaterThanOrEqual(MAX_JOIST_SPAN_MM);
    expect(MAX_PITCHED_ROOF_SPAN_MM).toBeGreaterThan(MAX_CEILING_JOIST_SPAN_MM);
    expect(maxRoofSpanMm("hip")).toBe(MAX_PITCHED_ROOF_SPAN_MM);
    expect(maxRoofSpanMm("gable")).toBe(MAX_PITCHED_ROOF_SPAN_MM);
    expect(maxRoofSpanMm("flat")).toBe(MAX_CEILING_JOIST_SPAN_MM);
    expect(maxRoofSpanMm("shed")).toBe(MAX_CEILING_JOIST_SPAN_MM);
  });
});
