"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { resolveProjectId } from "@/editor/experience/recents";

export const DEFAULT_CANVAS_WIDTH_PCT = 64;
export const CANVAS_MIN_PX = 380;
export const CHAT_MIN_PX = 360;
export const CANVAS_SHEET_BREAKPOINT_PX = 980;
export const SIDEBAR_WIDTH_PX = 260;
export const SIDEBAR_MIN_WIDTH_PX = 180;
export const SIDEBAR_MAX_WIDTH_PX = 520;
export const DEFAULT_PROJECT_ID = "scratch";

interface ProjectPanelState {
  sidebarOpen: boolean;
  canvasOpen: boolean;
  /** Set on the first `turn.started` so later closes stay closed. */
  canvasOpenedOnce: boolean;
  canvasWidthPct: number;
  canvasExpanded: boolean;
  sidebarWidthPx: number;
}

export const DEFAULT_PANEL_STATE: ProjectPanelState = {
  sidebarOpen: false,
  canvasOpen: false,
  canvasOpenedOnce: false,
  canvasWidthPct: DEFAULT_CANVAS_WIDTH_PCT,
  canvasExpanded: false,
  sidebarWidthPx: SIDEBAR_WIDTH_PX,
};

export function clampCanvasWidthPct(pct: number, containerPx: number): number {
  const safe = Number.isFinite(pct) ? pct : DEFAULT_CANVAS_WIDTH_PCT;
  const minPct = containerPx > 0 ? (CANVAS_MIN_PX / containerPx) * 100 : 20;
  const maxPct = containerPx > 0 ? ((containerPx - CHAT_MIN_PX - 6) / containerPx) * 100 : 80;
  return Math.min(Math.max(minPct, maxPct), Math.max(minPct, Math.min(80, Math.max(20, safe))));
}

function memoryStorage(): {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
} {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function panelStorage() {
  if (typeof window === "undefined") return memoryStorage();
  try {
    return window.localStorage;
  } catch {
    return memoryStorage();
  }
}

function sliceFor(
  byProjectId: Record<string, ProjectPanelState>,
  projectId: string,
): ProjectPanelState {
  return byProjectId[projectId] ?? DEFAULT_PANEL_STATE;
}

function writeSlice(
  byProjectId: Record<string, ProjectPanelState>,
  projectId: string,
  patch: Partial<ProjectPanelState>,
): Record<string, ProjectPanelState> {
  const current = sliceFor(byProjectId, projectId);
  return {
    ...byProjectId,
    [projectId]: { ...current, ...patch },
  };
}

interface PanelStoreState {
  byProjectId: Record<string, ProjectPanelState>;
  activeProjectId: string;
  setActiveProjectId: (projectId: string) => void;
  toggleSidebar: (projectId?: string) => void;
  setSidebarOpen: (open: boolean, projectId?: string) => void;
  toggleCanvas: (projectId?: string) => void;
  setCanvasOpen: (open: boolean, projectId?: string) => void;
  openCanvasOnFirstTurn: (projectId?: string) => void;
  setCanvasWidthPct: (pct: number, projectId?: string) => void;
  setSidebarWidthPx: (width: number, projectId?: string) => void;
  toggleCanvasExpanded: (projectId?: string) => void;
  setCanvasExpanded: (expanded: boolean, projectId?: string) => void;
}

export const usePanelStore = create<PanelStoreState>()(
  persist(
    (set, get) => ({
      byProjectId: {},
      activeProjectId: DEFAULT_PROJECT_ID,
      setActiveProjectId: (projectId) => {
        const id = projectId || DEFAULT_PROJECT_ID;
        if (get().activeProjectId === id) return;
        set({ activeProjectId: id });
      },
      toggleSidebar: (projectId) => {
        const id = projectId ?? get().activeProjectId;
        const current = sliceFor(get().byProjectId, id);
        set({
          byProjectId: writeSlice(get().byProjectId, id, {
            sidebarOpen: !current.sidebarOpen,
          }),
        });
      },
      setSidebarOpen: (open, projectId) => {
        const id = projectId ?? get().activeProjectId;
        set({
          byProjectId: writeSlice(get().byProjectId, id, { sidebarOpen: open }),
        });
      },
      toggleCanvas: (projectId) => {
        const id = projectId ?? get().activeProjectId;
        const current = sliceFor(get().byProjectId, id);
        const canvasOpen = !current.canvasOpen;
        set({
          byProjectId: writeSlice(get().byProjectId, id, {
            canvasOpen,
            canvasExpanded: canvasOpen ? current.canvasExpanded : false,
          }),
        });
      },
      setCanvasOpen: (open, projectId) => {
        const id = projectId ?? get().activeProjectId;
        set({
          byProjectId: writeSlice(get().byProjectId, id, {
            canvasOpen: open,
            canvasExpanded: open ? sliceFor(get().byProjectId, id).canvasExpanded : false,
          }),
        });
      },
      openCanvasOnFirstTurn: (projectId) => {
        const id = projectId ?? get().activeProjectId;
        const current = sliceFor(get().byProjectId, id);
        if (current.canvasOpenedOnce) return;
        set({
          byProjectId: writeSlice(get().byProjectId, id, {
            canvasOpen: true,
            canvasOpenedOnce: true,
          }),
        });
      },
      setCanvasWidthPct: (pct, projectId) => {
        const id = projectId ?? get().activeProjectId;
        const next = Number.isFinite(pct) ? Math.min(80, Math.max(20, pct)) : DEFAULT_CANVAS_WIDTH_PCT;
        set({
          byProjectId: writeSlice(get().byProjectId, id, { canvasWidthPct: next }),
        });
      },
      setSidebarWidthPx: (width, projectId) => {
        const id = projectId ?? get().activeProjectId;
        const next = Number.isFinite(width)
          ? Math.min(SIDEBAR_MAX_WIDTH_PX, Math.max(SIDEBAR_MIN_WIDTH_PX, width))
          : SIDEBAR_WIDTH_PX;
        set({
          byProjectId: writeSlice(get().byProjectId, id, { sidebarWidthPx: next }),
        });
      },
      toggleCanvasExpanded: (projectId) => {
        const id = projectId ?? get().activeProjectId;
        const current = sliceFor(get().byProjectId, id);
        set({
          byProjectId: writeSlice(get().byProjectId, id, {
            canvasExpanded: !current.canvasExpanded,
            canvasOpen: true,
          }),
        });
      },
      setCanvasExpanded: (expanded, projectId) => {
        const id = projectId ?? get().activeProjectId;
        set({
          byProjectId: writeSlice(get().byProjectId, id, {
            canvasExpanded: expanded,
            canvasOpen: expanded ? true : sliceFor(get().byProjectId, id).canvasOpen,
          }),
        });
      },
    }),
    {
      name: "hearth:panel-state:v1",
      storage: createJSONStorage(() => panelStorage()),
      partialize: (state) => ({ byProjectId: state.byProjectId }),
    },
  ),
);

/** Open the plan on the first `turn.started`. Later toggles stay under the user. */
export function openCanvasOnFirstTurn(projectId?: string): void {
  usePanelStore.getState().openCanvasOnFirstTurn(projectId);
}

// Canonical project key lives in `src/editor/experience/recents.ts` so the
// shell, threads, and perf tooling cannot disagree. Re-exported here so
// existing `panel-store` importers keep working.
export { resolveProjectId };

export function resetPanelStoreForTests(): void {
  usePanelStore.setState({
    byProjectId: {},
    activeProjectId: DEFAULT_PROJECT_ID,
  });
}
