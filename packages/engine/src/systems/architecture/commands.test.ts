// This test checks a whole house: the architecture check reads the compiler's building, which the checks package gives the engine.
import "@hearth/checks";
import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { DEFAULTS } from "@/core/model/defaults";
import { createEmptyHouse } from "@/core/samples/empty";
import { mergeCommandHandlers, runAllValidation } from "@/core/registry";
import type { WallElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import { ANALYSIS_SYSTEMS } from "@/systems/analysis-registry";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS));

function withWall(role: WallElement["wallRole"] | undefined, thicknessMm?: number): WallElement {
  const house = createEmptyHouse("2026-01-01T00:00:00.000Z");
  const next = reduce(house, {
    type: "architecture.addWall",
    payload: { id: "w", levelId: house.levels[0]!.id, a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, ...(role ? { wallRole: role } : {}), ...(thicknessMm ? { thicknessMm } : {}) },
  });
  return next.elements.w as WallElement;
}

describe("a wall added without a thickness", () => {
  it("gets the external thickness when it is an outside wall", () => {
    expect(withWall("external").thicknessMm).toBe(DEFAULTS.wallThicknessExternalMm);
  });

  it("gets the internal thickness otherwise", () => {
    expect(withWall("internal").thicknessMm).toBe(DEFAULTS.wallThicknessInternalMm);
    expect(withWall("partition").thicknessMm).toBe(DEFAULTS.wallThicknessInternalMm);
    expect(withWall(undefined).thicknessMm).toBe(DEFAULTS.wallThicknessInternalMm);
  });

  it("keeps a thickness that was given", () => {
    expect(withWall("external", 300).thicknessMm).toBe(300);
    expect(withWall("internal", 150).thicknessMm).toBe(150);
  });

  it("is not called too thin for a build-up the stated thickness covers", () => {
    const box = (thicknessMm?: number): HouseModel => {
      let house = createEmptyHouse("2026-01-01T00:00:00.000Z");
      house = reduce(house, { type: "house.updateSettings", payload: { settings: { climate: "mixed" } } });
      const levelId = house.levels[0]!.id;
      const corners: [number, number, number, number][] = [[0, 0, 8000, 0], [8000, 0, 8000, 6000], [8000, 6000, 0, 6000], [0, 6000, 0, 0]];
      for (const [x, y, X, Y] of corners) house = reduce(house, { type: "architecture.addWall", payload: { levelId, a: { x, y }, b: { x: X, y: Y }, wallRole: "external", ...(thicknessMm ? { thicknessMm } : {}) } });
      return house;
    };
    const thin = (house: HouseModel) => runAllValidation(house, ANALYSIS_SYSTEMS).filter((i) => i.code === "arch.envelope.wall.thin");
    expect(thin(box())).toHaveLength(0);
    expect(thin(box(DEFAULTS.wallThicknessInternalMm))).toHaveLength(4);
  });
});
