import type { HouseModel } from "@/core/model/types";
import type { ExploreHit } from "../contracts";
import { colorPanelFor, finishPanelFor } from "../panel-presets";
import { useExploreStore } from "../store";

/**
 * The selection card's Colour and Material actions: put the right preset panel
 * in the dock for what was clicked. Panels are the same ones the AI makes, so
 * the person and the design partner share one set of controls.
 */

export function openColorPanel(model: HouseModel, hit: ExploreHit): void {
  useExploreStore.getState().upsertPanel(colorPanelFor(model, hit));
}

export function openMaterialPanel(model: HouseModel, hit: ExploreHit): void {
  useExploreStore.getState().upsertPanel(finishPanelFor(model, hit));
}
