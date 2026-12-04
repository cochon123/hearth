"use client";

import { Wind } from "lucide-react";
import type { SystemScreen } from "@/systems/contract";
import { lazy3DRenderer } from "@/systems/lazy-3d";
import { HvacEmpty, HvacInspector } from "./inspector";
import { hvacIntents } from "./intents";
import { HvacPalette } from "./palette";
import { hvacTools } from "./tools";

/** How the studio draws and edits hvac. The domain half is `hvacDomain` in the engine. */
export const hvacScreen: SystemScreen = {
  icon: Wind,
  order: 50,
  tools: hvacTools,
  Inspector: HvacInspector,
  EmptyState: HvacEmpty,
  Palette: HvacPalette,
  intents: hvacIntents,
  render3D: lazy3DRenderer(() => import("./render-3d").then((mod) => mod.renderHvac3D)),
};
