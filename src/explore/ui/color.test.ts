import { describe, expect, it } from "vitest";
import { COLOR_SWATCHES, hexToHsv, hsvToHex, normalizeHex, readableOn } from "./color";

describe("normalizeHex", () => {
  it("accepts short, long and hash-less forms", () => {
    expect(normalizeHex("#FA0")).toBe("#ffaa00");
    expect(normalizeHex("c0694a")).toBe("#c0694a");
    expect(normalizeHex("  #C0694A ")).toBe("#c0694a");
  });

  it("refuses what is not a colour", () => {
    expect(normalizeHex("blue")).toBeNull();
    expect(normalizeHex("#12")).toBeNull();
  });
});

describe("hsv conversion", () => {
  it("round-trips every curated swatch", () => {
    for (const swatch of COLOR_SWATCHES) {
      expect(hsvToHex(hexToHsv(swatch.hex))).toBe(swatch.hex);
    }
  });

  it("reads greys as unsaturated", () => {
    expect(hexToHsv("#808080").s).toBe(0);
    expect(hexToHsv("#000000").v).toBe(0);
  });
});

describe("readableOn", () => {
  it("picks dark marks on light colours and light on dark", () => {
    expect(readableOn("#f6f4ef")).toBe("#000000");
    expect(readableOn("#27385a")).toBe("#ffffff");
  });
});
