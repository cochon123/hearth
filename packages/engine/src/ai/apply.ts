import { createReduce } from "@/core/commands/reducer";
import type { Command } from "@/core/commands/types";
import type { HouseModel } from "@/core/model/types";
import { mergeCommandHandlers } from "@/core/registry";
import { ENGINE_SYSTEMS } from "@/systems/analysis-registry";

const reduce = createReduce(mergeCommandHandlers(ENGINE_SYSTEMS));

export function applyCommandsToClone(
  model: HouseModel,
  commands: readonly Command[],
): HouseModel {
  let next = structuredClone(model);
  for (const command of commands) {
    next = reduce(next, command);
  }
  return next;
}
