import { noteQuietFallback } from "@hearth/engine/src/core/quiet-fallbacks";
import { runAllValidation } from "@hearth/engine/src/core/registry";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import type { Issue } from "@hearth/engine/src/core/validation/types";
import type { ResolvedBuilding } from "@hearth/compiler";
import type { LedgerFacts, LostFact } from "./building-facts";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";

/**
 * What every generator reads. Built once per ledger.
 *
 * `model` is the house as drawn (the checks and the generators that have not moved onto the building read it); `building` is what the compiler makes of it, and is where what carries load and what a
 * member rests on are measured. Plumbing and electrical read the compiled products and catalogue values.
 */
export interface LedgerContext {
  model: HouseModel;
  /** Today's findings, normalised and sorted, as `runAllValidation` returns them. */
  issues: readonly Issue[];
  /** The building the compiler makes of the house's document, and the way back from its ids to the shape's. The structure, plumbing and electrical generators measure from it. */
  building: BuildingOfHouse | null;
}

/** The building of a house: what the compiler resolved from the house's document, and how to say a building id as the shape's. */
export interface BuildingOfHouse {
  building: ResolvedBuilding;
  /** A building id (a wall's piece, a storey) as the id the shape draws it by; any other id is the same on both sides. */
  back: (id: string) => string;
  /** The other way: a shape id as the building's (a wall is its first piece, a level the storey that stands for it). Obligations are named by the building's ids. */
  forward: (id: string) => string;
  /** What the checks measured on the building, for the generators that have moved onto it. */
  facts: LedgerFacts;
  /** Compiled regions that owe a debt on behalf of a drawn element. */
  ownerIds: Readonly<Record<string, string>>;
  /**
   * What the importer left out of the building or changed to make it fit, said by the ids the drawing gave. Empty for a house that came from a document (the model refuses what it cannot hold: it
   * drops nothing). A house is not ready while the importer holds something back: readiness must not improve because something was dropped.
   */
  lost: readonly LostFact[];
}

let reader: ((model: HouseModel) => BuildingOfHouse | null) | null = null;

/**
 * Where the ledger gets the building of a house. The compiler and the checks sit above the model, and the model sits above this package (it asks for a ledger of its documents), so this package cannot
 * import them: `@hearth/checks` gives the reader when it is loaded, as it does for the findings. Asking before it is given is an error, never a ledger without a building.
 */
export function provideLedgerBuilding(read: (model: HouseModel) => BuildingOfHouse | null): void {
  reader = read;
}

/**
 * The ids between a house's shape and the building the ledger is made from, without making a ledger. The ledger names things by the building's ids; whatever shows a debt to a person (who can select
 * only what the shape draws) says the shape's, `back`. Null where the importer cannot read the house.
 */
export function buildingIdsOf(model: HouseModel): { back: (id: string) => string; forward: (id: string) => string } | null {
  if (!reader) noteQuietFallback("ledger-building");
  const built = reader?.(model);
  return built ? { back: built.back, forward: built.forward } : null;
}

/**
 * The building of a house, for what is measured on it before a ledger is made (which walls carry load, what rests on them). Asking before `@hearth/checks` is loaded is an error, and a house the
 * importer cannot read has none.
 */
export function ledgerBuildingOf(model: HouseModel): BuildingOfHouse | null {
  if (!reader) throw new Error("The ledger reads the compiler's building: load @hearth/checks before building a ledger.");
  return reader(model);
}

/** The walls of the drawing that carry load, by what the building says rests on them: never by a mark. Empty for a house the importer cannot read. */
export function carryingWallIds(model: HouseModel): Set<string> {
  const built = ledgerBuildingOf(model);
  if (!built) return new Set();
  const carrying = new Set(built.facts.structure.carrying);
  return new Set(Object.values(model.elements).filter((e) => e.kind === "wall" && carrying.has(built.forward(e.id))).map((e) => e.id));
}

export function buildContext(model: HouseModel): LedgerContext {
  if (!reader) throw new Error("The ledger reads the compiler's building: load @hearth/checks before building a ledger.");
  const issues = runAllValidation(model, ANALYSIS_SYSTEMS);
  const built = reader(model);
  // A house the importer cannot read has no building: the check has already said so (arch.check.unreadable), and the ledger is made of the shape alone, as before.
  return {
    building: built,
    model,
    issues,
  };
}
