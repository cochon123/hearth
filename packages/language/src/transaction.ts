/**
 * One change to a house, accepted whole or refused whole.
 *
 * `planTransaction` compares two houses (where a copy started and where the text or script left it) and writes the
 * difference as engine commands. `applyTransaction` checks every command with the engine's own admission rules and
 * applies them to a clone; if any is refused, nothing is applied and each reason says exactly where.
 */
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import { acceptElement, acceptPatchedElement, incomingCommandError } from "@hearth/engine/src/core/commands/incoming";
import { SIGN_OFF_REFUSED } from "@hearth/engine/src/core/commands/sign-off";
import type { Command } from "@hearth/engine/src/core/commands/types";
import type { HouseElement } from "@hearth/engine/src/core/model/elements";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { mergeCommandHandlers } from "@hearth/engine/src/core/registry";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { sameValue } from "./equal";
import { assignNames } from "./names";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS));

export interface Reason {
  /** The name of the piece, storey or setting this is about; null when it is about the whole change. */
  place: string | null;
  message: string;
}

export interface Touched {
  added: string[];
  changed: string[];
  removed: string[];
  addedLevels: string[];
  changedLevels: string[];
  removedLevels: string[];
}

export type Plan = { ok: true; commands: Command[]; touched: Touched } | { ok: false; reasons: Reason[] };

const SETTINGS_BY_COMMAND = new Set(["climate", "currency", "units", "location", "buildingCode", "site", "envelope"]);
const SIGN_OFFS = ["engineering", "approval"];
const HOUSE_FIXED = ["id", "schemaVersion", "createdAt", "updatedAt"];

const same = sameValue;

function patchOf(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (key === "id" || key === "kind") continue;
    if (!(key in after)) patch[key] = undefined;
    else if (!same(before[key], after[key])) patch[key] = after[key];
  }
  return patch;
}

