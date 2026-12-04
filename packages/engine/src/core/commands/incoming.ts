import { createId } from "../ids";
import type { HouseElement } from "../model/elements";
import {
  INCOMPLETE_ELEMENT_MESSAGE,
  LevelSchema,
  safeParseElement,
  safeParseHouseModel,
  unknownLevelReference,
} from "../model/schema";
import type { HouseModel } from "../model/types";
import type { Command } from "./types";
import { SIGN_OFF_REFUSED } from "./sign-off";

export function acceptElement(
  data: unknown,
): { ok: true; element: HouseElement } | { ok: false; message: string } {
  if (!data || typeof data !== "object") {
    return { ok: false, message: INCOMPLETE_ELEMENT_MESSAGE };
  }
  const rec = data as Record<string, unknown>;
  const kind = typeof rec.kind === "string" && rec.kind ? rec.kind : "el";
  const withId =
    typeof rec.id === "string" && rec.id.length > 0 ? data : { ...rec, id: createId(kind) };
  const parsed = safeParseElement(withId);
  if (!parsed.ok) return parsed;
  return { ok: true, element: parsed.data };
}

export function acceptPatchedElement(
  existing: HouseElement,
  patch: Record<string, unknown>,
): { ok: true; element: HouseElement } | { ok: false; message: string } {
  const rest = { ...patch };
  delete rest.id;
  delete rest.kind;
  const previous = existing as unknown as Record<string, unknown>;
  const changesLocation = ["position", "levelId", "wallId", "offsetMm"].some(key => key in rest && JSON.stringify(rest[key]) !== JSON.stringify(previous[key]));
  if (existing.kind === "electrical.device" && changesLocation && "roomId" in previous && !("roomId" in rest)) rest.roomId = undefined;
  if (existing.kind === "electrical.device" && ("wallId" in rest && rest.wallId !== previous.wallId) && !("wallSide" in rest)) rest.wallSide = undefined;
  return acceptElement({ ...existing, ...rest, id: existing.id, kind: existing.kind });
}

function patchOn(
  existing: HouseElement | undefined,
  patch: Record<string, unknown>,
): string | null {
  if (!existing) return null;
  const accepted = acceptPatchedElement(existing, patch);
  return accepted.ok ? null : accepted.message;
}

function elementIdOf(value: unknown): string {
  if (!value || typeof value !== "object") return "element";
  const id = (value as { id?: unknown }).id;
  return typeof id === "string" && id ? id : "element";
}

function levelIdOf(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const levelId = (value as { levelId?: unknown }).levelId;
  return typeof levelId === "string" && levelId ? levelId : null;
}

function rejectUnknownLevel(
  levelIds: ReadonlySet<string>,
  elementId: string,
  levelId: string | null,
): string | null {
  if (!levelId || levelIds.has(levelId)) return null;
  return unknownLevelReference(elementId, levelId);
}

/**
 * Element placement that names a storey the house does not have.
 * Level commands are skipped: adding a storey introduces the id.
 */
export function commandLevelError(command: Command, levelIds: ReadonlySet<string>): string | null {
  if (command.type === "level.add" || command.type === "level.update" || command.type === "level.remove") {
    return null;
  }
  const payload = command.payload as Record<string, unknown>;
  const direct = rejectUnknownLevel(levelIds, elementIdOf(payload), levelIdOf(payload));
  if (direct) return direct;
  if (payload.element) {
    const nested = rejectUnknownLevel(levelIds, elementIdOf(payload.element), levelIdOf(payload.element));
    if (nested) return nested;
  }
  if (Array.isArray(payload.add)) {
    for (const el of payload.add) {
      const reason = rejectUnknownLevel(levelIds, elementIdOf(el), levelIdOf(el));
      if (reason) return reason;
    }
  }
  if (Array.isArray(payload.update)) {
    for (const row of payload.update) {
      if (!row || typeof row !== "object") continue;
      const patch = (row as { patch?: unknown }).patch;
      const reason = rejectUnknownLevel(levelIds, elementIdOf(row), levelIdOf(patch));
      if (reason) return reason;
    }
  }
  return null;
}

/** Why this command must not touch the live house, or null if it is safe to apply. */
export function incomingCommandError(
  model: HouseModel,
  command: Command,
  knownLevelIds?: ReadonlySet<string>,
): string | null {
  const levelIds = knownLevelIds ?? new Set(model.levels.map((level) => level.id));
  const levelError = commandLevelError(command, levelIds);
  if (levelError) return levelError;
  switch (command.type) {
    // Commands checked here come from the design partner, never the person.
    case "house.recordSignOff":
      return SIGN_OFF_REFUSED;
    case "house.replace": {
      const parsed = safeParseHouseModel(command.payload.model);
      return parsed.success ? null : parsed.message;
    }
    case "level.add": {
      const parsed = LevelSchema.safeParse(command.payload.level);
      return parsed.success ? null : "That storey is not complete enough to put on the plan.";
    }
    case "level.update": {
      const existing = model.levels.find((level) => level.id === command.payload.id);
      if (!existing) return null;
      const parsed = LevelSchema.safeParse({
        ...existing,
        ...command.payload.patch,
        id: existing.id,
      });
      return parsed.success ? null : "That storey is not complete enough to put on the plan.";
    }
    case "element.add": {
      const accepted = acceptElement(command.payload.element);
      return accepted.ok ? null : accepted.message;
    }
    case "element.update":
      return patchOn(model.elements[command.payload.id], command.payload.patch);
    case "elements.batch": {
      const add = command.payload.add ?? [];
      const update = command.payload.update ?? [];
      const staged: Record<string, HouseElement> = { ...model.elements };
      for (const el of add) {
        const accepted = acceptElement(el);
        if (!accepted.ok) return accepted.message;
        staged[accepted.element.id] = accepted.element;
      }
      for (const u of update) {
        const existing = staged[u.id];
        if (!existing) continue;
        const accepted = acceptPatchedElement(existing, u.patch);
        if (!accepted.ok) return accepted.message;
        staged[u.id] = accepted.element;
      }
      return null;
    }
    default:
      return null;
  }
}
