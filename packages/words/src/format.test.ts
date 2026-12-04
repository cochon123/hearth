/**
 * The formats, one table per language (docs/rebuild/step6-layouts.md, 2.3). The English rows are what the studio wrote before the words moved into tables, recorded from it: the chat's clock and its
 * hover label, the usage reset, the build sheet's money, lengths, areas, sizes and volumes in both units (the walkthrough's measuring tool and minimap write lengths this way), and counts.
 */
import { describe, expect, it } from "vitest";
import { formatArea, formatLength, formatSize as engineSize, formatVolume } from "@hearth/engine/src/core/geometry/units";
import { formatDateTime, formatMeasure, formatMoney, formatNumber, formatSize, formatWhen, formatWhenFull, pluralCategory } from "./format";
import { ledgerWords } from "./ledger";

const at = (y: number, m: number, d: number, h: number, min: number, s = 0) => new Date(y, m, d, h, min, s).getTime();
const NOW = at(2026, 8, 16, 14, 46);

describe("dates, in English", () => {
  it("say a moment relative to now: today, yesterday, this year, another year", () => {
    const cases: [number, string][] = [
      [at(2026, 8, 16, 9, 5), "9:05 AM"],
      [at(2026, 8, 16, 0, 0), "12:00 AM"],
      [at(2026, 8, 15, 23, 59), "yesterday at 11:59 PM"],
      [at(2026, 8, 15, 11, 42), "yesterday at 11:42 AM"],
      [at(2026, 8, 12, 11, 42), "9/12 11:42 AM"],
      [at(2026, 0, 1, 7, 3), "1/1 7:03 AM"],
      [at(2025, 11, 31, 18, 30), "12/31/2025 6:30 PM"],
      [at(2024, 1, 29, 12, 0), "2/29/2024 12:00 PM"],
    ];
    for (const [when, said] of cases) expect(formatWhen(when, { lang: "en", now: NOW })).toBe(said);
    expect(formatWhen({ at: at(2026, 8, 15, 11, 42) }, { lang: "en", now: NOW })).toBe("yesterday at 11:42 AM");
    expect(formatWhen(0, { now: NOW })).toBe("");
    expect(formatWhen(Number.NaN, { now: NOW })).toBe("");
  });

  it("say a moment in full, with the day's ordinal and the month's name", () => {
    const days: [number, string][] = [[1, "1st"], [2, "2nd"], [3, "3rd"], [4, "4th"], [11, "11th"], [12, "12th"], [13, "13th"], [21, "21st"], [22, "22nd"], [23, "23rd"], [24, "24th"]];
    for (const [day, ordinal] of days) expect(formatWhenFull(at(2026, 8, day, 14, 46), { lang: "en" })).toBe(`2:46 PM, ${ordinal} September 2026`);
    expect(formatWhenFull(at(2026, 7, 31, 14, 46), { lang: "en" })).toBe("2:46 PM, 31st August 2026");
    const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    months.forEach((month, m) => expect(formatWhenFull(at(2026, m, 5, 9, 0), { lang: "en" })).toBe(`9:00 AM, 5th ${month} 2026`));
  });

  it("keep another locale's clock where a screen asks for it, and the language's words around it", () => {
    expect(formatWhen(at(2026, 8, 15, 14, 42), { lang: "en", locale: "fr-CA", now: NOW })).toBe("yesterday at 14 h 42");
    expect(formatWhenFull(at(2026, 8, 1, 14, 46), { lang: "en", locale: "fr-CA" })).toBe("14 h 46, 1st September 2026");
  });

  it("write a date and time in the short numeric format", () => {
    expect(formatDateTime(new Date("2026-09-16T14:46:00"), { lang: "en" })).toBe("9/16/2026, 2:46:00 PM");
    expect(formatDateTime(at(2026, 0, 2, 3, 4, 5), { lang: "en" })).toBe("1/2/2026, 3:04:05 AM");
  });
});

describe("money, in English", () => {
  it("writes the build sheet's amounts in their currency", () => {
    const rows: [string, number, string, string][] = [
      ["USD", 12400, "$12,400", "$12,400.00"],
      ["USD", 0, "$0", "$0.00"],
      ["USD", 1234.567, "$1,235", "$1,234.57"],
      ["USD", -50.5, "-$51", "-$50.50"],
      ["USD", 1e6, "$1,000,000", "$1,000,000.00"],
      ["CAD", 12400, "CA$12,400", "CA$12,400.00"],
      ["CAD", -50.5, "-CA$51", "-CA$50.50"],
      ["EUR", 1234.567, "€1,235", "€1,234.57"],
      ["GBP", 12400, "£12,400", "£12,400.00"],
    ];
    for (const [currency, amount, whole, precise] of rows) {
      expect(formatMoney({ amount, currency }, { lang: "en", whole: true })).toBe(whole);
      expect(formatMoney({ amount, currency }, { lang: "en" })).toBe(precise);
    }
  });
});

