import type { HouseElement } from "@/core/model/elements";
import { sortedLevels, type HouseModel } from "@/core/model/types";
import { siteGrade } from "../build/entrance";

/**
 * Which storeys to rebuild after an edit.
 * The reducer replaces element objects, so a changed reference means that
 * storey (and, for a wall or roof, the storey it can poke into) is stale.
 * `levels: null` means every storey.
 */
export interface ExploreChange {
  levels: string[] | null;
  site: boolean;
}

export function detectExploreChanges(prev: HouseModel, next: HouseModel): ExploreChange | null {
  if (prev === next) return null;
  if (prev.id !== next.id) return { levels: null, site: true };

  let site = prev.settings !== next.settings;
  const beforeGrade = siteGrade(prev), afterGrade = siteGrade(next);
  const gradeChanged = beforeGrade.y !== afterGrade.y || beforeGrade.level?.id !== afterGrade.level?.id;
  const envelopeChanged = prev.settings?.envelope !== next.settings?.envelope;
  const changedLevels = levelsReplaced(prev, next);
  if (changedLevels || envelopeChanged || gradeChanged) return { levels: null, site: site || gradeChanged || changedLevels && (beforeGrade.basement || afterGrade.basement) };

  const marked = new Set<string>();
  // The entrance and its dressing can change without editing a door.
  const beforeLot = prev.settings?.site, afterLot = next.settings?.site;
  if (afterGrade.level && (beforeLot?.streetEdge !== afterLot?.streetEdge || beforeLot?.boundary !== afterLot?.boundary ||
    prev.settings?.entranceDressing !== next.settings?.entranceDressing)) {
    marked.add(afterGrade.level.id);
  }
  let all = false;
  const prevIds = new Set(Object.keys(prev.elements));
  const nextIds = new Set(Object.keys(next.elements));
  const ids = new Set<string>([...prevIds, ...nextIds]);
  for (const id of ids) {
    const before = prev.elements[id];
    const after = next.elements[id];
    if (before === after) continue;
    for (const [source, el] of [[prev, before], [next, after]] as const) {
      if (!el) continue;
      if (["wall", "room", "door", "roof"].includes(el.kind)) site = true;
      if (el.kind === "window" && (source === prev ? beforeGrade : afterGrade).basement) site = true;
      const levelId = storeyOf(source, el);
      if (levelId) marked.add(levelId);
      if (el.kind === "roof") all = true;
      if ((el.kind === "wall" || el.kind === "room") && levelId) {
        const above = levelAbove(source, levelId);
        if (above) marked.add(above);
        const below = levelBelow(source, levelId);
        if (below && el.kind === "room") marked.add(below);
      }
    }
  }

  if (!site && !all && marked.size === 0) return null;
  return { levels: all ? null : [...marked], site };
}

/** Storeys touched when the person hides or shows something. */
export function hiddenLevelIds(model: HouseModel, prev: ReadonlySet<string>, next: ReadonlySet<string>): string[] {
  if (prev === next) return [];
  const marked = new Set<string>();
  const ids = new Set<string>([...prev, ...next]);
  for (const id of ids) {
    if (prev.has(id) === next.has(id)) continue;
    const el = model.elements[id];
    if (!el) continue;
    const levelId = storeyOf(model, el);
    if (levelId) marked.add(levelId);
    if (el.kind === "roof") for (const level of model.levels) marked.add(level.id);
    if (levelId && (el.kind === "room" || el.kind === "wall")) {
      const above = levelAbove(model, levelId);
      if (above) marked.add(above);
      const below = levelBelow(model, levelId);
      if (below && el.kind === "room") marked.add(below);
    }
  }
  return [...marked];
}

export function hiddenSiteChanged(model: HouseModel, prev: ReadonlySet<string>, next: ReadonlySet<string>): boolean {
  const kinds = siteGrade(model).basement ? ["wall", "room", "door", "roof", "window"] : ["wall", "room", "door", "roof"];
  for (const id of new Set([...prev, ...next])) {
    if (prev.has(id) !== next.has(id) && kinds.includes(model.elements[id]?.kind ?? "")) return true;
  }
  return false;
}

function levelsReplaced(prev: HouseModel, next: HouseModel): boolean {
  if (prev.levels === next.levels) return false;
  if (prev.levels.length !== next.levels.length) return true;
  for (let i = 0; i < prev.levels.length; i += 1) {
    if (prev.levels[i] !== next.levels[i]) return true;
  }
  return false;
}

function levelAbove(model: HouseModel, levelId: string): string | null {
  const levels = sortedLevels(model);
  const index = levels.findIndex((level) => level.id === levelId);
  if (index < 0) return null;
  return levels[index + 1]?.id ?? null;
}

function levelBelow(model: HouseModel, levelId: string): string | null {
  const levels = sortedLevels(model);
  const index = levels.findIndex(level => level.id === levelId);
  return index > 0 ? levels[index - 1]?.id ?? null : null;
}

function storeyOf(model: HouseModel, el: HouseElement): string | null {
  if (el.kind === "finishes.finish") {
    const host = model.elements[el.hostId];
    return host?.levelId ?? el.levelId ?? null;
  }
  return el.levelId || null;
}
