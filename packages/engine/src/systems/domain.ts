import type { ZodType } from "zod";
import type { Command } from "@/core/commands/types";
import type { HouseModel } from "@/core/model/types";
import type { SystemCore } from "@/core/registry";

/**
 * Machine-readable command description for the AI catalog.
 * `payloadSchema` is a Zod schema or a JSON Schema object.
 */
export interface CommandDescriptor {
  type: string;
  summary: string;
  payloadSchema: ZodType | Record<string, unknown>;
  example: unknown;
}

/**
 * The screen-free half of a building system: its name, the elements it owns,
 * and how it changes, checks and measures a house. Every system has one, and
 * `ENGINE_SYSTEMS` in `analysis-registry.ts` is the only list of them. The
 * studio adds a screen half to each (`src/systems/registry.ts`).
 */
export interface SystemDomain<Id extends string = string> extends SystemCore {
  id: Id;
  label: string;
  description: string;
  /** Optional sample seeder. Returns commands that overlay this system's elements onto a house. */
  seed?: (model: HouseModel) => Command[];
  /** Optional AI catalog. Systems that omit this still appear with element kinds. */
  describeCommands?: () => CommandDescriptor[];
}
