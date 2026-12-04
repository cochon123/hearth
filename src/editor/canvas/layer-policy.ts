import { useMemo } from "react";
import type { HouseModel } from "@/core/model/types";
import { useEditorStore } from "@/editor/store";
import type { Profile } from "@/shell/layout";
import { useProfile } from "@/shell/LayoutProvider";
import { hiddenLayerIds, isServiceLayer } from "@/systems/layer-visibility";
import { systemsSorted } from "@/systems/registry";

type EditorSnapshot = ReturnType<typeof useEditorStore.getState>;

const SYSTEM_IDS = systemsSorted().map((sys) => sys.id);
/** A focus on a whole wing says nothing about one trade; look at a handful. */
const CONCERN_SAMPLE = 64;

function addTrade(out: Set<string>, model: HouseModel, id: string): void {
  const systemId = model.elements[id]?.systemId;
  if (systemId && isServiceLayer(systemId)) out.add(systemId);
}

/** Trades the person or Hearth is dealing with right now: worked on, picked, or pointed at. */
export function concernedTrades(s: EditorSnapshot): string[] {
  const out = new Set<string>();
  if (isServiceLayer(s.activeSystemId)) out.add(s.activeSystemId);
  for (const id of s.selection.slice(0, CONCERN_SAMPLE)) addTrade(out, s.model, id);
  for (const id of (s.agentFocus?.ids ?? []).slice(0, CONCERN_SAMPLE)) addTrade(out, s.model, id);
  for (const h of s.agentHighlights) {
    if (h.kind === "attention" || h.kind === "select") addTrade(out, s.model, h.id);
  }
  return [...out];
}

/** Layers the plan and 3D leave out, for a non-reactive read (hit testing). */
export function hiddenLayersFor(s: EditorSnapshot, layers: Profile["layers"]): readonly string[] {
  return hiddenLayerIds({
    systemIds: SYSTEM_IDS,
    layers,
    hiddenSystemIds: s.hiddenSystemIds,
    concernedSystemIds: layers === "what-the-turn-touched" ? concernedTrades(s) : [],
  });
}

const EMPTY: readonly string[] = [];

/** Layers the plan and 3D leave out, as a stable list. */
export function useHiddenLayerIds(): readonly string[] {
  const { layers } = useProfile();
  const key = useEditorStore((s) => hiddenLayersFor(s, layers).join(","));
  return useMemo(() => (key ? key.split(",") : EMPTY), [key]);
}
