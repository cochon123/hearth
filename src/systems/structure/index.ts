"use client";

import { Columns3 } from "lucide-react";
import type { SystemScreen } from "@/systems/contract";
import { StructureEmpty, StructureInspector } from "./inspector";
import { structureIntents } from "./intents";
import { structureTools } from "./tools";

/** How the studio draws and edits structure. The domain half is `structureDomain` in the engine. */
export const structureScreen: SystemScreen = {
  icon: Columns3,
  order: 20,
  tools: structureTools,
  Inspector: StructureInspector,
  EmptyState: StructureEmpty,
  intents: structureIntents,
};
