import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import { FURNISHING_TYPES } from "@/systems/furnishings/catalog";
import type { FurnishingElement } from "@/systems/furnishings/elements";
import { ELECTRICAL_DEVICE_TYPES } from "@/systems/electrical/elements";
import { HVAC_EQUIPMENT_TYPES } from "@/systems/hvac/elements";
import { FIXTURE_TYPES } from "@/systems/plumbing/types";
import { finishesFor } from "./catalog";
import { finishesCommands } from "./commands";
import { objectFinishDefault } from "./defaults";
import "./elements";
import { finishesForSurface, surfacePlacement } from "./parts";

const reduce = createReduce(finishesCommands);

const OBJECT_KEYS = [
  ...FURNISHING_TYPES.map((type) => `furnishings.object:${type}`),
  ...FIXTURE_TYPES.map((type) => `plumbing.fixture:${type}`),
  ...ELECTRICAL_DEVICE_TYPES.map((type) => `electrical.device:${type}`),
  ...HVAC_EQUIPMENT_TYPES.map((type) => `hvac.equipment:${type}`),
  "hvac.register:supply",
  "hvac.thermostat:thermostat",
];

function withPiece(objectType: string): HouseModel {
  const model = createEmptyHouse("2026-01-01T00:00:00.000Z");
  const piece: FurnishingElement = {
    id: "piece",
    kind: "furnishings.object",
    systemId: "furnishings",
    levelId: model.levels[0]!.id,
    objectType: objectType as FurnishingElement["objectType"],
    position: { x: 2000, y: 1500 },
    rotation: 0,
    widthMm: 1600,
    depthMm: 2000,
    heightMm: 500,
    elevationMm: 0,
  };
  return { ...model, elements: { ...model.elements, [piece.id]: piece } };
}

const set = (model: HouseModel, surface: "body" | "accent", materialId: string) =>
  reduce(model, { type: "finishes.set", payload: { hostId: "piece", surface, materialId } });

describe("what each part of a piece can be made of", () => {
  it("keeps every default inside its part, and every part inside its catalogue placement", () => {
    for (const key of OBJECT_KEYS) {
      const row = objectFinishDefault(key);
      if (!row) continue;
      for (const surface of ["body", "accent"] as const) {
        const options = finishesForSurface("object", surface, false, key);
        expect(options, `${key} ${surface}`).toContain(surface === "body" ? row.bodyMaterialId : row.accentMaterialId);
        const placement = surfacePlacement("object", surface, false, key)!;
        for (const id of options) expect(finishesFor(placement), `${key} ${surface} ${id}`).toContain(id);
      }
    }
  });

  it("refuses a glass bed and keeps the bedding in cloth", () => {
    const bed = withPiece("bed-queen");
    expect(() => set(bed, "accent", "glass-clear")).toThrow(/Clear glass does not belong on the bedding\. The bedding can be linen, velvet or bouclé\./);
    expect(() => set(bed, "body", "glass-clear")).toThrow(/does not belong on the frame/);
    expect(() => set(bed, "accent", "leather")).toThrow(/does not belong on the bedding/);
    expect(set(bed, "accent", "fabric-velvet").elements).toBeDefined();
    expect(set(bed, "body", "wood-walnut").elements).toBeDefined();
  });

  it("lets a table top be glass or stone, a worktop be quartz, and a mirror only glass", () => {
    expect(finishesForSurface("object", "body", false, "furnishings.object:coffee-table")).toEqual(expect.arrayContaining(["glass-clear", "marble"]));
    expect(finishesForSurface("object", "accent", false, "furnishings.object:coffee-table")).not.toContain("glass-clear");
    expect(finishesForSurface("object", "accent", false, "furnishings.object:base-cabinet")).toEqual(finishesFor("countertop"));
    expect(finishesForSurface("object", "body", false, "furnishings.object:floor-mirror")).toEqual(["glass-clear"]);
    expect(() => set(withPiece("sofa-3"), "body", "metal-steel")).toThrow(/does not belong on the upholstery/);
  });

  it("falls back to anything made for furniture when the piece is unknown", () => {
    expect(finishesForSurface("object", "body", false, "furnishings.object:spaceship")).toEqual([
      ...new Set([...finishesFor("furniture"), ...finishesFor("countertop")]),
    ]);
  });
});
