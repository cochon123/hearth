import type { HouseElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";

interface KindCount {
  kind: string;
  count: number;
}

interface DiffSummary {
  added: KindCount[];
  removed: KindCount[];
  modified: KindCount[];
  addedIds: string[];
  removedIds: string[];
  modifiedIds: string[];
  totalAdded: number;
  totalRemoved: number;
  totalModified: number;
}

function fingerprint(el: HouseElement): string {
  return JSON.stringify({ ...el, id: "" });
}

function countByKind(ids: string[], model: HouseModel): KindCount[] {
  const counts = new Map<string, number>();
  for (const id of ids) {
    const kind = model.elements[id]?.kind ?? "unknown";
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([kind, count]) => ({ kind, count }));
}

/** Identity-only change lists. Cheap enough to run on every live tool. */
export function diffElementIds(
  before: HouseModel,
  after: HouseModel,
): { addedIds: string[]; changedIds: string[]; removedIds: string[] } {
  if (before.elements === after.elements) {
    return { addedIds: [], changedIds: [], removedIds: [] };
  }
  const addedIds: string[] = [];
  const changedIds: string[] = [];
  const removedIds: string[] = [];
  const afterEls = after.elements;
  const beforeEls = before.elements;
  for (const id in afterEls) {
    const prev = beforeEls[id];
    if (!prev) addedIds.push(id);
    else if (prev !== afterEls[id]) changedIds.push(id);
  }
  for (const id in beforeEls) {
    if (!afterEls[id]) removedIds.push(id);
  }
  return { addedIds, changedIds, removedIds };
}

export function diffModels(before: HouseModel, after: HouseModel): DiffSummary {
  const beforeIds = new Set(Object.keys(before.elements));
  const afterIds = new Set(Object.keys(after.elements));
  const addedIds = [...afterIds].filter((id) => !beforeIds.has(id)).sort();
  const removedIds = [...beforeIds].filter((id) => !afterIds.has(id)).sort();
  const modifiedIds = [...afterIds]
    .filter((id) => {
      if (!beforeIds.has(id)) return false;
      const prev = before.elements[id];
      const next = after.elements[id];
      if (prev === next) return false;
      return fingerprint(prev!) !== fingerprint(next!);
    })
    .sort();

  return {
    added: countByKind(addedIds, after),
    removed: countByKind(removedIds, before),
    modified: countByKind(modifiedIds, after),
    addedIds,
    removedIds,
    modifiedIds,
    totalAdded: addedIds.length,
    totalRemoved: removedIds.length,
    totalModified: modifiedIds.length,
  };
}
