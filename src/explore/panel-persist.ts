import { useEditorStore } from "@/editor/store";
import type { ExplorePanel } from "./contracts";
import { useExploreStore } from "./store";
import { panelSchema } from "./panel-schema";

/**
 * Remembers open walkthrough panels per house. The shared shell calls
 * `startPanelPersistence` once when it mounts; this module only
 * reads the stores and `localStorage`.
 */

const KEY_PREFIX = "hearth.explore.panels.v1:";

/** Stored JSON cap. Older panels are dropped first so a huge note cannot fill storage. */
export const EXPLORE_PANELS_STORAGE_LIMIT = 48_000;

function storageKey(houseId: string): string {
  return `${KEY_PREFIX}${houseId}`;
}

function loadPanels(houseId: string): ExplorePanel[] {
  if (typeof window === "undefined" || !houseId) return [];
  try {
    const raw = window.localStorage.getItem(storageKey(houseId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap(value => {
      const panel = panelSchema.safeParse(value);
      return panel.success ? [panel.data as ExplorePanel] : [];
    });
  } catch {
    return [];
  }
}

function savePanels(houseId: string, panels: readonly ExplorePanel[]): void {
  if (typeof window === "undefined" || !houseId) return;
  let kept = panels.slice();
  let raw = JSON.stringify(kept);
  while (raw.length > EXPLORE_PANELS_STORAGE_LIMIT && kept.length > 0) {
    kept = kept.slice(1);
    raw = JSON.stringify(kept);
  }
  if (raw.length > EXPLORE_PANELS_STORAGE_LIMIT) raw = "[]";
  try {
    window.localStorage.setItem(storageKey(houseId), raw);
  } catch {
    // Storage full or blocked: the panels still work until the next visit.
  }
}

/**
 * Save and restore walkthrough panels for the open house.
 * Returns a stop function. Safe to call where `window` is missing.
 */
export function startPanelPersistence(): () => void {
  if (typeof window === "undefined") return () => {};

  let houseId = useEditorStore.getState().model.id;
  let writing = true;
  useExploreStore.setState({ panels: loadPanels(houseId) });
  writing = false;

  const unsubExplore = useExploreStore.subscribe((state, prev) => {
    if (writing) return;
    if (prev && state.panels === prev.panels) return;
    savePanels(houseId, state.panels);
  });

  const unsubEditor = useEditorStore.subscribe((state) => {
    const nextId = state.model.id;
    if (nextId === houseId) return;
    houseId = nextId;
    writing = true;
    useExploreStore.setState({ panels: loadPanels(nextId) });
    writing = false;
  });

  return () => {
    unsubExplore();
    unsubEditor();
  };
}
