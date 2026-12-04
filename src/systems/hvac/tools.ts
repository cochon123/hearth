"use client";

import { AirVent, BoxSelect, Fan, PenLine, Thermometer } from "lucide-react";
import type { Command } from "@/core/commands/types";
import { distance, type Point2 } from "@/core/geometry/points";
import type { HouseModel } from "@/core/model/types";
import type { EditorTool } from "@/systems/contract";
import { WALL_HOSTED_EQUIPMENT } from "@/systems/hvac/catalog";
import { orthoFrom } from "@/core/geometry/snap";
import { closestWall, hvacZonesOf, snapToHvacDevice } from "@/systems/hvac/helpers";
import { useHvacUi, type HvacUiState } from "./store";

/** What the palette has chosen for the heating tools. */
export type HvacChoice = Pick<HvacUiState, "equipmentType" | "registerType" | "registerSizeMm" | "ductType" | "ductShape" | "ductMaterial" | "diameterMm" | "sizeMm">;

/**
 * What each heating tool commits, as the command it dispatches: one place for the tool and for the plan's preview of it, so what is shown is what the click does.
 */
export function ductCommand(levelId: string, points: readonly Point2[], ui: HvacChoice, meta: { fromId?: string; toId?: string } = {}): Command | null {
  if (points.length < 2) return null;
  return {
    type: "hvac.addDuct",
    payload: {
      levelId,
      points: [...points],
      ductType: ui.ductType,
      shape: ui.ductShape,
      diameterMm: ui.ductShape === "round" ? ui.diameterMm : undefined,
      sizeMm: ui.ductShape === "rectangular" ? ui.sizeMm : undefined,
      material: ui.ductMaterial,
      fromId: meta.fromId,
      toId: meta.toId,
    },
  } as Command;
}
export function equipmentCommand(model: HouseModel, levelId: string, ui: HvacChoice, at: { world: Point2; snapped: Point2 }): Command {
  const wall = WALL_HOSTED_EQUIPMENT.has(ui.equipmentType) ? closestWall(model, levelId, at.world) : null;
  return { type: "hvac.addEquipment", payload: { levelId, equipmentType: ui.equipmentType, position: at.snapped, ...(wall ? { wallId: wall.wall.id, offsetMm: wall.offsetMm } : {}) } } as Command;
}
export function registerCommand(levelId: string, ui: HvacChoice, at: Point2): Command {
  return { type: "hvac.addRegister", payload: { levelId, registerType: ui.registerType, position: at, sizeMm: ui.registerSizeMm } } as Command;
}
export function thermostatCommand(model: HouseModel, levelId: string, world: Point2, snapped: Point2): Command {
  const wall = closestWall(model, levelId, world);
  const zone = hvacZonesOf(model).find((z) => z.levelId === levelId);
  return { type: "hvac.addThermostat", payload: { levelId, position: snapped, wallId: wall?.wall.id, offsetMm: wall?.offsetMm, zoneId: zone?.id } } as Command;
}

function finishDuct(
  api: Parameters<NonNullable<EditorTool["onPointerDown"]>>[1],
) {
  const fromId = typeof api.draft?.meta?.fromId === "string" ? api.draft.meta.fromId : undefined;
  const toId = typeof api.draft?.meta?.toId === "string" ? api.draft.meta.toId : undefined;
  const command = ductCommand(api.activeLevelId, api.draft?.points ?? [], useHvacUi.getState(), { fromId, toId });
  if (command) api.dispatch(command);
  api.setDraft(null);
}

export const hvacTools: EditorTool[] = [
  {
    id: "select",
    label: "Select",
    shortcut: "V",
    icon: BoxSelect,
    cursor: "default",
  },
  {
    id: "equipment",
    label: "Equipment",
    shortcut: "E",
    icon: Fan,
    cursor: "cell",
    onPointerDown: (event, api) => {
      api.dispatch(equipmentCommand(api.model, api.activeLevelId, useHvacUi.getState(), { world: event.world, snapped: event.snapped }));
    },
  },
  {
    id: "register",
    label: "Register",
    shortcut: "G",
    icon: AirVent,
    cursor: "cell",
    onPointerDown: (event, api) => {
      api.dispatch(registerCommand(api.activeLevelId, useHvacUi.getState(), event.snapped));
    },
  },
  {
    id: "duct",
    label: "Duct",
    shortcut: "U",
    icon: PenLine,
    cursor: "crosshair",
    onPointerDown: (event, api) => {
      const snap = snapToHvacDevice(api.model, api.activeLevelId, event.world);
      const p = snap ? snap.point : event.snapped;
      const pts = api.draft?.toolId === "duct" ? api.draft.points : [];
      const last = pts[pts.length - 1];
      const next = event.shiftKey && last ? orthoFrom(last, p) : p;
      if (pts.length > 0 && last && distance(next, last) < 40) return;
      const fromId =
        pts.length === 0 && snap
          ? snap.id
          : typeof api.draft?.meta?.fromId === "string"
            ? api.draft.meta.fromId
            : undefined;
      const toId = snap && pts.length > 0 ? snap.id : undefined;
      api.setDraft({
        toolId: "duct",
        points: [...pts, next],
        meta: { fromId, toId },
      });
    },
    onPointerMove: (event, api) => {
      if (!api.draft || api.draft.toolId !== "duct") return;
      const last = api.draft.points[api.draft.points.length - 1];
      if (!last) return;
      const snap = snapToHvacDevice(api.model, api.activeLevelId, event.world);
      const raw = snap ? snap.point : event.snapped;
      const hover = event.shiftKey ? orthoFrom(last, raw) : raw;
      api.setDraft({
        ...api.draft,
        meta: { ...api.draft.meta, hoverX: hover.x, hoverY: hover.y, hoverId: snap?.id },
      });
    },
    onKeyDown: (event, api) => {
      if (event.key === "Escape") api.setDraft(null);
      if (event.key === "Enter") finishDuct(api);
      if (event.key === "Backspace" && api.draft?.toolId === "duct") {
        const pts = api.draft.points.slice(0, -1);
        if (pts.length === 0) api.setDraft(null);
        else api.setDraft({ ...api.draft, points: pts });
      }
    },
  },
  {
    id: "thermostat",
    label: "Thermostat",
    shortcut: "T",
    icon: Thermometer,
    cursor: "cell",
    onPointerDown: (event, api) => {
      api.dispatch(thermostatCommand(api.model, api.activeLevelId, event.world, event.snapped));
    },
  },
];
