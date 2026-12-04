import type { SystemDomain } from "./domain";
import { architectureDomain } from "./architecture/domain";
import { furnishingsDomain } from "./furnishings/domain";
import { structureDomain } from "./structure/domain";
import { plumbingDomain } from "./plumbing/domain";
import { electricalDomain } from "./electrical/domain";
import { hvacDomain } from "./hvac/domain";
import { buildSheetDomain } from "./build-sheet/domain";
import { finishesDomain } from "./finishes/domain";

/**
 * Every building system, screen-free, in registration order. This is the only
 * list of systems. The studio gives each one a screen in
 * `src/systems/registry.ts`, keyed by these ids, and cannot add a system that
 * is not here. Add a new system with one import and one entry.
 */
export const ENGINE_SYSTEMS = [
  architectureDomain,
  furnishingsDomain,
  structureDomain,
  plumbingDomain,
  electricalDomain,
  hvacDomain,
  buildSheetDomain,
  finishesDomain,
] as const satisfies readonly SystemDomain[];

export type SystemId = (typeof ENGINE_SYSTEMS)[number]["id"];

export function getSystemDomain(id: string): SystemDomain | undefined {
  return ENGINE_SYSTEMS.find((system) => system.id === id);
}

/**
 * The systems that check, measure and change a house. The build sheet only
 * rolls up the others' quantities, so it is left out.
 */
export const ANALYSIS_SYSTEMS: readonly SystemDomain[] = ENGINE_SYSTEMS.filter(
  (system) => system.id !== "build-sheet",
);
