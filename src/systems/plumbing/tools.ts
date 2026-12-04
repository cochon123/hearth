"use client";

import { BoxSelect, Cylinder, Droplets, Spline } from "lucide-react";
import type { Command } from "@/core/commands/types";
import { distance, type Point2 } from "@/core/geometry/points";
import type { HouseModel } from "@/core/model/types";
import { orthoFrom } from "@/core/geometry/snap";
import type { EditorTool } from "@/systems/contract";
import { specFor, type FixtureType, type PipeMaterial, type RunType } from "@/systems/plumbing/catalog";
import { plumbingSnapPoint, snapFixturePlacement } from "@/systems/plumbing/geometry";
import { usePlumbingPalette } from "./palette-state";

/** What the palette has chosen: the fixture, and the pipe, the next click would place. */
export interface PlumbingChoice {
  fixtureType: FixtureType;
  runType: RunType;
  diameterMm: number;
  material: PipeMaterial;
}

/**
 * What each plumbing tool commits, as the command it dispatches: one place for the tool and for the plan's preview of it (the fixture standing where the click would put it, turned to its wall;
 * the pipe being drawn), so what is shown is what the click does.
 */
export function runCommand(levelId: string, points: readonly Point2[], choice: PlumbingChoice): Command | null {
  const last = points[points.length - 1], prev = points[points.length - 2];
  const cleaned = last && prev && distance(last, prev) < 40 ? points.slice(0, -1) : points;
  if (cleaned.length < 2) return null;
  return { type: "plumbing.addRun", payload: { levelId, runType: choice.runType, points: [...cleaned], diameterMm: choice.diameterMm, material: choice.material } } as Command;
}
export function fixtureCommand(model: HouseModel, levelId: string, at: Point2, choice: PlumbingChoice): Command {
  const spec = specFor(choice.fixtureType);
  const placed = snapFixturePlacement(model, levelId, at, spec.depthMm, { preferExternal: choice.fixtureType === "hose-bib" || choice.fixtureType === "water-service" });
  return { type: "plumbing.addFixture", payload: { levelId, fixtureType: choice.fixtureType, position: placed.position, rotation: placed.rotation, wallId: placed.wallId, offsetMm: placed.offsetMm } } as Command;
}

function finishRun(api: Parameters<NonNullable<EditorTool["onPointerDown"]>>[1]) {
  const pts = api.draft?.points ?? [];
  if (pts.length < 2) {
    api.setDraft(null);
    return;
  }
  const command = runCommand(api.activeLevelId, pts, usePlumbingPalette.getState());
  if (!command) {
    api.setDraft(null);
    return;
  }
  api.dispatch(command);
  api.setDraft(null);
}

export const plumbingTools: EditorTool[] = [
  {
    id: "select",
    label: "Select",
    shortcut: "V",
    icon: BoxSelect,
    cursor: "default",
  },
  {
    id: "fixture",
    label: "Place fixture",
    shortcut: "F",
    icon: Droplets,
    cursor: "cell",
    onPointerDown: (event, api) => {
      const pal = usePlumbingPalette.getState();
      if (pal.placeMode === "bathroom-group") {
        api.dispatch({
          type: "plumbing.addBathroomGroup",
          payload: { levelId: api.activeLevelId, origin: event.world },
        });
        pal.setPlaceMode("fixture");
        return;
      }
      api.dispatch(fixtureCommand(api.model, api.activeLevelId, event.snapped, pal));
    },
    onPointerMove: (event, api) => {
      api.setDraft({ toolId: "fixture", points: [event.snapped] });
    },
    onKeyDown: (event, api) => {
      if (event.key === "Escape") api.setDraft(null);
    },
  },
  {
    id: "run",
    label: "Draw run",
    shortcut: "P",
    icon: Spline,
    cursor: "crosshair",
    onPointerDown: (event, api) => {
      const p = plumbingSnapPoint(api.model, api.activeLevelId, event.world, api.snapMm);
      const pts = api.draft?.toolId === "run" ? api.draft.points : [];
      const last = pts[pts.length - 1];
      const next = event.shiftKey && last ? orthoFrom(last, p) : p;
      if (event.original.detail === 2 && pts.length >= 2) {
        finishRun(api);
        return;
      }
      if (last && distance(last, next) < 20) return;
      api.setDraft({ toolId: "run", points: [...pts, next] });
    },
    onPointerMove: (event, api) => {
      if (!api.draft || api.draft.toolId !== "run" || api.draft.points.length === 0) return;
      const committed = api.draft.points;
      const lastCommitted = committed[committed.length - 1]!;
      const hover = plumbingSnapPoint(api.model, api.activeLevelId, event.world, api.snapMm);
      const p = event.shiftKey ? orthoFrom(lastCommitted, hover) : hover;
      api.setDraft({
        toolId: "run",
        points: committed,
        meta: { hover: p },
      });
    },
    onKeyDown: (event, api) => {
      if (event.key === "Escape") api.setDraft(null);
      if (event.key === "Enter") finishRun(api);
      if (event.key === "Backspace" && api.draft?.toolId === "run") {
        const pts = api.draft.points;
        if (pts.length <= 1) api.setDraft(null);
        else api.setDraft({ toolId: "run", points: pts.slice(0, -1), meta: api.draft.meta });
      }
    },
  },
  {
    id: "stack",
    label: "Place stack",
    shortcut: "K",
    icon: Cylinder,
    cursor: "cell",
    onPointerDown: (event, api) => {
      api.dispatch({
        type: "plumbing.addStack",
        payload: {
          levelId: api.activeLevelId,
          position: event.snapped,
          replicate: true,
        },
      });
    },
  },
];
