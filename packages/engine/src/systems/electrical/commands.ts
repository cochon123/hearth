import type { CommandHandlerMap } from "@/core/commands/types";
import type { Point2 } from "@/core/geometry/points";
import { reduceCore as core } from "@/core/commands/reducer";
import { applyCommands } from "@/systems/commands";
import { createId } from "@/core/ids";
import { getLevel } from "@/core/model/types";
import {
  DEVICE_SPECS,
  cableFor,
  gaugeForAmps,
  resolveMountHeight,
} from "./catalog";
import type {
  BreakerAmps,
  CableType,
  CircuitProtection,
  ElectricalCircuitElement,
  ElectricalDeviceElement,
  ElectricalDeviceType,
  ElectricalPanelElement,
  ElectricalWireRunElement,
  MainAmps,
  WireGauge,
} from "./elements";
import { isElectricalPanel, normalizeBreakerAmps, normalizeMainAmps, normalizePanelSpaces, normalizePoles, normalizeWireGauge } from "./elements";
import {
  autoCircuit,
  autoPlaceReceptacles,
  autoWire,
  autoWireAll,
} from "./auto";
import { panelsIn } from "./geometry";
import { reroutedWirePoints } from "./reroute";
import { seedElectricalOn } from "./seed";

declare module "@/core/commands/types" {
  interface CommandTypeMap {
    "electrical.addPanel": {
      id?: string;
      levelId: string;
      position: Point2;
      wallId?: string;
      offsetMm?: number;
      mainAmps?: MainAmps;
      spaces?: number;
      name?: string;
    };
    "electrical.addDevice": {
      id?: string;
      levelId: string;
      deviceType: ElectricalDeviceType;
      position: Point2;
      wallId?: string;
      offsetMm?: number;
      mountHeightMm?: number;
      circuitId?: string;
      wattsOrVa?: number;
      roomId?: string;
      wallSide?: -1 | 1;
      controlledByIds?: string[];
      label?: string;
    };
    "electrical.addCircuit": {
      id?: string;
      panelId: string;
      breakerAmps?: BreakerAmps;
      poles?: 1 | 2;
      wireGauge?: WireGauge;
      protection?: CircuitProtection;
      label?: string;
      slot?: number;
    };
    "electrical.addWireRun": {
      id?: string;
      levelId: string;
      points: Point2[];
      circuitId?: string;
      gauge?: WireGauge;
      cableType?: CableType;
      fromId?: string;
      toId?: string;
    };
    "electrical.assignDevices": { circuitId: string; deviceIds: string[] };
    "electrical.autoPlace": { levelId: string; roomId?: string };
    "electrical.autoCircuit": { panelId: string; levelId?: string };
    "electrical.autoWire": { circuitId: string };
    "electrical.autoWireAll": { panelId?: string };
    /** `points`: the path to lay the run on, when the caller has already worked one out (the checks offer the very path they judged to be lawful); without it the editor works one out. */
    "electrical.rerouteWire": { id: string; points?: Point2[] };
    "electrical.seed": { readonly _?: never };
  }
}

type CommandTypeMap = import("@/core/commands/types").CommandTypeMap;

