import { isDoor, isWindow } from "@/core/model/guards";
import type { HouseElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";

/** Id fields a visible element may need for position / host lookup. */
const LOOKUP_REF_KEYS = [
  "wallId",
  "hostId",
  "fromId",
  "toId",
  "panelId",
  "circuitId",
  "roomId",
  "zoneId",
  "equipmentId",
] as const;

export function uniqueIds(ids: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (typeof id !== "string" || !id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function parseHiddenElementIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return uniqueIds(raw.filter((id): id is string => typeof id === "string"));
}

export function pruneHiddenElementIds(ids: readonly string[], model: HouseModel): string[] {
  let changed = false;
  for (const id of ids) {
    if (!model.elements[id]) {
      changed = true;
      break;
    }
  }
  if (!changed) return ids as string[];
  return uniqueIds(ids).filter((id) => Boolean(model.elements[id]));
}

/**
 * Hide wall openings with their host wall so a hidden wall does not leave
 * floating doors/windows, and a hidden door does not keep a hole in the wall.
 */
const EMPTY_HIDDEN_IDS = new Set<string>();

export function effectiveHiddenIds(
  model: HouseModel,
  hiddenIds: readonly string[] | ReadonlySet<string>,
): Set<string> {
  const ids = Array.from(hiddenIds);
  if (ids.length === 0) return EMPTY_HIDDEN_IDS;
  const hidden = new Set(ids);
  if (hidden.size === 0) return hidden;
  let grew = true;
  while (grew) {
    grew = false;
    for (const el of Object.values(model.elements)) {
      if (hidden.has(el.id)) continue;
      if (!openingFollowsHost(el)) continue;
      const wallId = "wallId" in el && typeof el.wallId === "string" ? el.wallId : undefined;
      const hostId = el.hostId;
      if ((wallId && hidden.has(wallId)) || (hostId && hidden.has(hostId))) {
        hidden.add(el.id);
        grew = true;
      }
    }
  }
  return hidden;
}

function openingFollowsHost(el: HouseElement): boolean {
  return isDoor(el) || isWindow(el);
}

function refIdsOf(el: HouseElement): string[] {
  const rec = el as unknown as Record<string, unknown>;
  const ids: string[] = [];
  for (const key of LOOKUP_REF_KEYS) {
    const value = rec[key];
    if (typeof value === "string") ids.push(value);
    else if (Array.isArray(value)) {
      for (const item of value) if (typeof item === "string") ids.push(item);
    }
  }
  return ids;
}

/**
 * Model passed to existing renderers / hit tests. Hidden elements are omitted
 * so they are not drawn or picked. Hosts referenced by still-visible elements
 * stay so wall-hosted positions resolve. Callers must still skip picking the
 * kept hidden hosts (they remain in `hidden`).
 */
export function filteredViewModel(model: HouseModel, hidden: ReadonlySet<string>): HouseModel {
  if (hidden.size === 0) return model;
  const elements: Record<string, HouseElement> = {};
  for (const el of Object.values(model.elements)) {
    if (!hidden.has(el.id)) elements[el.id] = el;
  }
  for (const el of Object.values(elements)) {
    for (const id of refIdsOf(el)) {
      const host = model.elements[id];
      if (host && hidden.has(id) && !elements[id]) elements[id] = host;
    }
  }
  return { ...model, elements };
}

export function isSelectableId(id: string, hidden: ReadonlySet<string>): boolean {
  return !hidden.has(id);
}
