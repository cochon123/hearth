import type { Command } from "@/core/commands/types";
import { createId } from "@/core/ids";
import { translateGeometry } from "@/core/model/geometry-fields";
import type { HouseElement } from "@/core/model/elements";
import { isDoor, isWindow, isWall } from "@/core/model/guards";
import { hostedOn, wallLengthOf } from "@/core/model/queries";
import type { HouseModel } from "@/core/model/types";

export const DUPLICATE_OFFSET_MM = 400;
const DUPLICATE_OPENING_GAP_MM = 200;
export const CONTEXT_MENU_DRAG_THRESHOLD_PX = 5;

const NO_DUPLICATE_KINDS = new Set(["electrical.circuit"]);

export function canDuplicateElement(el: HouseElement | undefined): boolean {
  if (!el) return false;
  if (NO_DUPLICATE_KINDS.has(el.kind)) return false;
  return true;
}

function idPrefix(kind: string): string {
  const cleaned = kind.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "");
  return cleaned.slice(0, 18) || "el";
}

function duplicateName(name: string | undefined): string | undefined {
  if (!name?.trim()) return undefined;
  return name.endsWith(" copy") ? name : `${name} copy`;
}

function cloneRecord<T extends HouseElement>(el: T, id: string): T {
  const copy = structuredClone(el) as T;
  copy.id = id;
  const named = duplicateName(el.name);
  if (named) copy.name = named;
  else delete copy.name;
  return copy;
}

function shiftOpeningAlongWall<T extends { offsetMm: number; widthMm: number }>(
  opening: T,
  wallLength: number,
): T | null {
  const gap = opening.widthMm + DUPLICATE_OPENING_GAP_MM;
  const forward = opening.offsetMm + gap;
  if (forward + opening.widthMm <= wallLength) return { ...opening, offsetMm: forward };
  const back = opening.offsetMm - gap;
  if (back >= 0) return { ...opening, offsetMm: back };
  return null;
}

/** Commands that copy the element (and hosted openings when duplicating a wall). */
export function duplicateCommands(model: HouseModel, id: string): Command[] {
  const el = model.elements[id];
  if (!canDuplicateElement(el) || !el) return [];

  if (isWall(el)) {
    const wallId = createId(idPrefix(el.kind));
    const wall = translateGeometry(cloneRecord(el, wallId), DUPLICATE_OFFSET_MM, 0);
    const commands: Command[] = [{ type: "element.add", payload: { element: wall } }];
    for (const child of hostedOn(model, el.id)) {
      if (!isDoor(child) && !isWindow(child)) continue;
      const childId = createId(idPrefix(child.kind));
      const copy = cloneRecord(child, childId);
      copy.wallId = wallId;
      if (copy.hostId === el.id) copy.hostId = wallId;
      commands.push({
        type: "element.add",
        payload: { element: translateGeometry(copy, DUPLICATE_OFFSET_MM, 0) },
      });
    }
    return commands;
  }

  if (isDoor(el) || isWindow(el)) {
    const wall = model.elements[el.wallId];
    if (!wall || !isWall(wall)) return [];
    const shifted = shiftOpeningAlongWall(el, wallLengthOf(wall));
    if (!shifted) return [];
    const copy = cloneRecord(shifted, createId(idPrefix(el.kind)));
    return [{ type: "element.add", payload: { element: copy } }];
  }

  const copy = translateGeometry(cloneRecord(el, createId(idPrefix(el.kind))), DUPLICATE_OFFSET_MM, 0);
  return [{ type: "element.add", payload: { element: copy } }];
}

export function deleteCommands(ids: readonly string[]): Command[] {
  return ids.map((id) => ({ type: "element.remove" as const, payload: { id } }));
}

export function contextMenuCapabilities(model: HouseModel, ids: readonly string[]) {
  const elements = ids.map((id) => model.elements[id]).filter((el): el is HouseElement => Boolean(el));
  return {
    inspect: elements.length > 0,
    askAi: elements.length > 0,
    hide: elements.length > 0,
    duplicate: elements.length === 1 && canDuplicateElement(elements[0]),
    remove: elements.length > 0,
  };
}

/**
 * Resolve which elements a right-click menu should act on.
 * Does not change selection — opening the menu must not inspect.
 */
export function contextMenuIdsForHit(selection: readonly string[], hitId: string): string[] {
  return selection.includes(hitId) && selection.length > 1 ? [...selection] : [hitId];
}
