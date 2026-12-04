import { createReduce } from "@/core/commands/reducer";
import { mergeCommandHandlers } from "@/core/registry";
import { createSampleHouse } from "@/core/samples/two-storey";
import { createNotASquareHouse } from "@/core/samples/not-a-square";
import { seedNotASquarePlumbing } from "./plumbing/seed";
import { seedNotASquareFurnishings } from "./furnishings/seed";
import { seedNotASquareHvac } from "./hvac/seed";
import { seedElectrical } from "./electrical/seed";
import type { HouseModel } from "@/core/model/types";
import { ENGINE_SYSTEMS } from "./analysis-registry";

const reduce = createReduce(mergeCommandHandlers(ENGINE_SYSTEMS));

/**
 * Fully designed Willow Street sample: architecture + structure, then each
 * registered module's `seed` applied in registry order (furnishings → plumbing
 * → electrical → HVAC) through the pure reducer.
 *
 * Lives here rather than `core/samples` so core never imports the systems
 * registry (that import is cyclic: systems → core).
 */
export function buildSampleHouse(now = new Date().toISOString()): HouseModel {
  let model = createSampleHouse(now);
  for (const system of ENGINE_SYSTEMS) {
    const commands = system.seed?.(model) ?? [];
    for (const command of commands) {
      model = reduce(model, command);
    }
  }
  return model;
}

/**
 * The house people see when they start from the sample: "Not a Square",
 * designed and plumbed to pass every architecture and plumbing check.
 */
export function buildDefaultHouse(now = new Date().toISOString()): HouseModel {
  let model = createNotASquareHouse(now);
  for (const seed of [seedNotASquareFurnishings, seedNotASquarePlumbing, seedElectrical, seedNotASquareHvac]) {
    for (const command of seed(model)) model = reduce(model, command);
  }
  return model;
}
