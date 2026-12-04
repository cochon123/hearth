"use client";

import { Paintbrush } from "lucide-react";
import type { SystemScreen } from "@/systems/contract";
import { FinishesEmpty, FinishesInspector } from "./inspector";
import { renderFinishesLayer } from "./render-layer";
import { finishesTools } from "./tools";

/** How the studio draws and edits finishes. The domain half is `finishesDomain` in the engine. */
export const finishesScreen: SystemScreen = {
  icon: Paintbrush,
  order: 15,
  tools: finishesTools,
  renderLayer: renderFinishesLayer,
  Inspector: FinishesInspector,
  EmptyState: FinishesEmpty,
};
