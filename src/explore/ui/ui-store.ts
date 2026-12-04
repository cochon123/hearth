"use client";

import { create } from "zustand";
import type { MinimapSize } from "./minimap-size";

/**
 * Overlay-only state: what the person has tucked away or dismissed. Kept apart
 * from the walkthrough store because the renderer and the AI never read it.
 */

const KEY = "hearth.explore.ui.v1";

interface Persisted {
  minimapOpen: boolean;
  hintDismissed: boolean;
  /** The map's plan as the person last sized it, apart on a phone and a wider view. */
  minimapSize: { narrow: MinimapSize | null; wide: MinimapSize | null };
}

const DEFAULTS: Persisted = { minimapOpen: true, hintDismissed: false, minimapSize: { narrow: null, wide: null } };

function readSize(value: unknown): MinimapSize | null {
  if (!value || typeof value !== "object") return null;
  const { width, height } = value as Partial<MinimapSize>;
  if (typeof width !== "number" || typeof height !== "number" || !(width > 0) || !(height > 0) || !Number.isFinite(width + height)) return null;
  return { width: Math.round(width), height: Math.round(height) };
}

function load(): Persisted {
  if (typeof window === "undefined") return DEFAULTS;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<Persisted>;
    return {
      minimapOpen: typeof parsed.minimapOpen === "boolean" ? parsed.minimapOpen : DEFAULTS.minimapOpen,
      hintDismissed: typeof parsed.hintDismissed === "boolean" ? parsed.hintDismissed : DEFAULTS.hintDismissed,
      minimapSize: { narrow: readSize(parsed.minimapSize?.narrow), wide: readSize(parsed.minimapSize?.wide) },
    };
  } catch {
    return DEFAULTS;
  }
}

function save(state: Persisted): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Storage blocked: the choice simply does not outlive this visit.
  }
}

interface ExploreUiState extends Persisted {
  /** The view is too narrow for a corner map: it stays tucked away until asked for, this visit only. */
  narrow: boolean;
  narrowMinimapOpen: boolean;
  /** The size of the view, in pixels, so the map stays within reach of it. */
  view: MinimapSize;
  /** Everything over the view is tucked away so the person can just look. Never remembered: each visit starts with the controls. */
  clearView: boolean;
  /** Counts pictures taken, so the view can flash once for each. */
  shutter: number;
  flashShutter: () => void;
  setNarrow: (narrow: boolean) => void;
  setView: (width: number, height: number) => void;
  setMinimapOpen: (open: boolean) => void;
  /** Remembers the map's plan size for the current kind of view. */
  setMinimapSize: (size: MinimapSize) => void;
  toggleMinimap: () => void;
  dismissHint: () => void;
  setClearView: (clear: boolean) => void;
  toggleClearView: () => void;
}

export const useExploreUiStore = create<ExploreUiState>((set, get) => {
  const persist = () => {
    const { minimapOpen, hintDismissed, minimapSize } = get();
    save({ minimapOpen, hintDismissed, minimapSize });
  };
  return {
    ...load(),
    narrow: false,
    narrowMinimapOpen: false,
    view: { width: 0, height: 0 },
    clearView: false,
    shutter: 0,
    flashShutter: () => set({ shutter: get().shutter + 1 }),
    setNarrow: (narrow) => set({ narrow }),
    setView: (width, height) => {
      const view = get().view;
      if (view.width !== width || view.height !== height) set({ view: { width, height } });
    },
    setMinimapOpen: (open) => {
      if (get().narrow) {
        set({ narrowMinimapOpen: open });
        return;
      }
      set({ minimapOpen: open });
      persist();
    },
    toggleMinimap: () => get().setMinimapOpen(!selectMinimapOpen(get())),
    setMinimapSize: (size) => {
      set({ minimapSize: { ...get().minimapSize, [get().narrow ? "narrow" : "wide"]: { width: Math.round(size.width), height: Math.round(size.height) } } });
      persist();
    },
    dismissHint: () => {
      set({ hintDismissed: true });
      persist();
    },
    setClearView: (clearView) => set({ clearView }),
    toggleClearView: () => set({ clearView: !get().clearView }),
  };
});

/** Whether the minimap is showing right now: the remembered choice, or the visit-only one on a narrow view. */
export function selectMinimapOpen(state: Pick<ExploreUiState, "narrow" | "narrowMinimapOpen" | "minimapOpen">): boolean {
  return state.narrow ? state.narrowMinimapOpen : state.minimapOpen;
}
