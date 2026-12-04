/**
 * The drawing tools' state: the tool that is armed, the snapping step, and the shape a tool is drawing (docs/rebuild/step6-layouts.md, 2.5). Each layout keeps its own (`Layout.tools`), so
 * choosing another layout leaves the tools of the first as they were and none needs resetting. The house, the view and the open AI turn (`drawing`) stay shared, in the editor store.
 */
import { create, type StoreApi, type UseBoundStore } from "zustand";
import { SNAP_COARSE_MM, SNAP_FINE_MM } from "@/core/geometry/snap";
import type { ToolDraft } from "@/systems/contract";

export interface ToolState {
  activeToolId: string;
  snapMm: number;
  draft: ToolDraft | null;
  setTool: (id: string) => void;
  setSnapMm: (mm: number) => void;
  setDraft: (draft: ToolDraft | null) => void;
}

export type ToolStore = UseBoundStore<StoreApi<ToolState>>;

const everyStore: ToolStore[] = [];

export function createToolStore(): ToolStore {
  const store = create<ToolState>()((set) => ({
    activeToolId: "select",
    snapMm: SNAP_FINE_MM,
    draft: null,
    setTool: (id) => set({ activeToolId: id, draft: null }),
    setSnapMm: (mm) => set({ snapMm: mm === SNAP_COARSE_MM ? SNAP_COARSE_MM : SNAP_FINE_MM }),
    setDraft: (draft) => set({ draft }),
  }));
  everyStore.push(store);
  return store;
}

/** Another system, or another house: every layout's tools start again on `toolId`, with nothing drawn. */
export function armEveryTool(toolId: string): void {
  for (const store of everyStore) store.getState().setTool(toolId);
}

/** Another storey, house or focus: whatever a tool was drawing is dropped, in every layout. */
export function dropEveryDraft(): void {
  for (const store of everyStore) if (store.getState().draft) store.getState().setDraft(null);
}

/** For a layout with no drawing tools, and a part given no layout's tools (a test that renders it alone): nothing armed. */
export const IDLE_TOOLS: ToolStore = createToolStore();
