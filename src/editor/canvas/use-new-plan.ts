"use client";

import { useMemo } from "react";
import { effectiveHiddenIds, filteredViewModel } from "@/editor/element-visibility";
import { useCompiledHouse, type CompiledHouse } from "@/editor/compiled-house";
import { usePaintedModel } from "@/editor/painted-model";
import { pickIndexOf, type PickIndex } from "./new-pick";
import { ratioForScale } from "./new-plan";
import type { TradeRole, Trades } from "@hearth/compiler";
import type { Preview } from "./new-plan-preview";
import { useLivePreview } from "./use-live-preview";

/** What the plan view needs of the new painter, once the compiler has made the house on show. */
export interface NewPlanState {
  /** The compiled house this level is drawn from; null until it exists (and for a level it has no storey for): the plan is blank for the moment. */
  base: CompiledHouse | null;
  /** What the base is drawn from: the building of the gesture in progress (a drag, a wall being drawn) while there is one and the house is small enough to keep up, else the base itself. */
  shown: CompiledHouse | null;
  index: PickIndex | null;
  /** The ratio the drawing is made at for this zoom. */
  ratio: number;
  /** What is left out of the drawing because its layer is switched off. */
  leaveOut: { furniture: boolean; structure: boolean; fixtures: boolean };
  /** The role each trade the compiler draws has in this view (the painter's: `active`, `ghost`, `off`): the layer rules, from what is worked on and what is switched off. */
  trades: Trades;
}

/**
 * The new painter's state for the plan on screen. The house it compiles is the house as it is shown (what the person hid is not in it), as it stands once the last edit or drop is in. While the
 * person is in the middle of a gesture, `shown` is the building that gesture would make (`use-live-preview.ts`).
 */
export function useNewPlan(levelId: string, activeSystemId: string, hiddenSystemIds: readonly string[], hiddenElementIds: readonly string[], scale: number, preview: Preview | null = null): NewPlanState {
  const committed = usePaintedModel();
  const hidden = useMemo(() => effectiveHiddenIds(committed, hiddenElementIds), [committed, hiddenElementIds]);
  const shownHouse = useMemo(() => filteredViewModel(committed, hidden), [committed, hidden]);
  const compiled = useCompiledHouse(shownHouse, true);
  const base = compiled && compiled.storeyOfLevel.has(levelId) ? compiled : null;
  const index = useMemo(() => (base ? pickIndexOf(base, levelId) : null), [base, levelId]);
  // what is drawn is the building the gesture would make; what is picked and outlined is the committed one
  const made = useLivePreview(base, !hiddenElementIds.length ? preview : null);
  const shown = made && made.storeyOfLevel.has(levelId) ? made : base;
  const ratio = ratioForScale(scale);
  const structure = hiddenSystemIds.includes("structure");
  const furniture = hiddenSystemIds.includes("furnishings");
  // the layer rules of the trades, in the painter's words: switched off, the one worked on, or shown and faint
  const role = (id: string): TradeRole => (hiddenSystemIds.includes(id) ? "off" : activeSystemId === id ? "active" : "ghost");
  const plumbing = role("plumbing"), electrical = role("electrical"), heating = role("hvac");
  const trades = useMemo<Trades>(() => ({ plumbing, electrical, heating }), [plumbing, electrical, heating]);
  const fixtures = plumbing === "off";
  return useMemo(() => ({ base, shown, index, ratio, leaveOut: { furniture, structure, fixtures }, trades }), [base, shown, index, ratio, furniture, structure, fixtures, trades]);
}
