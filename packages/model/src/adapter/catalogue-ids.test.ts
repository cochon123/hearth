import { describe, expect, it } from "vitest";
import { FINISH_MATERIAL_IDS as ENGINE_FINISHES } from "@hearth/engine/src/systems/finishes/catalog";
import { FURNISHING_TYPES as ENGINE_FURNISHINGS } from "@hearth/engine/src/systems/furnishings/catalog";
import { specFor } from "@hearth/engine/src/systems/plumbing/catalog";
import type { FixtureType } from "@hearth/engine/src/systems/plumbing/types";
import { CATALOGUE, FINISH_MATERIAL_IDS, FURNISHING_KINDS } from "../catalogue";

describe("the model's ids for finish materials and furnishing kinds", () => {
  it("are the engine's own: a material or a piece the collection has is not reported as unknown, and one it lacks is", () => {
    expect([...FINISH_MATERIAL_IDS].sort()).toEqual([...ENGINE_FINISHES].sort());
    expect([...FURNISHING_KINDS].sort()).toEqual([...ENGINE_FURNISHINGS].sort());
  });
});

describe("the four utility kinds the code's table has no row for", () => {
  it("are the engine's own catalogue's: the size, the water they draw, no drainage load", () => {
    for (const kind of ["water-heater", "hose-bib", "water-service", "sewer-connection"] as const) {
      const mine = CATALOGUE[kind]!;
      const theirs = specFor(kind as FixtureType);
      expect(mine.width, kind).toBe(theirs.widthMm * 10);
      expect(mine.depth, kind).toBe(theirs.depthMm * 10);
      expect(mine.demand.cold, kind).toBe(theirs.cold);
      expect(mine.demand.hot, kind).toBe(theirs.hot);
      expect(mine.demand.drainageFixtureUnits, kind).toBe(theirs.dfu);
    }
  });
});