describe("measures, in English", () => {
  it("write lengths in metres or feet and inches", () => {
    const rows: [number, string, string, string, string][] = [
      [0, "0.00 m", "0.0 m", "0 m", `0'-0"`],
      [1, "0.00 m", "0.0 m", "0 m", `0'-0"`],
      [999, "1.00 m", "1.0 m", "1 m", `3'-3"`],
      [3600, "3.60 m", "3.6 m", "4 m", `11'-10"`],
      [12345.6, "12.35 m", "12.3 m", "12 m", `40'-6"`],
      [-250, "-0.25 m", "-0.3 m", "-0 m", `−0'-10"`],
      [304.8, "0.30 m", "0.3 m", "0 m", `1'-0"`],
      [3657.6, "3.66 m", "3.7 m", "4 m", `12'-0"`],
      [152.4, "0.15 m", "0.2 m", "0 m", `0'-6"`],
    ];
    for (const [mm, two, one, none, imperial] of rows) {
      expect(formatMeasure({ value: mm, unit: "mm" }, { lang: "en" })).toBe(two);
      expect(formatMeasure({ value: mm, unit: "mm" }, { lang: "en", digits: 1 })).toBe(one);
      expect(formatMeasure({ value: mm, unit: "mm" }, { lang: "en", digits: 0 })).toBe(none);
      expect(formatMeasure({ value: mm, unit: "mm" }, { lang: "en", units: "imperial" })).toBe(imperial);
    }
  });

  it("write areas in square metres or square feet, and volumes", () => {
    const rows: [number, string, string, string][] = [
      [0, "0.0 m²", "0.0 ft²", "0.00 m²"],
      [1e6, "1.0 m²", "10.8 ft²", "1.00 m²"],
      [35.8e6, "35.8 m²", "385.3 ft²", "35.80 m²"],
      [12345, "0.0 m²", "0.1 ft²", "0.01 m²"],
    ];
    for (const [mm2, metric, imperial, two] of rows) {
      expect(formatMeasure({ value: mm2, unit: "mm2" }, { lang: "en" })).toBe(metric);
      expect(formatMeasure({ value: mm2, unit: "mm2" }, { lang: "en", units: "imperial" })).toBe(imperial);
      expect(formatMeasure({ value: mm2, unit: "mm2" }, { lang: "en", digits: 2 })).toBe(two);
    }
    expect(formatMeasure({ value: 128.75, unit: "m2" }, { lang: "en", units: "imperial" })).toBe("1385.9 ft²");
    expect(formatMeasure({ value: 12, unit: "m3" }, { lang: "en" })).toBe("12 m³");
    expect(formatMeasure({ value: 12, unit: "m3" }, { lang: "en", units: "imperial" })).toBe("424 ft³");
    expect(formatMeasure({ value: 0.4, unit: "m3" }, { lang: "en", units: "imperial" })).toBe("14 ft³");
  });

  it("write small sizes the way trades say them", () => {
    const rows: [number, string, string][] = [[760, "760 mm", `30"`], [38.1, "38 mm", `1 1/2"`], [6.35, "6 mm", `1/4"`], [914.4, "914 mm", `3'-0"`], [2032, "2032 mm", `6'-8"`], [0, "0 mm", `0"`]];
    for (const [mm, metric, imperial] of rows) {
      expect(formatSize(mm, { lang: "en" })).toBe(metric);
      expect(formatSize(mm, { lang: "en", units: "imperial" })).toBe(imperial);
    }
  });

  it("say what the engine's display helpers say, on a sweep of values", () => {
    for (let mm = -5000; mm <= 60000; mm += 0.5 + Math.abs(mm) / 37) {
      for (const units of ["metric", "imperial"] as const) {
        expect(formatMeasure({ value: mm, unit: "mm" }, { lang: "en", units })).toBe(formatLength(mm, units));
        expect(formatMeasure({ value: mm, unit: "mm" }, { lang: "en", units, digits: 1 })).toBe(formatLength(mm, units, 1));
        expect(formatMeasure({ value: mm * 1000, unit: "mm2" }, { lang: "en", units })).toBe(formatArea(mm * 1000, units));
        expect(formatSize(mm / 10, { lang: "en", units })).toBe(engineSize(mm / 10, units));
        expect(formatMeasure({ value: mm / 100, unit: "m3" }, { lang: "en", units })).toBe(formatVolume(mm / 100, units));
      }
    }
    expect(formatMeasure({ value: 1005, unit: "mm" }, { lang: "en" })).toBe(formatLength(1005));
  });

  it("use the language's separators in another locale", () => {
    const spaced = (text: string) => text.replace(/\s/g, " ");
    expect(formatMeasure({ value: 3200, unit: "mm" }, { lang: "en", locale: "fr-CA" })).toBe("3,20 m");
    expect(formatMeasure({ value: -250, unit: "mm" }, { lang: "en", locale: "fr-CA" })).toBe("-0,25 m");
    expect(spaced(formatNumber(1234.56, { lang: "en", locale: "fr-CA" }))).toBe("1 234,56");
    expect(spaced(formatMoney({ amount: 1234.56, currency: "CAD" }, { lang: "en", locale: "fr-CA" }))).toBe("1 234,56 $");
  });
});

describe("counts, in English", () => {
  it("take the plural forms of the language: 0, 1, 2 and many", () => {
    expect([0, 1, 2, 5, 1000].map((n) => pluralCategory(n, { lang: "en" }))).toEqual(["other", "one", "other", "other", "other"]);
    expect([0, 1, 2, 1000].map((n) => pluralCategory(n, { lang: "en", locale: "fr-CA" }))).toEqual(["one", "one", "other", "other"]);
    expect(ledgerWords.t("loss.also", { also: 1 }, "en")).toBe("One other change was made here.");
    expect(ledgerWords.t("loss.also", { also: 2 }, "en")).toBe("2 other changes were made here.");
    expect(ledgerWords.t("loss.also", { also: 1234 }, "en")).toBe("1234 other changes were made here.");
  });

  it("write numbers in the language's format", () => {
    expect([0, 999, 1500, 12000, 1234567].map((homes) => `${formatNumber(Math.floor(homes / 1000), { lang: "en" })},000`)).toEqual(["0,000", "0,000", "1,000", "12,000", "1,234,000"]);
    expect(formatNumber(1234567, { lang: "en" })).toBe("1,234,567");
  });
});