/** The difference between two houses as commands, or the reasons it cannot be made. */
export function planTransaction(base: HouseModel, target: HouseModel): Plan {
  const reasons: Reason[] = [];
  const commands: Command[] = [];
  const names = assignNames(base);
  const nameOf = (id: string) => names.elements.get(id) ?? names.levels.get(id) ?? id;
  const targetNames = assignNames(target);
  const targetName = (id: string) => targetNames.elements.get(id) ?? targetNames.levels.get(id) ?? id;
  const touched: Touched = { added: [], changed: [], removed: [], addedLevels: [], changedLevels: [], removedLevels: [] };

  // The house itself.
  const baseHouse = base as unknown as Record<string, unknown>;
  const targetHouse = target as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(baseHouse), ...Object.keys(targetHouse)])) {
    if (["levels", "elements", "settings"].includes(key)) continue;
    if (same(baseHouse[key], targetHouse[key])) continue;
    if (key === "name") commands.push({ type: "house.setName", payload: { name: String(targetHouse.name ?? "") } });
    else if (key === "description") commands.push({ type: "house.setDescription", payload: { description: String(targetHouse.description ?? "") } });
    else if (HOUSE_FIXED.includes(key)) {
      if (key !== "updatedAt") reasons.push({ place: "house", message: `The house's ${key} cannot be changed.` });
    } else reasons.push({ place: "house", message: `The house's "${key}" cannot be changed here.` });
  }

  // Settings.
  const baseSettings = (base.settings ?? {}) as Record<string, unknown>;
  const targetSettings = (target.settings ?? {}) as Record<string, unknown>;
  const settingsPatch: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(baseSettings), ...Object.keys(targetSettings)])) {
    if (same(baseSettings[key], targetSettings[key])) continue;
    if (SIGN_OFFS.includes(key)) reasons.push({ place: `setting ${key}`, message: SIGN_OFF_REFUSED });
    else if (!SETTINGS_BY_COMMAND.has(key)) reasons.push({ place: `setting ${key}`, message: `The setting "${key}" cannot be changed here.` });
    else if (!(key in targetSettings)) reasons.push({ place: `setting ${key}`, message: `The setting "${key}" cannot be taken away; give it another value.` });
    else settingsPatch[key] = targetSettings[key];
  }
  if (Object.keys(settingsPatch).length) commands.push({ type: "house.updateSettings", payload: { settings: settingsPatch as never } });

  // Storeys.
  const baseLevels = new Map(base.levels.map((l) => [l.id, l] as const));
  const targetLevels = new Map(target.levels.map((l) => [l.id, l] as const));
  for (const level of target.levels) {
    const was = baseLevels.get(level.id);
    if (!was) {
      commands.push({ type: "level.add", payload: { level } });
      touched.addedLevels.push(targetName(level.id));
    } else if (!same(was, level)) {
      commands.push({ type: "level.update", payload: { id: level.id, patch: patchOf(was as never, level as never) as never } });
      touched.changedLevels.push(targetName(level.id));
    }
  }

  // Pieces.
  const add: HouseElement[] = [];
  const update: { id: string; patch: Record<string, unknown> }[] = [];
  const remove: string[] = [];
  for (const [id, element] of Object.entries(target.elements)) {
    const was = base.elements[id];
    if (!was) {
      add.push(element);
      touched.added.push(targetName(id));
    } else if (!same(was, element)) {
      if (was.kind !== element.kind) {
        reasons.push({ place: targetName(id), message: `A ${was.kind} cannot become a ${element.kind}. Remove it and add the new one.` });
        continue;
      }
      update.push({ id, patch: patchOf(was as never, element as never) });
      touched.changed.push(targetName(id));
    }
  }
  for (const id of Object.keys(base.elements)) {
    if (!target.elements[id]) {
      remove.push(id);
      touched.removed.push(nameOf(id));
    }
  }

  // Every piece must be one the house will accept, and each refusal names its piece.
  for (const element of add) {
    const accepted = acceptElement(element);
    if (!accepted.ok) reasons.push({ place: targetName(element.id), message: accepted.message });
  }
  for (const row of update) {
    const accepted = acceptPatchedElement(base.elements[row.id]!, row.patch);
    if (!accepted.ok) reasons.push({ place: targetName(row.id), message: accepted.message });
  }

  // References that would be left pointing at nothing, in anything the change touches.
  const stillHere = (id: string) => Boolean(target.elements[id]);
  const check = (element: HouseElement) => {
    const record = element as unknown as Record<string, unknown>;
    if (!targetLevels.has(element.levelId)) {
      reasons.push({ place: targetName(element.id), message: `It is on the storey "${element.levelId}", which the house does not have.` });
    }
    for (const key of ["hostId", "wallId"]) {
      const to = record[key];
      if (typeof to === "string" && to && !stillHere(to)) {
        const gone = base.elements[to] ? "which this change removes" : "which is not in the house";
        reasons.push({ place: targetName(element.id), message: `${key} points at "${targetName(to) === to ? to : targetName(to)}", ${gone}. Remove this piece too, or keep that one.` });
      }
    }
  };
  for (const element of add) check(element);
  for (const row of update) check(target.elements[row.id]!);
  // Pieces that stay but sit in a wall this change removes would be removed with it; say so rather than do it silently.
  for (const id of remove) {
    for (const element of Object.values(target.elements)) {
      const record = element as unknown as Record<string, unknown>;
      if ((record.hostId === id || record.wallId === id) && !reasons.some((r) => r.place === targetName(element.id))) check(element);
    }
  }

  if (reasons.length) return { ok: false, reasons };
  if (add.length || update.length || remove.length) commands.push({ type: "elements.batch", payload: { add, update, remove } });
  for (const id of baseLevels.keys()) {
    if (!targetLevels.has(id)) {
      commands.push({ type: "level.remove", payload: { id } });
      touched.removedLevels.push(nameOf(id));
    }
  }
  return { ok: true, commands, touched };
}

export type Applied = { ok: true; model: HouseModel; cascaded: string[] } | { ok: false; reasons: Reason[] };

/** Apply a plan to a clone of `base`. All of it, or none of it and the reasons. */
export function applyTransaction(base: HouseModel, commands: readonly Command[], expected?: HouseModel): Applied {
  let model = structuredClone(base);
  const names = assignNames(base);
  const where = (command: Command): string | null => {
    const payload = command.payload as Record<string, unknown>;
    const id = (payload.id ?? (payload.element as { id?: string } | undefined)?.id) as string | undefined;
    return id ? (names.elements.get(id) ?? names.levels.get(id) ?? id) : null;
  };
  for (const command of commands) {
    const refused = incomingCommandError(model, command);
    if (refused) return { ok: false, reasons: [{ place: where(command), message: refused }] };
    const next = reduce(model, command);
    if (next === model) return { ok: false, reasons: [{ place: where(command), message: `The house did not take this change (${command.type}).` }] };
    model = next;
  }
  const cascaded: string[] = [];
  if (expected) {
    const after = assignNames(model);
    for (const id of Object.keys(expected.elements)) {
      if (!model.elements[id]) return { ok: false, reasons: [{ place: after.elements.get(id) ?? id, message: "The house did not take this piece." }] };
    }
    for (const id of Object.keys(base.elements)) if (!model.elements[id] && expected.elements[id]) cascaded.push(names.elements.get(id) ?? id);
  }
  return { ok: true, model, cascaded };
}
