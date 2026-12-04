import { describe, expect, it } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import { describeDaylight, formatClock, formatExposure, formatSliderValue } from "./format";

function houseIn(units: "metric" | "imperial"): HouseModel {
  const house = createEmptyHouse();
  return { ...house, settings: { ...house.settings, units } };
}

describe("formatSliderValue", () => {
  it("shows lengths in the house's own units", () => {
    expect(formatSliderValue(houseIn("metric"), "mm", 2400)).toBe("2.40 m");
    expect(formatSliderValue(houseIn("imperial"), "mm", 2438.4)).toMatch(/8\s?(ft|')/);
  });

  it("shows areas in the house's own units", () => {
    expect(formatSliderValue(houseIn("metric"), "m2", 12)).toMatch(/12(\.0)?\s?m/);
    expect(formatSliderValue(houseIn("imperial"), "m2", 10)).toMatch(/108|107/);
  });

  it("formats angles, percentages, clock times and plain numbers", () => {
    const house = houseIn("metric");
    expect(formatSliderValue(house, "deg", 44.6)).toBe("45°");
    expect(formatSliderValue(house, "%", 72.2)).toBe("72%");
    expect(formatSliderValue(house, "h", 15.5)).toBe("3:30 pm");
    expect(formatSliderValue(house, undefined, 1.234)).toBe("1.23");
  });
});

describe("formatClock", () => {
  it("reads midnight and noon the way people say them", () => {
    expect(formatClock(0)).toBe("12:00 am");
    expect(formatClock(12)).toBe("12:00 pm");
    expect(formatClock(5.25)).toBe("5:15 am");
    expect(formatClock(21.5)).toBe("9:30 pm");
  });
});

describe("formatExposure", () => {
  it("signs the stops", () => {
    expect(formatExposure(0)).toBe("0");
    expect(formatExposure(0.5)).toBe("+0.5");
    expect(formatExposure(-1)).toBe("−1");
  });
});

describe("describeDaylight", () => {
  it("names the part of the day in plain words", () => {
    expect(describeDaylight(6)).toBe("Early morning");
    expect(describeDaylight(9)).toBe("Morning");
    expect(describeDaylight(12.5)).toBe("Midday");
    expect(describeDaylight(15.5)).toBe("Afternoon");
    expect(describeDaylight(17.5)).toBe("Late afternoon");
    expect(describeDaylight(19.5)).toBe("Evening");
    expect(describeDaylight(22)).toBe("Night");
    expect(describeDaylight(2)).toBe("Night");
  });

  it("wraps around midnight", () => {
    expect(describeDaylight(24)).toBe("Night");
    expect(describeDaylight(-1)).toBe("Night");
  });
});
