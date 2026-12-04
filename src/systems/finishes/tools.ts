"use client";

import { BoxSelect } from "lucide-react";
import type { EditorTool } from "@/systems/contract";

/** Finishes are chosen in conversation or from the inspector, not drawn. */
export const finishesTools: EditorTool[] = [
  {
    id: "select",
    label: "Select",
    shortcut: "V",
    icon: BoxSelect,
    cursor: "default",
  },
];
