import type { Command } from "@/core/commands/types";
import { reduceCore as core } from "@/core/commands/reducer";
import { applyCommands as apply } from "@/systems/commands";
import type { HouseModel } from "@/core/model/types";
import { autoCircuit, autoPlaceReceptacles, autoWireAll, makePanelElement } from "./auto";
import { isElectricalPanel } from "./elements";
import { panelsIn } from "./geometry";
import { gfciFixes } from "./gfci";

function applyGfciFixes(model: HouseModel): HouseModel {
  let next = model;
  for (const fix of gfciFixes(next)) next = core(next, fix);
  return next;
}

/** Pure seeder used by the `electrical.seed` command handler. */
export function seedElectricalOn(model: HouseModel): HouseModel {
  let next = model;
  for (const level of model.levels) {
    next = apply(next, autoPlaceReceptacles(next, level.id));
  }
  next = applyGfciFixes(next);
  if (panelsIn(next).length === 0) {
    const panel = makePanelElement(next, { mainAmps: 200, spaces: 40, name: "Main panel" });
    if (panel) next = core(next, { type: "element.add", payload: { element: panel } });
  }
  const panel = Object.values(next.elements).find(isElectricalPanel);
  if (!panel) return next;
  next = apply(next, autoCircuit(next, panel.id));
  next = apply(next, autoWireAll(next, panel.id));
  next = applyGfciFixes(next);
  return next;
}

/**
 * Returns commands that overlay a full electrical design onto `model`.
 * One undo step: the `electrical.seed` command recomputes from the live model.
 */
export function seedElectrical(model: HouseModel): Command[] {
  if (model.levels.length === 0) return [];
  return [{ type: "electrical.seed", payload: {} }];
}
