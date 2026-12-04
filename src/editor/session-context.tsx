"use client";

import { createContext, useContext } from "react";
import type { Command } from "@/core/commands/types";
import type { HouseModel } from "@/core/model/types";
import type { QuantityLine } from "@/core/quantities";
import type { Issue } from "@/core/validation/types";
import { IDLE_TOOLS, type ToolStore } from "@/shell/tool-state";
import type { EditorApi } from "@/systems/contract";

interface EditorSessionActions {
  dispatch: (command: Command, label?: string) => void;
  dispatchBatch: (commands: Command[], label?: string) => void;
  expandIssues: () => void;
  setPriceOverride: (lineId: string, unitCost: number | null) => void;
  setContingencyPct: (pct: number) => void;
  api?: EditorApi;
  /** The layout's drawing tools, handed to `api`; none where the layout has none. */
  tools?: ToolStore | null;
}

export interface EditorSessionValue extends EditorSessionActions {
  api: EditorApi;
  model: HouseModel;
  issues: Issue[];
  quantities: QuantityLine[];
  priceOverrides: Record<string, number>;
  contingencyPct: number;
}

export const EditorSessionContext = createContext<EditorSessionActions | null>(null);

type EditorStoreHook = {
  getState: () => EditorSessionValue & { getApi: (tools: ToolStore) => EditorApi };
  <T>(selector: (state: EditorSessionValue & { getApi: (tools: ToolStore) => EditorApi }) => T): T;
};

let editorStore: EditorStoreHook | null = null;

/** Called from the editor store module after it is created. Keeps this file store-import free. */
export function bindEditorSessionStore(store: EditorStoreHook): void {
  editorStore = store;
}

export function useEditorSession(): EditorSessionValue {
  const actions = useContext(EditorSessionContext);
  if (!actions) {
    throw new Error("useEditorSession must be used inside the studio.");
  }
  const provided = actions as Partial<EditorSessionValue>;
  if (!editorStore) {
    if (provided.model && provided.api && provided.issues && provided.quantities) {
      return {
        dispatch: actions.dispatch,
        dispatchBatch: actions.dispatchBatch,
        expandIssues: actions.expandIssues,
        setPriceOverride: actions.setPriceOverride,
        setContingencyPct: actions.setContingencyPct,
        api: provided.api,
        model: provided.model,
        issues: provided.issues,
        quantities: provided.quantities,
        priceOverrides: provided.priceOverrides ?? {},
        contingencyPct: provided.contingencyPct ?? 0,
      };
    }
    throw new Error("useEditorSession must be used inside the studio.");
  }
  const model = editorStore((s) => s.model);
  const issues = editorStore((s) => s.issues);
  const quantities = editorStore((s) => s.quantities);
  const priceOverrides = editorStore((s) => s.priceOverrides);
  const contingencyPct = editorStore((s) => s.contingencyPct);
  const getApi = editorStore((s) => s.getApi);
  return {
    dispatch: actions.dispatch,
    dispatchBatch: actions.dispatchBatch,
    expandIssues: actions.expandIssues,
    setPriceOverride: actions.setPriceOverride,
    setContingencyPct: actions.setContingencyPct,
    api: provided.api ?? getApi(actions.tools ?? IDLE_TOOLS),
    model: provided.model ?? model,
    issues: provided.issues ?? issues,
    quantities: provided.quantities ?? quantities,
    priceOverrides: provided.priceOverrides ?? priceOverrides,
    contingencyPct: provided.contingencyPct ?? contingencyPct,
  };
}
