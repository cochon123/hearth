export interface QuantityLine {
  id: string;
  systemId: string;
  kind: string;
  label: string;
  quantity: number;
  unit: string;
  elementIds: string[];
  /**
   * Catalogue price for one `unit`, in US dollars. Systems that know what
   * they are counting set it so the build sheet never falls back to a guess.
   */
  unitCostUsd?: number;
  /**
   * `false` for takeoff lines already paid for in another line (e.g. the
   * load-bearing share of the walls). Shown for the builder, never totalled.
   */
  priced?: boolean;
}

/**
 * The material list of a house, read off the compiler's building instead of the house shape.
 *
 * The compiler and the checks sit above the engine, so the engine cannot import them (see `building-checks.ts`): the checks package gives the reader when it is loaded
 * (`provideBuildingQuantities`). A list is never made by a reader that is missing: asking before one was given is an error, so a program that forgot to load the checks fails loudly instead of showing
 * a house with nothing to build.
 */
let reader: ((model: import("./model/types").HouseModel) => QuantityLine[]) | null = null;

export function provideBuildingQuantities(read: (model: import("./model/types").HouseModel) => QuantityLine[]): void {
  reader = read;
}

export function collectQuantities(model: import("./model/types").HouseModel): QuantityLine[] {
  if (!reader) throw new Error("The material list reads the compiler's building: load @hearth/checks before counting a house.");
  return reader(model);
}
