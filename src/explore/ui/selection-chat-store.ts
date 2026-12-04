"use client";

import { create } from "zustand";
import { useEditorStore } from "@/editor/store";
import type { ExploreHit } from "../contracts";
import { pickInWalkthrough } from "../pick";
import { useExploreStore } from "../store";
import { describePicked } from "./labels";

export interface SelectionPromptRun {
  id: string;
  threadId: string;
  houseId: string;
  picked: ExploreHit;
  title: string;
  turnId: string | null;
}

/** The floating composer is the conversation's composer, placed in the HUD. */
export const useSelectionChatStore = create<{
  floating: boolean;
  /** Panels the conversation shows under the reply that opened them; the view leaves them out while the chat is beside it. */
  panelsInChat: readonly string[];
  composerHost: HTMLDivElement | null;
  setComposerHost: (host: HTMLDivElement | null) => void;
  run: SelectionPromptRun | null;
}>((set) => ({
  floating: false,
  panelsInChat: [],
  composerHost: null,
  setComposerHost: (composerHost) => set({ composerHost }),
  run: null,
}));

export function beginSelectionPrompt(threadId: string): SelectionPromptRun | null {
  const picked = useExploreStore.getState().picked;
  if (!picked) return null;
  const { model } = useEditorStore.getState();
  const run: SelectionPromptRun = {
    id: crypto.randomUUID(),
    threadId,
    houseId: model.id,
    picked,
    title: describePicked(useExploreStore.getState().shownVisit, picked).title,
    turnId: null,
  };
  useSelectionChatStore.setState({ run });
  const active = typeof document === "undefined" ? null : document.activeElement;
  if (active instanceof HTMLElement && useSelectionChatStore.getState().composerHost?.contains(active)) active.blur();
  return run;
}

export function attachSelectionPromptTurn(run: SelectionPromptRun, turnId: string): void {
  if (useSelectionChatStore.getState().run?.id !== run.id) return;
  useSelectionChatStore.setState({ run: { ...run, turnId } });
}

export function finishSelectionPrompt(run: SelectionPromptRun): void {
  if (useSelectionChatStore.getState().run?.id !== run.id) return;
  useSelectionChatStore.setState({ run: null });
  // Finishing an earlier request must leave a newly clicked piece alone.
  if (useExploreStore.getState().picked === run.picked) pickInWalkthrough(null);
}
