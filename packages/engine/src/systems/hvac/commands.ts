import type { Point2 } from "@/core/geometry/points";
import { reduceCore as core } from "@/core/commands/reducer";
import { addElement as add, applyCommands } from "@/systems/commands";
import type { CommandHandlerMap } from "@/core/commands/types";
import { createId } from "@/core/ids";
import { isRoom, isWall } from "@/core/model/guards";
import { pointInPolygon } from "@/core/geometry/polygons";
import { houseClimate } from "@/core/model/settings";
import {
  DEFAULT_REGISTER_SIZE,
  defaultEquipmentCapacity,
  defaultEquipmentElevationMm,
  defaultRegisterElevationMm,
} from "./catalog";
import { autoDuct, autoRegisters, autoZone, resolveRoomId } from "./auto";
import {
  isHvacDuct,
  isHvacRegister,
  isSupplyRegister,
  normalizeElevationMm,
  normalizeHvacDuctMaterial,
  normalizeHvacDuctShape,
  normalizeHvacDuctType,
  normalizeHvacEquipmentType,
  normalizeHvacRegisterType,
  type HvacDuctElement,
  type HvacDuctMaterial,
  type HvacDuctShape,
  type HvacDuctType,
  type HvacEquipmentElement,
  type HvacEquipmentType,
  type HvacRegisterElement,
  type HvacRegisterType,
  type HvacThermostatElement,
  type HvacZoneElement,
} from "./elements";
import { ceilingMm, ductElevationMm, hvacRegistersOf, wallAngleDeg, wallPoint } from "./helpers";
import {
  designCfmForRoom,
  rectangularDuctSizeMm,
  roundDuctDiameterMm,
  cfmForDiameterMm,
  equivalentDiameterMm,
  type ClimatePreset,
} from "./loads";
import { THERMOSTAT_HEIGHT_MM } from "./catalog";
import { seedHvac } from "./seed";
import { downstreamCfm } from "./flow";
import { reroutedDuctPoints } from "./reroute";

declare module "@/core/commands/types" {
  interface CommandTypeMap {
    "hvac.addEquipment": {
      id?: string;
      levelId: string;
      equipmentType: HvacEquipmentType;
      position: { x: number; y: number };
      rotation?: number;
      capacityKw?: number;
      capacityBtuh?: number;
      cfm?: number;
      wallId?: string;
      offsetMm?: number;
      elevationMm?: number;
      name?: string;
    };
    "hvac.addRegister": {
      id?: string;
      levelId: string;
      registerType: HvacRegisterType;
      position: { x: number; y: number };
      sizeMm?: [number, number];
      cfmDesign?: number;
      roomId?: string;
      elevationMm?: number;
      name?: string;
    };
    "hvac.addDuct": {
      id?: string;
      levelId: string;
      points: { x: number; y: number }[];
      ductType: HvacDuctType;
      shape?: HvacDuctShape;
      diameterMm?: number;
      sizeMm?: [number, number];
      material?: HvacDuctMaterial;
      elevationMm?: number;
      fromId?: string;
      toId?: string;
      name?: string;
    };
    "hvac.addThermostat": {
      id?: string;
      levelId: string;
      position: { x: number; y: number };
      wallId?: string;
      offsetMm?: number;
      zoneId?: string;
      mountHeightMm?: number;
      name?: string;
    };
    "hvac.addZone": {
      id?: string;
      levelId: string;
      name: string;
      roomIds: string[];
      equipmentId?: string;
    };
    "hvac.autoRegisters": { levelId: string; climate?: ClimatePreset };
    "hvac.autoDuct": { levelId: string; equipmentId: string };
    "hvac.autoZone": Record<string, never>;
    "hvac.seed": Record<string, never>;
    "hvac.balanceRegister": { id: string; climate?: ClimatePreset };
    "hvac.autoSizeDuct": { id: string };
    /** `points`: the path to lay the run on, when the caller has already worked one out (the checks offer the very path they judged to be lawful); without it the editor works one out. */
    "hvac.rerouteDuct": { id: string; points?: Point2[] };
  }
}

