"use client";

import { BoxSelect, Armchair } from "lucide-react";
import type { EditorTool } from "@/systems/contract";
import { specFor } from "@/systems/furnishings/catalog";
import { snapToWall } from "@/systems/furnishings/geometry";
import { useFurnishingsPalette } from "./palette-state";

export const furnishingsTools: EditorTool[] = [
  {
    id: "select",
    label: "Select",
    shortcut: "V",
    icon: BoxSelect,
    cursor: "default",
  },
  {
    id: "furnishings.place",
    label: "Place",
    shortcut: "F",
    icon: Armchair,
    cursor: "cell",
    onPointerDown: (event, api) => {
      const type = useFurnishingsPalette.getState().objectType;
      const spec = specFor(type);
      const placed = spec.wallSnap
        ? snapToWall(api.model, api.activeLevelId, event.world, spec.depthMm)
        : { position: event.snapped, rotation: 0 };
      api.dispatch({
        type: "furnishings.addObject",
        payload: {
          levelId: api.activeLevelId,
          objectType: type,
          position: placed.position,
          rotation: placed.rotation,
          wallId: placed.wallId,
          offsetMm: placed.offsetMm,
        },
      });
    },
    onPointerMove: (event, api) => {
      api.setDraft({ toolId: "furnishings.place", points: [event.snapped] });
    },
    onKeyDown: (event, api) => {
      if (event.key === "Escape") api.setDraft(null);
    },
  },
];
