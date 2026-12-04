import { describe, expect, it } from "vitest";
import { validateLoadPath, validateStructure } from "./helpers";
import { createEmptyHouse } from "@/core/samples/empty";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import { buildSampleHouse } from "@/systems/sample";
import type { HouseModel } from "@/core/model/types";
import { framedHouse, withElements } from "@/core/structure/test-fixtures";

const reduce = createReduce(architectureCommands);

describe("load path", () => {
  it("finds support under the sample's upper walls", () => {
    expect(validateLoadPath(buildSampleHouse())).toEqual([]);
  });

  it("treats a stacked lower bearing wall as support for the upper bearing wall", () => {
    const empty = createEmptyHouse();
    const lowerId = empty.levels[0]!.id;
    const upperId = "upper";
    let model: HouseModel = {
      ...empty,
      levels: [...empty.levels, { id: upperId, name: "Upper", elevationMm: 2700, heightMm: 2700, order: 1 }],
    };
    model = reduce(model, {
      type: "architecture.addWall",
      payload: {
        id: "lower_wall", levelId: lowerId, a: { x: 0, y: 0 }, b: { x: 6000, y: 0 },
        thicknessMm: 200, wallRole: "internal", isLoadBearing: true,
      },
    });
    model = reduce(model, {
      type: "architecture.addWall",
      payload: {
        id: "upper_wall", levelId: upperId, a: { x: 0, y: 0 }, b: { x: 6000, y: 0 },
        thicknessMm: 200, wallRole: "internal", isLoadBearing: true,
      },
    });

    expect(validateLoadPath(model)).toEqual([]);
  });

  it("counts a lower bearing wall beneath an upper post as support", () => {
    const model = withElements(framedHouse(), { id: "upper_post", kind: "post", systemId: "structure", levelId: "lvl_u", position: { x: 3000, y: 3100 }, sizeMm: 140, heightMm: 2700, material: "timber" });
    expect(validateLoadPath(model)).toEqual([]);
  });

  it("stays error-free on the sample", () => {
    const errors = validateStructure(buildSampleHouse()).filter((i) => i.severity === "error");
    expect(errors).toEqual([]);
  });
});