export const electricalCommands: CommandHandlerMap = {
  "electrical.addPanel": (model, raw) => {
    const p = raw as CommandTypeMap["electrical.addPanel"];
    const element: ElectricalPanelElement = {
      id: p.id ?? createId("elpanel"),
      kind: "electrical.panel",
      systemId: "electrical",
      levelId: p.levelId,
      name: p.name ?? "Main panel",
      hostId: p.wallId,
      position: p.position,
      wallId: p.wallId,
      offsetMm: p.offsetMm,
      mainAmps: normalizeMainAmps(p.mainAmps),
      spaces: normalizePanelSpaces(p.spaces),
    };
    return core(model, { type: "element.add", payload: { element } });
  },
  "electrical.addDevice": (model, raw) => {
    const p = raw as CommandTypeMap["electrical.addDevice"];
    const spec = DEVICE_SPECS[p.deviceType];
    const height =
      p.mountHeightMm ??
      resolveMountHeight(spec, getLevel(model, p.levelId)?.heightMm ?? 2700);
    const element: ElectricalDeviceElement = {
      id: p.id ?? createId("eldev"),
      kind: "electrical.device",
      systemId: "electrical",
      levelId: p.levelId,
      name: p.label ?? spec.label,
      hostId: p.wallId,
      deviceType: p.deviceType,
      position: p.position,
      wallId: p.wallId,
      offsetMm: p.offsetMm,
      mountHeightMm: height,
      circuitId: p.circuitId,
      wattsOrVa: p.wattsOrVa ?? spec.wattsOrVa,
      roomId: p.roomId,
      wallSide: p.wallSide,
      controlledByIds: p.controlledByIds,
      label: p.label,
    };
    return core(model, { type: "element.add", payload: { element } });
  },
  "electrical.addCircuit": (model, raw) => {
    const p = raw as CommandTypeMap["electrical.addCircuit"];
    const panel = model.elements[p.panelId];
    if (!panel || !isElectricalPanel(panel)) return model;
    const amps = normalizeBreakerAmps(p.breakerAmps ?? 20);
    const poles = normalizePoles(p.poles ?? 1);
    const used = Object.values(model.elements)
      .filter((el) => el.kind === "electrical.circuit" && "panelId" in el && el.panelId === p.panelId)
      .reduce((s, el) => s + (("poles" in el ? (el.poles as number) : 1)), 0);
    const element: ElectricalCircuitElement = {
      id: p.id ?? createId("elcirc"),
      kind: "electrical.circuit",
      systemId: "electrical",
      levelId: panel.levelId,
      name: p.label ?? "Circuit",
      hostId: panel.id,
      panelId: panel.id,
      breakerAmps: amps,
      poles,
      wireGauge: p.wireGauge !== undefined ? normalizeWireGauge(p.wireGauge) : gaugeForAmps(amps),
      protection: p.protection ?? "none",
      label: p.label ?? `Circuit ${used + 1}`,
      slot: p.slot ?? used + 1,
    };
    return core(model, { type: "element.add", payload: { element } });
  },
  "electrical.addWireRun": (model, raw) => {
    const p = raw as CommandTypeMap["electrical.addWireRun"];
    const gauge = p.gauge ?? 12;
    const element: ElectricalWireRunElement = {
      id: p.id ?? createId("elwire"),
      kind: "electrical.wire-run",
      systemId: "electrical",
      levelId: p.levelId,
      name: "Wire run",
      hostId: p.circuitId,
      points: p.points,
      circuitId: p.circuitId,
      gauge,
      cableType: p.cableType ?? cableFor(gauge, 1),
      fromId: p.fromId,
      toId: p.toId,
    };
    return core(model, { type: "element.add", payload: { element } });
  },
  "electrical.assignDevices": (model, raw) => {
    const p = raw as CommandTypeMap["electrical.assignDevices"];
    return core(model, {
      type: "elements.batch",
      payload: {
        update: p.deviceIds.map((id) => ({ id, patch: { circuitId: p.circuitId } })),
      },
    });
  },
  "electrical.autoPlace": (model, raw) => {
    const p = raw as CommandTypeMap["electrical.autoPlace"];
    return applyCommands(model, autoPlaceReceptacles(model, p.levelId, { roomId: p.roomId }));
  },
  "electrical.autoCircuit": (model, raw) => {
    const p = raw as CommandTypeMap["electrical.autoCircuit"];
    const panelId = p.panelId || panelsIn(model)[0]?.id;
    if (!panelId) return model;
    return applyCommands(model, autoCircuit(model, panelId, { levelId: p.levelId }));
  },
  "electrical.autoWire": (model, raw) => {
    const p = raw as CommandTypeMap["electrical.autoWire"];
    return applyCommands(model, autoWire(model, p.circuitId));
  },
  "electrical.autoWireAll": (model, raw) => {
    const p = raw as CommandTypeMap["electrical.autoWireAll"];
    return applyCommands(model, autoWireAll(model, p.panelId));
  },
  "electrical.rerouteWire": (model, raw) => {
    const p = raw as CommandTypeMap["electrical.rerouteWire"];
    const points = p.points ?? reroutedWirePoints(model, p.id);
    if (!points) return model;
    return core(model, { type: "element.update", payload: { id: p.id, patch: { points } } });
  },
  "electrical.seed": (model) => seedElectricalOn(model),
};
