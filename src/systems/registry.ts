/**
 * The studio's systems: each engine system (`ENGINE_SYSTEMS`, the only list)
 * joined with its screen half. A system needs a screen here, keyed by its
 * engine id, or this file does not compile; a screen without an engine
 * system cannot be added. Do not reorder other entries.
 */
import { ENGINE_SYSTEMS, type SystemId } from "@/systems/analysis-registry";
import type { SystemModule, SystemScreen } from "./contract";
import { architectureScreen } from "./architecture";
import { furnishingsScreen } from "./furnishings";
import { structureScreen } from "./structure";
import { plumbingScreen } from "./plumbing";
import { electricalScreen } from "./electrical";
import { hvacScreen } from "./hvac";
import { buildSheetScreen } from "./build-sheet";
import { finishesScreen } from "./finishes";

const SYSTEM_SCREENS: Record<SystemId, SystemScreen> = {
  architecture: architectureScreen,
  furnishings: furnishingsScreen,
  structure: structureScreen,
  plumbing: plumbingScreen,
  electrical: electricalScreen,
  hvac: hvacScreen,
  "build-sheet": buildSheetScreen,
  finishes: finishesScreen,
};

export const SYSTEM_MODULES: SystemModule[] = ENGINE_SYSTEMS.map((domain) => ({
  ...domain,
  ...SYSTEM_SCREENS[domain.id],
}));

export function getSystem(id: string): SystemModule | undefined {
  return SYSTEM_MODULES.find((s) => s.id === id);
}

export function systemsSorted(): SystemModule[] {
  return [...SYSTEM_MODULES].sort((a, b) => a.order - b.order);
}
