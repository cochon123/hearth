import { describe, expect, it } from "vitest";
import { defineIssue } from "@/core/validation";
import { createEmptyHouse } from "@/core/samples/empty";
import { placedHouse } from "@/core/readiness/test-house";
import {
  exportGate,
  exportGateCopy,
  STUDIO_EXPORT_OPTIONS,
} from "./studio-export";
import { simpleLayout } from "@/shell/layouts/simple";

const error = defineIssue({
  code: "electrical.gfci.missing",
  systemId: "electrical",
  severity: "error",
  message: "Kitchen outlet is not GFCI-protected.",
  elementIds: ["rec_1"],
  levelId: "lvl_1",
});

const note = defineIssue({
  code: "hvac.duct.long",
  systemId: "hvac",
  severity: "info",
  message: "A duct run is quite long.",
  elementIds: ["duct_1"],
  levelId: "lvl_1",
});

describe("studio export gate", () => {
  it("lists formats the person chooses first", () => {
    expect(STUDIO_EXPORT_OPTIONS.map((row) => row.kind)).toEqual([
      "hearth",
      "svg",
      "dxf",
      "csv",
      "print",
      "freecad",
      "revit",
    ]);
    expect(STUDIO_EXPORT_OPTIONS.every((row) => row.label.length > 0)).toBe(true);
  });

  it("keeps Simple's deliver menu to four plain choices", () => {
    expect(STUDIO_EXPORT_OPTIONS.filter((row) => simpleLayout.actions.has(`export.${row.kind}` as const)).map((row) => row.kind)).toEqual([
      "hearth",
      "svg",
      "csv",
      "print",
    ]);
  });

  it("asks about blocking findings, never about notes or warnings alone", () => {
    const house = placedHouse();
    expect(exportGate(house, [error, note], []).needsAttention).toBe(true);
    expect(exportGate(house, [note], []).needsAttention).toBe(false);
    expect(exportGate(house, [error], [error.groupKey ?? error.id]).needsAttention).toBe(false);
  });

  it("asks when Hearth was never told where the house stands", () => {
    const house = createEmptyHouse();
    const gate = exportGate(house, [], []);
    expect(gate.needsAttention).toBe(true);
    expect(gate.reasons.map((r) => r.code)).toEqual(expect.arrayContaining(["location", "lot", "soil", "services"]));
  });

  it("offers both ways out in plain words", () => {
    const copy = exportGateCopy(exportGate(placedHouse(), [error], []));
    expect(copy).toMatch(/fix it with ai/i);
    expect(copy).toMatch(/export anyway/i);
    expect(exportGateCopy(exportGate(placedHouse(), [note], []))).toBe("The plan looks clear.");
    expect(copy).not.toMatch(/\b(diff|terminal|file|command)\b/i);
  });
});
