"use client";

import { BoxSelect, Cable, CircuitBoard, Plug, SquareStack } from "lucide-react";
import type { Command } from "@/core/commands/types";
import { distance, type Point2 } from "@/core/geometry/points";
import type { HouseModel } from "@/core/model/types";
import type { ElectricalDeviceType } from "@/systems/electrical/elements";
import { pointAlongSegment } from "@/core/geometry/segments";
import { isWall } from "@/core/model/guards";
import type { EditorApi, EditorTool } from "@/systems/contract";
import {
  CEILING_TYPES,
  CENTROID_SNAP_MM,
  DEVICE_SNAP_MM,
  DEVICE_SPECS,
  WALL_HOSTED_TYPES,
  WALL_SNAP_MM,
  cableFor,
  gaugeForAmps,
} from "@/systems/electrical/catalog";
import { isElectricalCircuit, isElectricalDevice } from "@/systems/electrical/elements";
import { closestWall, deviceWorldPosition, nearestDevice, snapToRoomCentroid } from "@/systems/electrical/geometry";
import { electricalUi } from "./ui-state";

/**
 * What each electrical tool commits, as the command it dispatches: one place for the tool and for the plan's preview of it (the device standing where the click would put it, the cable being
 * drawn), so what is shown is what the click does.
 */
export function wireCommand(levelId: string, pts: readonly Point2[], meta: Record<string, unknown> = {}): Command | null {
  if (pts.length < 2) return null;
  const circuitId = typeof meta.circuitId === "string" ? meta.circuitId : undefined;
  const fromId = typeof meta.fromId === "string" ? meta.fromId : undefined;
  const toId = typeof meta.toId === "string" ? meta.toId : undefined;
  const amps = typeof meta.breakerAmps === "number" ? meta.breakerAmps : 15;
  const poles = meta.poles === 2 ? 2 : 1;
  const gauge = gaugeForAmps(amps);
  return { type: "electrical.addWireRun", payload: { levelId, points: [...pts], circuitId, gauge, cableType: cableFor(gauge, poles), fromId, toId } } as Command;
}

/** The device a click at this pointer would place: ceiling things at the centre of the room, wall things on the nearest wall, the rest where the pointer is. */
export function deviceCommand(model: HouseModel, levelId: string, type: ElectricalDeviceType, at: { world: Point2; snapped: Point2; altKey: boolean }): { command: Command; position: Point2 } {
  const spec = DEVICE_SPECS[type];
  let position = at.snapped;
  let wallId: string | undefined;
  let offsetMm: number | undefined;
  if (CEILING_TYPES.has(type)) {
    position = snapToRoomCentroid(model, levelId, at.altKey ? at.world : at.snapped, at.altKey, CENTROID_SNAP_MM);
  } else if (WALL_HOSTED_TYPES.has(type) || spec.wallHosted) {
    const wall = closestWall(model, levelId, at.world, WALL_SNAP_MM);
    if (wall) {
      wallId = wall.wallId;
      offsetMm = wall.offsetMm;
      const host = model.elements[wall.wallId];
      if (host && isWall(host)) position = pointAlongSegment(host.a, host.b, wall.offsetMm);
    }
  }
  return { command: { type: "electrical.addDevice", payload: { levelId, deviceType: type, position, wallId, offsetMm } } as Command, position };
}

function finishWire(api: EditorApi) {
  const draft = api.draft;
  if (!draft || draft.toolId !== "electrical.wire") return;
  const command = wireCommand(api.activeLevelId, draft.points, draft.meta ?? {});
  if (!command) {
    api.setDraft(null);
    return;
  }
  api.dispatch(command);
  api.setDraft(null);
}

function wallPoint(api: EditorApi, wallId: string, offsetMm: number) {
  const host = api.model.elements[wallId];
  if (!host || !isWall(host)) return null;
  return pointAlongSegment(host.a, host.b, offsetMm);
}

