import { z } from "zod";
import { isZodSchema } from "@/ai/catalog";

export function toolJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { target: "draft-2020-12" }) as Record<string, unknown>;
  delete json.$schema;
  if (json.type === "object" && json.additionalProperties === undefined) {
    json.additionalProperties = false;
  }
  return json;
}

export function assertObjectSchemaClosed(schema: Record<string, unknown>): void {
  if (schema.type === "object" && schema.additionalProperties !== false) {
    throw new Error("tool JSON schema must set additionalProperties: false");
  }
}

export function asZodSchema(schema: unknown): z.ZodTypeAny | null {
  return isZodSchema(schema) ? schema : null;
}

export function commandTypeToToolName(type: string): string {
  return type
    .replace(/\./g, "_")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase();
}

export function titleFromCommandType(type: string): string {
  const last = type.split(".").pop() ?? type;
  const spaced = last.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ");
  const lower = spaced.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function specNameInNamespace(fullName: string, namespace: string): string {
  const prefix = `${namespace}_`;
  return fullName.startsWith(prefix) ? fullName.slice(prefix.length) : fullName;
}

/** Argument errors that name the field, so the model can correct its call. */
export function describeArgsError(error: z.ZodError): string {
  const lines = error.issues.slice(0, 3).map((issue) => {
    const field = issue.path.join(".");
    if (!field) return issue.message;
    if (issue.code === "invalid_type" && /received undefined/.test(issue.message)) return `${field} is required`;
    return `${field}: ${issue.message}`;
  });
  return lines.length ? `Invalid input — ${lines.join("; ")}.` : "Invalid arguments";
}

/** An id argument left empty ("stackId": "") is a mistake, not a request to change nothing. */
export function emptyIdArgument(args: unknown): string | null {
  if (!args || typeof args !== "object" || Array.isArray(args)) return null;
  for (const [key, value] of Object.entries(args)) {
    if (/Id$/.test(key) && typeof value === "string" && value.trim() === "") {
      return `Invalid input — ${key} is empty; give the id of an element on the plan.`;
    }
  }
  return null;
}

const nameKey = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * Lets the model refer to an element or storey by the name it gave it
 * ("Bedroom 4", "wing_west") where an id is expected. Only exact, unique
 * name matches resolve; anything else is left for the action to reject.
 */
export function resolveNamedIds(
  model: { elements: Record<string, { name?: string; levelId?: string }>; levels: { id: string; name: string }[] },
  args: unknown,
): unknown {
  if (!args || typeof args !== "object" || Array.isArray(args)) return args;
  const rec = args as Record<string, unknown>;
  let changed: Record<string, unknown> | null = null;
  const levelId = typeof rec.levelId === "string" ? rec.levelId : undefined;
  for (const [key, value] of Object.entries(rec)) {
    if (!/Id$/.test(key) || typeof value !== "string" || !value.trim()) continue;
    if (model.elements[value] || model.levels.some((level) => level.id === value)) continue;
    const wanted = nameKey(value);
    if (!wanted) continue;
    const levels = model.levels.filter((level) => nameKey(level.name) === wanted);
    let matches = key === "levelId"
      ? levels.map((level) => level.id)
      : Object.entries(model.elements)
          .filter(([, el]) => el.name && nameKey(el.name) === wanted)
          .map(([id]) => id);
    // Same name on several storeys: prefer the storey the action names.
    if (matches.length > 1 && levelId) {
      const onLevel = matches.filter((id) => model.elements[id]?.levelId === levelId);
      if (onLevel.length) matches = onLevel;
    }
    if (matches.length === 1) {
      changed ??= { ...rec };
      changed[key] = matches[0];
    }
  }
  return changed ?? args;
}
