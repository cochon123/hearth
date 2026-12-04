"use client";

import { AppWindow, BoxSelect, DoorClosed, PenLine, Spline } from "lucide-react";
import { distance } from "@/core/geometry/points";
import { pointsEqual } from "@/core/geometry/points";
import { DEFAULTS } from "@/core/model/defaults";
import type { Command } from "@/core/commands/types";
import type { Point2 } from "@/core/geometry/points";
import type { HouseModel } from "@/core/model/types";
import type { EditorTool } from "@/systems/contract";
import { closestWall } from "./hit";

/**
 * What each tool commits, as the command it dispatches: one place for the tool and for whatever shows what the tool is about to do (the plan's preview of a wall being drawn, a room being
 * closed, a door about to be placed), so that what is shown is what the click does.
 */
export const WALL_MIN_MM = 80;
export function wallCommand(levelId: string, a: Point2, b: Point2): Command | null {
  if (distance(a, b) < WALL_MIN_MM) return null;
  return { type: "architecture.addWall", payload: { levelId, a, b, thicknessMm: DEFAULTS.wallThicknessInternalMm, wallRole: "internal" } } as Command;
}
export function roomCommand(levelId: string, polygon: readonly Point2[]): Command | null {
  if (polygon.length < 3) return null;
  return { type: "architecture.addRoom", payload: { levelId, polygon: [...polygon], name: "Room", roomType: "other" } } as Command;
}
/** The door or window a click at `world` would place: on the nearest wall, centred on the point; null where there is no wall. */
export function openingCommand(kind: "door" | "window", model: HouseModel, levelId: string, world: Point2): { command: Command; wallId: string; offsetMm: number; widthMm: number } | null {
  const found = closestWall(model, levelId, world);
  if (!found) return null;
  const widthMm = kind === "door" ? DEFAULTS.doorWidthMm : DEFAULTS.windowWidthMm;
  const offsetMm = Math.max(0, found.offsetMm - widthMm / 2);
  const type = kind === "door" ? "architecture.addDoor" : "architecture.addWindow";
  return { command: { type, payload: { levelId, wallId: found.wallId, offsetMm, widthMm } } as Command, wallId: found.wallId, offsetMm, widthMm };
}

function finishWall(api: Parameters<NonNullable<EditorTool["onPointerDown"]>>[1], end: { x: number; y: number }) {
  const start = api.draft?.points[0];
  if (!start) return;
  const command = wallCommand(api.activeLevelId, start, end);
  if (!command) {
    api.setDraft(null);
    return;
  }
  api.dispatch(command);
  api.setDraft({ toolId: "wall", points: [end] });
}

export const architectureTools: EditorTool[] = [
  {
    id: "select",
    label: "Select",
    shortcut: "V",
    icon: BoxSelect,
    cursor: "default",
  },
  {
    id: "wall",
    label: "Wall",
    shortcut: "W",
    icon: PenLine,
    cursor: "crosshair",
    onPointerDown: (event, api) => {
      const p = event.shiftKey && api.draft?.points[0]
        ? ortho(api.draft.points[0], event.snapped)
        : event.snapped;
      if (!api.draft || api.draft.toolId !== "wall" || api.draft.points.length === 0) {
        api.setDraft({ toolId: "wall", points: [p] });
        return;
      }
      finishWall(api, p);
    },
    onPointerMove: (event, api) => {
      if (!api.draft || api.draft.toolId !== "wall") return;
      const start = api.draft.points[0];
      if (!start) return;
      const p = event.shiftKey ? ortho(start, event.snapped) : event.snapped;
      api.setDraft({ toolId: "wall", points: [start, p] });
    },
    onKeyDown: (event, api) => {
      if (event.key === "Escape") api.setDraft(null);
      if (event.key === "Enter") api.setDraft(null);
    },
  },
  {
    id: "room",
    label: "Room",
    shortcut: "R",
    icon: Spline,
    cursor: "crosshair",
    onPointerDown: (event, api) => {
      const p = event.snapped;
      const pts = api.draft?.toolId === "room" ? api.draft.points : [];
      if (pts.length >= 3 && distance(p, pts[0]!) < 300) {
        api.dispatch(roomCommand(api.activeLevelId, pts)!);
        api.setDraft(null);
        return;
      }
      if (pts.length > 0 && pointsEqual(p, pts[pts.length - 1]!, 20)) return;
      api.setDraft({ toolId: "room", points: [...pts, p] });
    },
    onKeyDown: (event, api) => {
      if (event.key === "Escape") api.setDraft(null);
      if (event.key === "Enter" && api.draft && api.draft.points.length >= 3) {
        api.dispatch(roomCommand(api.activeLevelId, api.draft.points)!);
        api.setDraft(null);
      }
    },
  },
  {
    id: "door",
    label: "Door",
    shortcut: "D",
    icon: DoorClosed,
    cursor: "cell",
    onPointerDown: (event, api) => {
      const placed = openingCommand("door", api.model, api.activeLevelId, event.world);
      if (placed) api.dispatch(placed.command);
    },
  },
  {
    id: "window",
    label: "Window",
    shortcut: "N",
    icon: AppWindow,
    cursor: "cell",
    onPointerDown: (event, api) => {
      const placed = openingCommand("window", api.model, api.activeLevelId, event.world);
      if (placed) api.dispatch(placed.command);
    },
  },
];

function ortho(origin: { x: number; y: number }, target: { x: number; y: number }) {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  if (Math.abs(dx) >= Math.abs(dy)) return { x: target.x, y: origin.y };
  return { x: origin.x, y: target.y };
}
