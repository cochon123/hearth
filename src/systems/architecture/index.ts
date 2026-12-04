"use client";

import { House } from "lucide-react";
import type { SystemScreen } from "@/systems/contract";
import { ArchitectureEmpty, ArchitectureInspector } from "./inspector";
import { architectureIntents } from "./intents";
import { architectureTools } from "./tools";

/** How the studio draws and edits architecture. The domain half is `architectureDomain` in the engine. */
export const architectureScreen: SystemScreen = {
  icon: House,
  order: 10,
  tools: architectureTools,
  Inspector: ArchitectureInspector,
  EmptyState: ArchitectureEmpty,
  intents: architectureIntents,
};
