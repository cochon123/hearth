"use client";

import { Droplets } from "lucide-react";
import type { SystemScreen } from "@/systems/contract";
import { lazy3DRenderer } from "@/systems/lazy-3d";
import { PlumbingEmpty, PlumbingInspector } from "./inspector";
import { plumbingIntents } from "./intents";
import { plumbingTools } from "./tools";
import { PlumbingPalette } from "./palette";

/** How the studio draws and edits plumbing. The domain half is `plumbingDomain` in the engine. */
export const plumbingScreen: SystemScreen = {
  icon: Droplets,
  order: 30,
  tools: plumbingTools,
  Inspector: PlumbingInspector,
  EmptyState: PlumbingEmpty,
  Palette: PlumbingPalette,
  intents: plumbingIntents,
  render3D: lazy3DRenderer(() => import("./render-3d").then((mod) => mod.renderPlumbing3D)),
};