export const electricalTools: EditorTool[] = [
  {
    id: "select",
    label: "Select",
    shortcut: "V",
    icon: BoxSelect,
    cursor: "default",
  },
  {
    id: "electrical.device",
    label: "Place device",
    shortcut: "E",
    icon: Plug,
    cursor: "cell",
    onPointerDown: (event, api) => {
      api.dispatch(deviceCommand(api.model, api.activeLevelId, electricalUi.deviceType, { world: event.world, snapped: event.snapped, altKey: event.altKey }).command);
    },
  },
  {
    id: "electrical.wire",
    label: "Draw wire run",
    shortcut: "L",
    icon: Cable,
    cursor: "crosshair",
    onPointerDown: (event, api) => {
      if (event.original.detail === 2) {
        finishWire(api);
        return;
      }
      const snappedDevice = nearestDevice(api.model, api.activeLevelId, event.world, DEVICE_SNAP_MM);
      const point = snappedDevice
        ? deviceWorldPosition(snappedDevice, api.model)
        : event.snapped;
      const pts = api.draft?.toolId === "electrical.wire" ? api.draft.points : [];
      if (pts.length > 0 && distance(point, pts[pts.length - 1]!) < 20) return;
      const prevMeta = api.draft?.toolId === "electrical.wire" ? api.draft.meta ?? {} : {};
      const meta: Record<string, unknown> = { ...prevMeta };
      if (pts.length === 0 && snappedDevice) {
        if (snappedDevice.circuitId) meta.circuitId = snappedDevice.circuitId;
        meta.fromId = snappedDevice.id;
        const circuit = snappedDevice.circuitId ? api.model.elements[snappedDevice.circuitId] : undefined;
        if (circuit && isElectricalCircuit(circuit)) {
          meta.breakerAmps = circuit.breakerAmps;
          meta.poles = circuit.poles;
        }
      }
      if (snappedDevice) meta.toId = snappedDevice.id;
      api.setDraft({ toolId: "electrical.wire", points: [...pts, point], meta });
    },
    onPointerMove: (event, api) => {
      if (!api.draft || api.draft.toolId !== "electrical.wire") return;
      const snappedDevice = nearestDevice(api.model, api.activeLevelId, event.world, DEVICE_SNAP_MM);
      const hover = snappedDevice
        ? deviceWorldPosition(snappedDevice, api.model)
        : event.snapped;
      api.setDraft({
        ...api.draft,
        meta: { ...api.draft.meta, hoverX: hover.x, hoverY: hover.y },
      });
    },
    onKeyDown: (event, api) => {
      if (event.key === "Escape") api.setDraft(null);
      if (event.key === "Enter") finishWire(api);
    },
  },
  {
    id: "electrical.panel",
    label: "Place panel",
    shortcut: "M",
    icon: SquareStack,
    cursor: "cell",
    onPointerDown: (event, api) => {
      const wall = closestWall(api.model, api.activeLevelId, event.world, WALL_SNAP_MM);
      const position = wall
        ? wallPoint(api, wall.wallId, wall.offsetMm) ?? event.snapped
        : event.snapped;
      api.dispatch({
        type: "electrical.addPanel",
        payload: {
          levelId: api.activeLevelId,
          position,
          wallId: wall?.wallId,
          offsetMm: wall?.offsetMm,
          mainAmps: 200,
          spaces: 40,
          name: "Main panel",
        },
      });
    },
  },
  {
    id: "electrical.circuit",
    label: "Circuit",
    shortcut: "C",
    icon: CircuitBoard,
    cursor: "copy",
    onPointerDown: (event, api) => {
      const device = nearestDevice(api.model, api.activeLevelId, event.world, DEVICE_SNAP_MM);
      if (!device || !isElectricalDevice(device)) return;
      const selectedCircuit = api.selection
        .map((id) => api.model.elements[id])
        .find((el) => el && isElectricalCircuit(el));
      const circuitId =
        electricalUi.circuitId ??
        (selectedCircuit && isElectricalCircuit(selectedCircuit) ? selectedCircuit.id : null);
      if (!circuitId) return;
      api.dispatch({
        type: "electrical.assignDevices",
        payload: { circuitId, deviceIds: [device.id] },
      });
    },
  },
];
