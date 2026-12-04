"use client";

import { ClipboardList } from "lucide-react";
import type { SystemScreen } from "@/systems/contract";
import { BuildSheetSummary } from "./inspector";

/** How the studio shows the build sheet. The domain half is `buildSheetDomain` in the engine. */
export const buildSheetScreen: SystemScreen = {
  icon: ClipboardList,
  order: 90,
  tools: [],
  Inspector: () => <BuildSheetSummary />,
  EmptyState: BuildSheetSummary,
  intents: [
    {
      id: "build-sheet.open",
      label: "Open build sheet",
      keywords: ["bom", "quantities", "cost", "price", "estimate", "sheet"],
      group: "Build sheet",
      run: ({ api, close }) => {
        api.setSystem("build-sheet");
        close();
      },
    },
  ],
};
