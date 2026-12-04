import type { HistoryState } from "@/core/commands/history";
import type { HouseModel } from "@/core/model/types";
import type { QuantityLine } from "@/core/quantities";
import type { Issue } from "@/core/validation/types";
import type { Viewport } from "@/systems/contract";
import type { Live } from "../live-session";

/**
 * In-memory house switch cache.
 *
 * Switching houses used to re-read the house from storage, re-parse it, and
 * re-run validation + quantities synchronously on every switch — so toggling
 * between the same 2-3 houses stuttered every single time. This module keeps
 * the last few houses (model + derived + undo history + camera) in memory so
 * a revisit paints instantly with no storage round-trip and no recompute.
 */
export interface HouseSnapshot {
  model: HouseModel;
  history: HistoryState;
  issues: Issue[];
  quantities: QuantityLine[];
  activeLevelId: string;
  viewport: Viewport;
  /** Set when a hidden design pass changed the model: validation must rerun on revisit. */
  derivedStale?: boolean;
  /** The house on the history (stage 4), where the mode is on: it comes back as it was left, edit for edit. */
  live?: Live;
}

/** Covers the 2-3 house toggle case with headroom. Small enough to stay cheap. */
export const HOUSE_CACHE_LIMIT = 5;

const cache = new Map<string, HouseSnapshot>();

/**
 * Houses a design pass is still working on. Their snapshot is the only live
 * copy while they are hidden, so eviction must skip them.
 */
let isPinned: (houseId: string) => boolean = () => false;

export function setHouseCachePin(pinned: (houseId: string) => boolean): void {
  isPinned = pinned;
}

export function rememberHouseSnapshot(snapshot: HouseSnapshot): void {
  const id = snapshot.model.id;
  if (!id) return;
  cache.delete(id);
  cache.set(id, snapshot);
  evictOverflow();
}

function evictOverflow(): void {
  let overflow = cache.size - HOUSE_CACHE_LIMIT;
  if (overflow <= 0) return;
  for (const id of [...cache.keys()]) {
    if (overflow <= 0) break;
    if (isPinned(id)) continue;
    cache.delete(id);
    overflow -= 1;
  }
}

/**
 * Replace a hidden house's model in place, without touching recency. Used when
 * a design pass keeps working after the person switched to another house.
 */
export function updateHiddenHouseSnapshot(
  houseId: string,
  patch: Partial<Pick<HouseSnapshot, "model" | "history" | "activeLevelId" | "live">>,
): HouseSnapshot | undefined {
  const found = cache.get(houseId);
  if (!found) return undefined;
  const next: HouseSnapshot = {
    ...found,
    ...patch,
    derivedStale: found.derivedStale || (patch.model !== undefined && patch.model !== found.model),
  };
  cache.set(houseId, next);
  return next;
}

/** Recall and mark most-recently-used. Returns undefined on a miss. */
export function recallHouseSnapshot(houseId: string): HouseSnapshot | undefined {
  const found = cache.get(houseId);
  if (!found) return undefined;
  cache.delete(houseId);
  cache.set(houseId, found);
  return found;
}

/** Peek without touching recency. Use on the switch fast path. */
export function peekHouseSnapshot(houseId: string): HouseSnapshot | undefined {
  return cache.get(houseId);
}

export function peekHouseModel(houseId: string): HouseModel | undefined {
  return cache.get(houseId)?.model;
}

export function evictHouseSnapshot(houseId: string): void {
  cache.delete(houseId);
  // The fast path requires both maps, but keep them in lockstep so a
  // snapshot eviction can never leave a stale meta entry behind.
  projectMeta.delete(houseId);
}

/** Project shell around a cached house: identity, storage backend, kind. */
export interface CachedProjectMeta {
  name: string;
  path: string | null;
  kind: "scratch" | "sample" | "opened" | "imported";
  persistence: "desktop" | "browser";
}

const projectMeta = new Map<string, CachedProjectMeta>();

/** Remember how a house was opened so a cached revisit restores it exactly. */
export function rememberProjectMeta(houseId: string, meta: CachedProjectMeta): void {
  if (!houseId) return;
  projectMeta.delete(houseId);
  projectMeta.set(houseId, meta);
  for (const id of [...projectMeta.keys()]) {
    if (projectMeta.size <= HOUSE_CACHE_LIMIT) break;
    if (!isPinned(id)) projectMeta.delete(id);
  }
}

/** Peek without touching recency. Use on the switch fast path. */
export function peekProjectMeta(houseId: string): CachedProjectMeta | undefined {
  return projectMeta.get(houseId);
}

/** Tests only. */
export function clearHouseSnapshotsForTests(): void {
  cache.clear();
  projectMeta.clear();
}

/** Tests only. Oldest first. */
export function houseCacheKeysForTests(): string[] {
  return [...cache.keys()];
}
