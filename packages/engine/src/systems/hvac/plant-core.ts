/** What the heating and cooling plant of a house can deliver, from the equipment's own numbers. */

export interface PlantUnit {
  kind: string;
  /** Rated capacity, watts, where the unit says it. */
  capacityW?: number;
  capacityBtuh?: number;
  cfm?: number;
}

const NO_COOLING = new Set(["furnace", "exhaust-fan", "range-hood", "erv"]);
const BTUH_TO_W = 0.29307107;

/** What one unit cools, watts: its rating in watts or in BTU an hour, else (for a unit that only says its air) 6.5 W for each cubic foot a minute. A furnace, a fan and a hood do not cool. */
export function coolingWattsOf(unit: PlantUnit): number {
  if (NO_COOLING.has(unit.kind)) return 0;
  if (unit.capacityW && unit.capacityW > 0) return unit.capacityW;
  if (unit.capacityBtuh && unit.capacityBtuh > 0) return unit.capacityBtuh * BTUH_TO_W;
  if (unit.cfm && unit.cfm > 0) return unit.cfm * 6.5;
  return 0;
}

/** The cooling of the whole plant: every outdoor mini-split and heat pump, and the air handler when no heat pump is there to cool for it. */
export function plantCoolingIn(units: readonly PlantUnit[]): number {
  const sum = (kind: string) => units.filter((u) => u.kind === kind).reduce((s, u) => s + coolingWattsOf(u), 0);
  const heatPumps = units.filter((u) => u.kind === "heat-pump-outdoor");
  let cooling = sum("mini-split-outdoor") + sum("heat-pump-outdoor");
  if (heatPumps.length === 0) cooling += sum("air-handler");
  return cooling;
}
