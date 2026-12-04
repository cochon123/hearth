"use client";

import { Zap } from "lucide-react";
import type { SystemScreen } from "@/systems/contract";
import { lazy3DRenderer } from "@/systems/lazy-3d";
import { ElectricalEmpty, ElectricalInspector } from "./inspector";
import { electricalIntents } from "./intents";
import { ElectricalPalette } from "./palette";
import { electricalTools } from "./tools";

/** How the studio draws and edits electrical. The domain half is `electricalDomain` in the engine. */
export const electricalScreen: SystemScreen = {
  icon: Zap,
  order: 40,
  tools: electricalTools,
  Inspector: ElectricalInspector,
  EmptyState: ElectricalEmpty,
  Palette: ElectricalPalette,
  intents: electricalIntents,
  render3D: lazy3DRenderer(() => import("./render-3d").then((mod) => mod.renderElectrical3D)),
};
