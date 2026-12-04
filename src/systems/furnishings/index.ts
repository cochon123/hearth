"use client";

import { Armchair } from "lucide-react";
import type { SystemScreen } from "@/systems/contract";
import { lazy3DRenderer } from "@/systems/lazy-3d";
import { FurnishingsEmpty, FurnishingsInspector } from "./inspector";
import { furnishingsIntents } from "./intents";
import { furnishingsTools } from "./tools";
import { FurnishingsPalette } from "./palette";

/** How the studio draws and edits furnishings. The domain half is `furnishingsDomain` in the engine. */
export const furnishingsScreen: SystemScreen = {
  icon: Armchair,
  order: 15,
  tools: furnishingsTools,
  Inspector: FurnishingsInspector,
  EmptyState: FurnishingsEmpty,
  Palette: FurnishingsPalette,
  intents: furnishingsIntents,
  render3D: lazy3DRenderer(() => import("./render-3d").then((mod) => mod.renderFurnishings3D)),
};
