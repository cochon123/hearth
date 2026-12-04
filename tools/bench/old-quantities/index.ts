/**
 * The material list as it was counted off the house shape, system by system: the code `quantities.ts` of each system under `packages/engine/src/systems` held until the material list moved onto the building, kept here so that
 * the list now can be held to it. It is the oracle of `quantities-frozen.test.ts` and of `quantities-reasons.ts`: the frozen list (`packages/quantities/fixtures/lines-old.json`) is what it gave on the 25
 * houses, and a reason for a difference recomputes the old figure with it, on the house as drawn and on the house as the building has it. Nothing at run time reads it.
 */
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import type { QuantityLine } from "@hearth/engine/src/core/quantities";
import { architectureQuantities } from "./architecture";
import { electricalQuantities } from "./electrical";
import { finishesQuantities } from "./finishes";
import { furnishingsQuantities } from "./furnishings";
import { hvacQuantities } from "./hvac";
import { plumbingQuantities } from "./plumbing";
import { structureQuantities } from "./structure";

/** The systems in the order the build sheet lists them (`ANALYSIS_SYSTEMS`). */
export const OLD_SYSTEMS: readonly { id: string; quantities: (model: HouseModel) => QuantityLine[] }[] = [
  { id: "architecture", quantities: architectureQuantities },
  { id: "furnishings", quantities: furnishingsQuantities },
  { id: "structure", quantities: structureQuantities },
  { id: "plumbing", quantities: plumbingQuantities },
  { id: "electrical", quantities: electricalQuantities },
  { id: "hvac", quantities: hvacQuantities },
  { id: "finishes", quantities: finishesQuantities },
];

/** The old list of a house. */
export function oldQuantities(model: HouseModel): QuantityLine[] {
  return OLD_SYSTEMS.flatMap((s) => s.quantities(model));
}
