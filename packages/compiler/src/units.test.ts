/**
 * The painters write in the house's own units: millimetres and metres, or feet and inches. The building is the same; only the writing changes. The sheet, elevations and sections:
 * drawings/units.test.ts.
 */
import { describe, expect, it } from "vitest";
import { areaText, compile, lengthText, levelText, planDrawing, rectangleSizeText, scaleText, type Prim } from "./index";
import { loadHouse } from "./houses";

const texts = (prims: readonly Prim[], role: string) => prims.filter((p) => p.role === role).map((p) => (p as { text: string }).text);
const b = compile(loadHouse("slice").head);
const ground = b.storeys[0]!.id;
const FEET = /^−?\d+'-\d{1,2}"$/;

describe("a measure in the house's own units", () => {
  it("writes a length as whole millimetres, or as feet and whole inches (the true minus for a negative one)", () => {
    expect(lengthText(32000)).toBe("3200");
    expect(lengthText(32000, "imperial")).toBe(`10'-6"`);
    expect(lengthText(3048, "imperial")).toBe(`1'-0"`);
    expect(lengthText(3047, "imperial")).toBe(`1'-0"`);
    // 11.6 inches is 12 and carries into the feet
    expect(lengthText(2946, "imperial")).toBe(`1'-0"`);
    expect(lengthText(-1524, "imperial")).toBe(`−0'-6"`);
  });

  it("writes an area to a tenth of a square metre, or in whole square feet, and a rectangle's size in metres or in feet and inches", () => {
    expect(areaText(35.84)).toBe("35.8 m²");
    expect(areaText(35.84, "imperial")).toBe("386 sq ft");
    expect(rectangleSizeText(58500, 68000)).toBe("5.85 x 6.80 m");
    expect(rectangleSizeText(58500, 68000, "imperial")).toBe(`19'-2" x 22'-4"`);
  });

  it("writes a level as metres from the datum, always signed, or in feet and inches; the metric text is what the compiler always wrote", () => {
    expect(levelText(27000)).toBe("+2.700");
    expect(levelText(-5500)).toBe("-0.550");
    expect(levelText(27000, "imperial")).toBe(`8'-10"`);
  });

  it("names a scale as the printed set does: 1:50, and the architect's scale for a ratio that has one", () => {
    expect(scaleText(50)).toBe("1:50");
    expect(scaleText(48, "imperial")).toBe(`1/4" = 1'-0"`);
    expect(scaleText(96, "imperial")).toBe(`1/8" = 1'-0"`);
    expect(scaleText(50, "imperial")).toBe("1:50");
  });
});

describe("a plan in feet and inches", () => {
  const metric = planDrawing(b, ground, { ratio: 50 });
  const imperial = planDrawing(b, ground, { ratio: 48, units: "imperial" });

  it("writes every dimension in feet and inches, every room's area in square feet and its size in feet and inches, and no metre", () => {
    const figures = texts(imperial.prims, "dim-figure");
    expect(figures.length).toBeGreaterThan(0);
    for (const f of figures) expect(f, f).toMatch(FEET);
    const areas = texts(imperial.prims, "room-area");
    expect(areas.length).toBeGreaterThan(0);
    for (const a of areas) expect(a, a).toMatch(/^\d+ sq ft$/);
    for (const s of texts(imperial.prims, "room-size")) expect(s, s).toMatch(/^\d+'-\d+" x \d+'-\d+"$/);
    expect(imperial.units).toBe("imperial");
    expect(metric.units).toBe("metric");
    expect(texts(metric.prims, "room-area").every((a) => /m²$/.test(a))).toBe(true);
  });

  it("is the same house: the same rooms named, the same figures placed, nothing more lost", () => {
    expect(texts(imperial.prims, "room-name").sort()).toEqual(texts(metric.prims, "room-name").sort());
    expect(imperial.placed).toBeGreaterThanOrEqual(metric.placed - 2);
  });
});
