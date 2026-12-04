"use client";

import { BoxSelect, Columns3, Square } from "lucide-react";
import { distance } from "@/core/geometry/points";
import type { EditorTool } from "@/systems/contract";

export const structureTools: EditorTool[] = [
  {
    id: "select",
    label: "Select",
    shortcut: "V",
    icon: BoxSelect,
    cursor: "default",
  },
  {
    id: "beam",
    label: "Beam",
    shortcut: "B",
    icon: Columns3,
    cursor: "crosshair",
    onPointerDown: (event, api) => {
      if (!api.draft || api.draft.toolId !== "beam" || api.draft.points.length === 0) {
        api.setDraft({ toolId: "beam", points: [event.snapped] });
        return;
      }
      const start = api.draft.points[0]!;
      if (distance(start, event.snapped) < 80) {
        api.setDraft(null);
        return;
      }
      api.dispatch({
        type: "structure.addBeam",
        payload: { levelId: api.activeLevelId, a: start, b: event.snapped },
      });
      api.setDraft(null);
    },
    onPointerMove: (event, api) => {
      if (!api.draft || api.draft.toolId !== "beam" || !api.draft.points[0]) return;
      api.setDraft({ toolId: "beam", points: [api.draft.points[0], event.snapped] });
    },
    onKeyDown: (event, api) => {
      if (event.key === "Escape") api.setDraft(null);
    },
  },
  {
    id: "post",
    label: "Post",
    shortcut: "P",
    icon: Square,
    cursor: "cell",
    onPointerDown: (event, api) => {
      api.dispatch({
        type: "structure.addPost",
        payload: { levelId: api.activeLevelId, position: event.snapped },
      });
    },
  },
];
