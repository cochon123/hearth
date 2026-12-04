import { sortedLevels, type HouseModel } from "@/core/model/types";
import { serviceSpace } from "@/systems/services/space";
import type { Point2 } from "@/core/geometry/points";
import {
  analyzeDrain,
  analyzeSupply,
  stablePlumbingContext,
  stackGroups as stackGroupsIn,
  stackStopsUnder as stackStopsUnderIn,
  ventStatusIn,
  type DrainNetwork,
  type PlumbingContext,
  type StackGroup,
  type SupplyNetwork,
  type VentStatus,
} from "./analysis";
import { isPlumbingFixture, isPlumbingRun, isPlumbingStack } from "./elements";

/**
 * How a house's pipes actually join up, asked of a house's elements. The algorithms are `analysis.ts`'s, which run on plain facts: here the facts are read off the elements, and the same
 * algorithms run on the compiled building in `@hearth/compiler`. These entry points are for what still holds the old shape (the editor's commands, the routing, the tools).
 */
export * from "./analysis";

const contexts = new WeakMap<HouseModel, PlumbingContext>();

/** The facts of a house's plumbing, read off its elements once for each version of the house. */
export function plumbingContext(model: HouseModel): PlumbingContext {
  let ctx = contexts.get(model);
  if (!ctx) {
    const elements = Object.values(model.elements);
    ctx = stablePlumbingContext({
      levels: sortedLevels(model).map((l, order) => ({ id: l.id, name: l.name, elevationMm: l.elevationMm, order })),
      fixtures: elements.filter(isPlumbingFixture),
      runs: elements.filter(isPlumbingRun),
      stacks: elements.filter(isPlumbingStack),
      outside: (levelId: string, p: Point2) => serviceSpace(model, levelId).classifyShell(p, "floor").kind === "outside",
    });
    contexts.set(model, ctx);
  }
  return ctx;
}

export const drainNetwork = (model: HouseModel): DrainNetwork => analyzeDrain(plumbingContext(model));
export const supplyNetwork = (model: HouseModel): SupplyNetwork => analyzeSupply(plumbingContext(model));
export const stackGroups = (model: HouseModel): StackGroup[] => stackGroupsIn(plumbingContext(model));
export const stackStopsUnder = (model: HouseModel, group: StackGroup) => stackStopsUnderIn(plumbingContext(model), group);
export const ventStatus = (model: HouseModel, fixtureId: string, trapArmLimit: (d: number) => number): VentStatus => ventStatusIn(plumbingContext(model), fixtureId, trapArmLimit);
