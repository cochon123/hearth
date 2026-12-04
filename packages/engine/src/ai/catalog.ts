import { z } from "zod";
import { coreCommandDescriptors } from "./core-descriptors";
import type { CommandDescriptor } from "@/systems/domain";
import { ENGINE_SYSTEMS } from "@/systems/analysis-registry";

interface CatalogSource {
  id: string;
  label: string;
  description: string;
  elementKinds: string[];
  commands?: Record<string, unknown>;
  describeCommands?: () => CommandDescriptor[];
}

export interface CatalogCommand extends CommandDescriptor {
  systemId: string;
  jsonSchema: Record<string, unknown>;
}

/**
 * What the AI can ask of each system. Studio shortcuts (intents) are screen
 * concerns and are not part of it.
 */
interface CommandCatalog {
  commands: CatalogCommand[];
  systems: {
    id: string;
    label: string;
    description: string;
    elementKinds: string[];
    described: boolean;
  }[];
}

export function isZodSchema(value: unknown): value is z.ZodType {
  return (
    !!value &&
    typeof value === "object" &&
    "safeParse" in value &&
    typeof (value as z.ZodType).safeParse === "function"
  );
}

function schemaToJson(schema: CommandDescriptor["payloadSchema"]): Record<string, unknown> {
  if (isZodSchema(schema)) {
    try {
      return z.toJSONSchema(schema) as Record<string, unknown>;
    } catch {
      return { type: "object" };
    }
  }
  return schema;
}

function toCatalogCommand(desc: CommandDescriptor, systemId: string): CatalogCommand {
  return {
    ...desc,
    systemId,
    jsonSchema: schemaToJson(desc.payloadSchema),
  };
}

function fallbackDescriptors(system: CatalogSource): CommandDescriptor[] {
  const kinds = system.elementKinds.length
    ? system.elementKinds.join(", ")
    : "none published yet";
  const keys = Object.keys(system.commands ?? {});
  if (keys.length === 0) {
    return [
      {
        type: `${system.id}.note`,
        summary: `${system.label} has not published typed commands. Element kinds: ${kinds}. Use core element.add / element.update / element.remove when you must write this system.`,
        payloadSchema: { type: "object" },
        example: {},
      },
    ];
  }
  return keys.map((type) => ({
    type,
    summary: `${system.label} command "${type}". No JSON schema was published; payload must be an object. Element kinds: ${kinds}.`,
    payloadSchema: { type: "object" },
    example: {},
  }));
}

function buildCommandCatalog(): CommandCatalog {
  const commands: CatalogCommand[] = coreCommandDescriptors.map((d) => toCatalogCommand(d, "core"));
  const systemEntries: CommandCatalog["systems"] = [];

  for (const system of ENGINE_SYSTEMS) {
    const described = typeof system.describeCommands === "function";
    const descriptors = described ? system.describeCommands!() : fallbackDescriptors(system);
    for (const desc of descriptors) {
      commands.push(toCatalogCommand(desc, system.id));
    }
    systemEntries.push({
      id: system.id,
      label: system.label,
      description: system.description,
      elementKinds: [...system.elementKinds],
      described,
    });
  }

  return { commands, systems: systemEntries };
}

let cached: CommandCatalog | undefined;

export function getCommandCatalog(): CommandCatalog {
  cached ??= buildCommandCatalog();
  return cached;
}
