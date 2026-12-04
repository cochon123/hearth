import { reduceCore } from "@/core/commands/reducer";
import type { Command } from "@/core/commands/types";
import type { HouseElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";

export function addElement(model: HouseModel, element: HouseElement): HouseModel {
  return reduceCore(model, { type: "element.add", payload: { element } });
}

export function applyCommands(model: HouseModel, commands: readonly Command[]): HouseModel {
  let next = model;
  for (const command of commands) next = reduceCore(next, command);
  return next;
}
