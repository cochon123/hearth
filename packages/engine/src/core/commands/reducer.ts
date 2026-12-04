import { scrubDeletedRefs } from "../model/geometry-fields";
import { mergeHouseSettings } from "../model/settings";
import type { HouseElement } from "../model/elements";
import type { HouseModel } from "../model/types";
import type { Command, CommandHandlerMap } from "./types";
import { acceptElement, acceptPatchedElement } from "./incoming";
import { moveElementsInModel } from "./move";
import { changeDressing } from "./dressing";
import { LevelSchema, safeParseHouseModel } from "../model/schema";
import { SIGN_OFF_COMMAND, keepSignOffs, recordSignOff } from "./sign-off";

function now(): string {
  return new Date().toISOString();
}

function touch(model: HouseModel, patch: Partial<HouseModel>): HouseModel {
  return { ...model, ...patch, updatedAt: now() };
}

function setElement(model: HouseModel, element: HouseElement): HouseModel {
  return touch(model, {
    elements: { ...model.elements, [element.id]: element },
  });
}

function levelKnown(model: HouseModel, levelId: string): boolean {
  return model.levels.some((level) => level.id === levelId);
}

function hostIdOf(el: HouseElement): string | undefined {
  if (el.hostId) return el.hostId;
  const rec = el as unknown as Record<string, unknown>;
  return typeof rec.wallId === "string" ? rec.wallId : undefined;
}

function removeIds(model: HouseModel, ids: Iterable<string>): HouseModel {
  const drop = new Set(ids);
  // Cascade: hosted children of anything being removed (hostId or wallId).
  let grew = true;
  while (grew) {
    grew = false;
    for (const el of Object.values(model.elements)) {
      if (drop.has(el.id)) continue;
      const host = hostIdOf(el);
      if (host && drop.has(host)) {
        drop.add(el.id);
        grew = true;
      }
    }
  }
  const elements: Record<string, HouseElement> = {};
  for (const el of Object.values(model.elements)) {
    if (drop.has(el.id)) continue;
    elements[el.id] = scrubDeletedRefs(el, drop);
  }
  return touch(model, { elements });
}

/**
 * Only `house.recordSignOff` changes the engineer's check or the approval.
 * Everything else, a settings patch, a replaced house, a system's own
 * command, keeps them as they were.
 */
function guardSignOffs(model: HouseModel, command: Command, next: HouseModel): HouseModel {
  return command.type === SIGN_OFF_COMMAND ? next : keepSignOffs(model, next);
}

export function reduceCore(model: HouseModel, command: Command): HouseModel {
  return guardSignOffs(model, command, reduceCoreCommand(model, command));
}

function reduceCoreCommand(model: HouseModel, command: Command): HouseModel {
  switch (command.type) {
    case "house.recordSignOff": {
      const next = recordSignOff(model, command.payload);
      return next === model ? model : touch(next, {});
    }
    case "dressing.change":
      return changeDressing(model, command.payload);
    case "house.setName":
      return touch(model, { name: command.payload.name });
    case "house.setDescription":
      return touch(model, { description: command.payload.description });
    case "house.updateSettings":
      return touch(model, {
        settings: mergeHouseSettings(model.settings, command.payload.settings),
      });
    case "house.replace": {
      const parsed = safeParseHouseModel(command.payload.model);
      return parsed.success ? parsed.data : model;
    }
    case "level.add": {
      const parsed = LevelSchema.safeParse(command.payload.level);
      if (!parsed.success) return model;
      if (model.levels.some((l) => l.id === parsed.data.id)) return model;
      return touch(model, { levels: [...model.levels, parsed.data] });
    }
    case "level.update": {
      let changed = false;
      const levels = model.levels.map((l) => {
        if (l.id !== command.payload.id) return l;
        const parsed = LevelSchema.safeParse({ ...l, ...command.payload.patch, id: l.id });
        if (!parsed.success) return l;
        changed = true;
        return parsed.data;
      });
      return changed ? touch(model, { levels }) : model;
    }
    case "level.remove": {
      if (model.levels.length <= 1) return model;
      const id = command.payload.id;
      const hosted = Object.values(model.elements)
        .filter((el) => el.levelId === id)
        .map((el) => el.id);
      const withoutLevel = touch(model, {
        levels: model.levels.filter((l) => l.id !== id),
      });
      return removeIds(withoutLevel, hosted);
    }
    case "element.add": {
      const accepted = acceptElement(command.payload.element);
      if (!accepted.ok) return model;
      if (!levelKnown(model, accepted.element.levelId)) return model;
      return setElement(model, accepted.element);
    }
    case "element.update": {
      const existing = model.elements[command.payload.id];
      if (!existing) return model;
      const accepted = acceptPatchedElement(existing, command.payload.patch);
      if (!accepted.ok) return model;
      if (!levelKnown(model, accepted.element.levelId)) return model;
      return setElement(model, accepted.element);
    }
    case "element.remove": {
      if (!model.elements[command.payload.id]) return model;
      return removeIds(model, [command.payload.id]);
    }
    case "element.move": {
      const { id, dx, dy, detach } = command.payload;
      const elements = moveElementsInModel(model, [id], dx, dy, { detach });
      return elements ? touch(model, { elements }) : model;
    }
    case "elements.move": {
      const { ids, dx, dy, detach } = command.payload;
      const elements = moveElementsInModel(model, ids, dx, dy, { detach });
      return elements ? touch(model, { elements }) : model;
    }
    case "elements.batch": {
      const add = command.payload.add ?? [];
      const update = command.payload.update ?? [];
      const remove = command.payload.remove ?? [];
      if (add.length === 0 && update.length === 0 && remove.length === 0) return model;
      const minted: HouseElement[] = [];
      for (const el of add) {
        const accepted = acceptElement(el);
        if (!accepted.ok) return model;
        if (!levelKnown(model, accepted.element.levelId)) return model;
        minted.push(accepted.element);
      }
      const elements = { ...model.elements };
      for (const el of minted) elements[el.id] = el;
      const patched: { id: string; element: HouseElement }[] = [];
      for (const u of update) {
        const existing = elements[u.id];
        if (!existing) continue;
        const accepted = acceptPatchedElement(existing, u.patch);
        if (!accepted.ok) return model;
        if (!levelKnown(model, accepted.element.levelId)) return model;
        patched.push({ id: u.id, element: accepted.element });
      }
      for (const row of patched) elements[row.id] = row.element;
      const next = touch(model, { elements });
      if (remove.length === 0) return next;
      return removeIds(next, remove);
    }
    default:
      return model;
  }
}

export function createReduce(extraHandlers: CommandHandlerMap = {}) {
  return function reduce(model: HouseModel, command: Command): HouseModel {
    // No system may take over the sign-off: it stays the core's own.
    const extra = command.type === SIGN_OFF_COMMAND ? undefined : extraHandlers[command.type];
    if (extra) return guardSignOffs(model, command, extra(model, command.payload));
    return reduceCore(model, command);
  };
}

export type ReduceFn = (model: HouseModel, command: Command) => HouseModel;