type CommandTypeMap = import("@/core/commands/types").CommandTypeMap;

export const hvacCommands: CommandHandlerMap = {
  "hvac.addEquipment": (model, raw) => {
    const p = raw as CommandTypeMap["hvac.addEquipment"];
    const equipmentType = normalizeHvacEquipmentType(p.equipmentType);
    const cap = defaultEquipmentCapacity(equipmentType) ?? { capacityKw: 10.5 };
    let position = p.position;
    let rotation = p.rotation ?? 0;
    if (p.wallId) {
      const wall = model.elements[p.wallId];
      if (wall && isWall(wall) && typeof p.offsetMm === "number") {
        position = wallPoint(wall, p.offsetMm);
        rotation = p.rotation ?? wallAngleDeg(wall);
      }
    }
    const element: HvacEquipmentElement = {
      id: p.id ?? createId("hvac_eq"),
      kind: "hvac.equipment",
      systemId: "hvac",
      levelId: p.levelId,
      name: p.name,
      hostId: p.wallId,
      equipmentType,
      position,
      rotation,
      capacityKw: p.capacityKw ?? cap.capacityKw,
      capacityBtuh: p.capacityBtuh,
      cfm: p.cfm ?? cap.cfm,
      wallId: p.wallId,
      offsetMm: p.offsetMm,
      elevationMm: normalizeElevationMm(
        p.elevationMm ?? defaultEquipmentElevationMm(equipmentType, ceilingMm(model, p.levelId)),
        0,
      ),
    };
    return add(model, element);
  },
  "hvac.addRegister": (model, raw) => {
    const p = raw as CommandTypeMap["hvac.addRegister"];
    const registerType = normalizeHvacRegisterType(p.registerType);
    const roomId = resolveRoomId(model, p.position, p.levelId, p.roomId);
    const element: HvacRegisterElement = {
      id: p.id ?? createId("hvac_reg"),
      kind: "hvac.register",
      systemId: "hvac",
      levelId: p.levelId,
      name: p.name,
      registerType,
      position: p.position,
      sizeMm: p.sizeMm ?? DEFAULT_REGISTER_SIZE[registerType],
      cfmDesign: p.cfmDesign ?? 100,
      roomId,
      elevationMm: normalizeElevationMm(
        p.elevationMm ?? defaultRegisterElevationMm(registerType, ceilingMm(model, p.levelId)),
        0,
      ),
    };
    return add(model, element);
  },
  "hvac.addDuct": (model, raw) => {
    const p = raw as CommandTypeMap["hvac.addDuct"];
    if (p.points.length < 2) return model;
    const ductType = normalizeHvacDuctType(p.ductType);
    const shape = normalizeHvacDuctShape(p.shape ?? "round");
    const element: HvacDuctElement = {
      id: p.id ?? createId("hvac_duct"),
      kind: "hvac.duct",
      systemId: "hvac",
      levelId: p.levelId,
      name: p.name,
      points: p.points,
      ductType,
      shape,
      diameterMm: p.diameterMm ?? (shape === "round" ? 200 : undefined),
      sizeMm: p.sizeMm ?? (shape === "rectangular" ? [300, 150] : undefined),
      material: normalizeHvacDuctMaterial(p.material ?? "sheet-metal"),
      elevationMm: normalizeElevationMm(p.elevationMm ?? ductElevationMm(model, p.levelId), 0),
      fromId: p.fromId,
      toId: p.toId,
    };
    return add(model, element);
  },
  "hvac.addThermostat": (model, raw) => {
    const p = raw as CommandTypeMap["hvac.addThermostat"];
    let position = p.position;
    if (p.wallId) {
      const wall = model.elements[p.wallId];
      if (wall && isWall(wall) && typeof p.offsetMm === "number") {
        position = wallPoint(wall, p.offsetMm);
      }
    }
    const element: HvacThermostatElement = {
      id: p.id ?? createId("hvac_stat"),
      kind: "hvac.thermostat",
      systemId: "hvac",
      levelId: p.levelId,
      name: p.name ?? "Thermostat",
      hostId: p.wallId,
      position,
      wallId: p.wallId,
      offsetMm: p.offsetMm,
      zoneId: p.zoneId,
      mountHeightMm: p.mountHeightMm ?? THERMOSTAT_HEIGHT_MM,
    };
    return add(model, element);
  },
  "hvac.addZone": (model, raw) => {
    const p = raw as CommandTypeMap["hvac.addZone"];
    const element: HvacZoneElement = {
      id: p.id ?? createId("hvac_zone"),
      kind: "hvac.zone",
      systemId: "hvac",
      levelId: p.levelId,
      name: p.name,
      roomIds: p.roomIds,
      equipmentId: p.equipmentId,
    };
    return add(model, element);
  },
  "hvac.autoRegisters": (model, raw) => {
    const p = raw as CommandTypeMap["hvac.autoRegisters"];
    return applyCommands(model, autoRegisters(model, p.levelId, p.climate ?? houseClimate(model.settings)));
  },
  "hvac.autoDuct": (model, raw) => {
    const p = raw as CommandTypeMap["hvac.autoDuct"];
    return applyCommands(model, autoDuct(model, p.levelId, p.equipmentId));
  },
  "hvac.autoZone": (model) => applyCommands(model, autoZone(model)),
  "hvac.seed": (model) => applyCommands(model, seedHvac(model)),
  "hvac.balanceRegister": (model, raw) => {
    const p = raw as CommandTypeMap["hvac.balanceRegister"];
    const el = model.elements[p.id];
    if (!el || !isHvacRegister(el) || !isSupplyRegister(el)) return model;
    const room = el.roomId ? model.elements[el.roomId] : undefined;
    const roomId = el.roomId && room && isRoom(room) ? el.roomId : undefined;
    const climate = p.climate ?? houseClimate(model.settings);
    const siblings = hvacRegistersOf(model).filter((r) => {
      if (!isSupplyRegister(r)) return false;
      if (roomId && (r.roomId === roomId || (r.levelId === el.levelId && room && isRoom(room) && pointInPolygon(r.position, room.polygon)))) {
        return true;
      }
      return r.id === el.id;
    });
    const design = roomId ? designCfmForRoom(model, roomId, climate) : el.cfmDesign;
    const n = Math.max(1, siblings.length);
    const each = Math.max(1, Math.ceil(design / n));
    return core(model, {
      type: "elements.batch",
      payload: { update: siblings.map((r) => ({ id: r.id, patch: { cfmDesign: each } })) },
    });
  },
  "hvac.autoSizeDuct": (model, raw) => {
    const p = raw as CommandTypeMap["hvac.autoSizeDuct"];
    const el = model.elements[p.id];
    if (!el || !isHvacDuct(el)) return model;
    const need = downstreamCfm(model, el.id);
    if (need <= 0) return model;
    const duct = el;
    if (duct.shape === "rectangular") {
      let target = need;
      let size = rectangularDuctSizeMm(target);
      let guard = 0;
      while (cfmForDiameterMm(equivalentDiameterMm(size[0], size[1])) < need * 0.95 && guard < 16) {
        target *= 1.15;
        size = rectangularDuctSizeMm(target);
        guard += 1;
      }
      return core(model, {
        type: "element.update",
        payload: { id: duct.id, patch: { sizeMm: size, diameterMm: roundDuctDiameterMm(target) } },
      });
    }
    let diameter = roundDuctDiameterMm(need);
    let guard = 0;
    while (cfmForDiameterMm(diameter) < need * 0.95 && diameter < 400 && guard < 16) {
      diameter = Math.min(400, diameter + 25);
      guard += 1;
    }
    return core(model, { type: "element.update", payload: { id: duct.id, patch: { diameterMm: diameter } } });
  },
  "hvac.rerouteDuct": (model, raw) => {
    const p = raw as CommandTypeMap["hvac.rerouteDuct"];
    const points = p.points ?? reroutedDuctPoints(model, p.id);
    if (!points) return model;
    return core(model, { type: "element.update", payload: { id: p.id, patch: { points } } });
  },
};
