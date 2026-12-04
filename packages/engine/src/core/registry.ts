import type { HouseModel } from "./model/types";
import type { CommandHandlerMap } from "./commands/types";
import type { Issue } from "./validation/types";
import { collectQuantities, type QuantityLine } from "./quantities";
import { collectIssues, finalizeIssues } from "./validation/run";

/**
 * What validation, quantities and the reducer need from a system. The full
 * domain half is `SystemDomain` (`systems/domain.ts`), and `ENGINE_SYSTEMS`
 * (`systems/analysis-registry.ts`) is the only file that lists systems.
 */
export interface SystemCore {
  id: string;
  elementKinds: string[];
  validate: (model: HouseModel) => Issue[];
  commands?: CommandHandlerMap;
}

export function mergeCommandHandlers(
  systems: readonly { id: string; commands?: CommandHandlerMap }[],
): CommandHandlerMap {
  const handlers: CommandHandlerMap = {};
  for (const system of systems) {
    if (!system.commands) continue;
    for (const [type, handler] of Object.entries(system.commands)) {
      if (!handler) continue;
      if (handlers[type]) {
        throw new Error(
          `Duplicate command handler "${type}" registered by system "${system.id}"`,
        );
      }
      handlers[type] = handler;
    }
  }
  return handlers;
}

let lastValidationModel: HouseModel | undefined;
let lastValidationSystems: readonly import("./validation/run").ValidatableSystem[] | undefined;
let lastValidationIssues: Issue[] | undefined;

export function runAllValidation(
  model: HouseModel,
  systems: readonly import("./validation/run").ValidatableSystem[],
): Issue[] {
  if (model === lastValidationModel && systems === lastValidationSystems && lastValidationIssues) {
    return lastValidationIssues;
  }
  const issues = collectIssues(model, systems);
  lastValidationModel = model;
  lastValidationSystems = systems;
  lastValidationIssues = issues;
  return issues;
}

interface IncrementalDeriveHooks {
  /**
   * Yield control back to the event loop between systems. The store passes
   * `scheduler.yield` with a `setTimeout(0)` fallback.
   */
  yieldBetweenSystems: () => Promise<void>;
  /** True when a newer derive generation superseded this run: stop early. */
  isSuperseded: () => boolean;
  /** Max uninterrupted compute before yielding (default 6 ms). */
  sliceMs?: number;
}

/**
 * Anytime derivation: same { issues, quantities } as the sync path, but the
 * per-system validators run in time-boxed slices with yields between them, so
 * a 1,900-element recheck never lands as one 150 ms long task. Returns null
 * when superseded mid-run (the newer generation owns the commit).
 *
 * The material list is the building's, made once at the end (`collectQuantities`).
 */
export async function deriveIncremental(
  model: HouseModel,
  systems: readonly SystemCore[],
  hooks: IncrementalDeriveHooks,
): Promise<{ issues: Issue[]; quantities: QuantityLine[] } | null> {
  const sliceMs = hooks.sliceMs ?? 6;
  const rawIssues: Issue[] = [];
  let sliceStart = performance.now();
  for (const system of systems) {
    if (hooks.isSuperseded()) return null;
    for (const found of system.validate(model)) {
      rawIssues.push({ ...found, systemId: found.systemId || system.id });
    }
    if (performance.now() - sliceStart >= sliceMs) {
      await hooks.yieldBetweenSystems();
      if (hooks.isSuperseded()) return null;
      sliceStart = performance.now();
    }
  }
  if (hooks.isSuperseded()) return null;
  return { issues: finalizeIssues(rawIssues), quantities: collectQuantities(model) };
}
