/**
 * What the tests of the compile path share: the compiler's modules, a house opened on the new model's history, and an edit made to it the way the studio makes one (the old reducer gives the
 * command its meaning, the history takes it as a transaction).
 */
import { createReduce } from "@/core/commands/reducer";
import { mergeCommandHandlers } from "@/core/registry";
import { ANALYSIS_SYSTEMS } from "@/systems/analysis-registry";
import type { Command } from "@/core/commands/types";
import type { HouseModel } from "@/core/model/types";
import { applyCommands, openOld, type Live } from "@hearth/model/live";
import type { Parts } from "./compile-view";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS));

export async function parts(): Promise<Parts> {
  const [live, adapter, c] = await Promise.all([import("@hearth/model/live"), import("@hearth/model/adapter"), import("@hearth/compiler")]);
  return { importHouse: adapter.importHouse, compile: c.compile, compileFull: c.compileFull, compileIncremental: c.compileIncremental, revisionOf: live.revisionOf, changesSince: live.changesSince, shapeIdsOf: live.shapeIdsOf, planDrawing: c.planDrawing, planBody: c.planBody };
}

/** An old house opened on a history. */
export function open(house: HouseModel): Live {
  const opened = openOld(house);
  if (!opened.ok) throw new Error(opened.reason);
  return opened.live;
}

/** One edit, as the studio makes it: the next `Live`. */
export function edit(live: Live, command: Command, label = "an edit"): Live {
  return applyCommands(live, [command], reduce, { label }).live;
}

export const aWindow = (house: HouseModel) => Object.values(house.elements).find((e) => e.kind === "window") as unknown as { id: string; offsetMm: number; widthMm: number };
export const slide = (id: string, offsetMm: number): Command => ({ type: "element.update", payload: { id, patch: { offsetMm } } }) as Command;
