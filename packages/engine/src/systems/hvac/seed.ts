import { solidWallSpot } from "@/systems/placement-surfaces";
import { reduceCore as core } from "@/core/commands/reducer";
import type { Command } from "@/core/commands/types";
import { polygonCentroid } from "@/core/geometry/polygons";
import { createId } from "@/core/ids";
import { isRoom, isWall } from "@/core/model/guards";
import type { HouseElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import { planDucts, planRegisters, planZones } from "./auto";
import {
  defaultEquipmentCapacity,
  defaultEquipmentElevationMm,
} from "./catalog";
import {
  isHvacRegister,
  isSupplyRegister,
  type HvacEquipmentElement,
  type HvacThermostatElement,
} from "./elements";
import {
  ceilingMm,
  findUtilityRoom,
  roomsOf,
  wallPoint,
} from "./helpers";
import {
  houseLoad,
  type ClimatePreset,
} from "./loads";
import { houseClimate } from "@/core/model/settings";
import { THERMOSTAT_HEIGHT_MM, THERMOSTAT_SUPPLY_CLEAR_MM } from "./catalog";

/**
 * An interior wall spot for a room's thermostat, nearest the middle of the
 * room but clear of every supply register on the floor (a stat in a supply
 * draught reads the duct, not the room). Falls back to the nearest spot.
 */
function interiorWallForRoom(model: HouseModel, roomId: string) {
  const room = model.elements[roomId];
  if (!room || !isRoom(room)) return null;
  const supplies = Object.values(model.elements)
    .filter(isHvacRegister)
    .filter((reg) => reg.levelId === room.levelId && isSupplyRegister(reg));
  const clear = (p: { x: number; y: number }) =>
    supplies.every((reg) => Math.hypot(p.x - reg.position.x, p.y - reg.position.y) >= THERMOSTAT_SUPPLY_CLEAR_MM);
  const centre = polygonCentroid(room.polygon);
  const targets = [
    centre,
    ...room.polygon.map((p, i) => {
      const q = room.polygon[(i + 1) % room.polygon.length]!;
      return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    }),
    ...room.polygon,
  ];
  let first: ReturnType<typeof solidWallSpot> = null;
  for (const target of targets) {
    const spot = solidWallSpot(model, room, THERMOSTAT_HEIGHT_MM, 95, 90, true, target);
    if (!spot?.wallId) continue;
    first ??= spot;
    if (clear(spot.position)) {
      first = spot;
      break;
    }
  }
  if (!first?.wallId) return null;
  const wall = model.elements[first.wallId];
  return wall && isWall(wall) ? { wall, offsetMm: first.offsetMm!, position: first.position } : null;
}

/**
 * Overlay a complete forced-air system: air handler in utility/garage,
 * outdoor unit, registers, ducts, zones, thermostats, bath fans, range hood.
 */
export function seedHvac(model: HouseModel): Command[] {
  let staged = model;
  const added: HouseElement[] = [];
  const capture = (next: HouseModel) => {
    for (const el of Object.values(next.elements)) {
      if (!model.elements[el.id] && !added.some((a) => a.id === el.id)) added.push(el);
    }
    staged = next;
  };

  const utility = findUtilityRoom(model);
  const levelId = utility?.levelId ?? model.levels[0]?.id;
  if (!levelId) return [];

  const climate: ClimatePreset = houseClimate(model.settings);
  const load = houseLoad(model, climate);
  const plantKw = Math.max(
    defaultEquipmentCapacity("heat-pump-outdoor").capacityKw ?? 10.5,
    Math.ceil(load.suggestedKw * 10) / 10,
  );
  const plantCfm = Math.max(defaultEquipmentCapacity("air-handler").cfm ?? 1600, Math.round(load.cfm * 1.05));

  const ahId = createId("hvac_eq");
  const ahPos = utility ? polygonCentroid(utility.polygon) : { x: 1000, y: 1000 };
  const ah: HvacEquipmentElement = {
    id: ahId,
    kind: "hvac.equipment",
    systemId: "hvac",
    levelId,
    name: "Air handler",
    equipmentType: "air-handler",
    position: { x: ahPos.x + 400, y: ahPos.y + 200 },
    rotation: 0,
    capacityKw: plantKw,
    cfm: plantCfm,
    elevationMm: defaultEquipmentElevationMm("air-handler", ceilingMm(model, levelId)),
    tags: ["seed"],
  };
  capture(core(staged, { type: "element.add", payload: { element: ah } }));

  const hpId = createId("hvac_eq");
  const hp: HvacEquipmentElement = {
    id: hpId,
    kind: "hvac.equipment",
    systemId: "hvac",
    levelId,
    name: "Heat pump outdoor",
    equipmentType: "heat-pump-outdoor",
    position: { x: ah.position.x + 800, y: (utility ? Math.max(...utility.polygon.map((p) => p.y)) : ah.position.y) + 900 },
    rotation: 0,
    capacityKw: plantKw,
    elevationMm: defaultEquipmentElevationMm("heat-pump-outdoor", ceilingMm(model, levelId)),
    tags: ["seed"],
  };
  capture(core(staged, { type: "element.add", payload: { element: hp } }));

  for (const room of roomsOf(model)) {
    if (room.roomType !== "bathroom" && room.roomType !== "powder") continue;
    const c = polygonCentroid(room.polygon);
    const fan: HvacEquipmentElement = {
      id: createId("hvac_eq"),
      kind: "hvac.equipment",
      systemId: "hvac",
      levelId: room.levelId,
      name: `${room.name ?? "Bath"} exhaust`,
      equipmentType: "exhaust-fan",
      position: c,
      rotation: 0,
      cfm: 80,
      elevationMm: defaultEquipmentElevationMm("exhaust-fan", ceilingMm(model, room.levelId)),
      tags: ["seed"],
    };
    capture(core(staged, { type: "element.add", payload: { element: fan } }));
  }

  const kitchen = roomsOf(model).find((r) => r.roomType === "kitchen");
  if (kitchen) {
    const c = polygonCentroid(kitchen.polygon);
    const north = kitchen.polygon.reduce((m, p) => (p.y < m.y ? p : m), kitchen.polygon[0]!);
    const hood: HvacEquipmentElement = {
      id: createId("hvac_eq"),
      kind: "hvac.equipment",
      systemId: "hvac",
      levelId: kitchen.levelId,
      name: "Range hood",
      equipmentType: "range-hood",
      position: { x: c.x, y: north.y + 350 },
      rotation: 0,
      cfm: 250,
      elevationMm: 1600,
      tags: ["seed"],
    };
    capture(core(staged, { type: "element.add", payload: { element: hood } }));
  }

  for (const level of model.levels) {
    const regs = planRegisters(staged, level.id, climate);
    if (regs.length) capture(core(staged, { type: "elements.batch", payload: { add: regs } }));
  }
  for (const level of model.levels) {
    const ducts = planDucts(staged, level.id, ahId);
    if (ducts.length) capture(core(staged, { type: "elements.batch", payload: { add: ducts } }));
  }
  const zones = planZones(staged);
  if (zones.length) capture(core(staged, { type: "elements.batch", payload: { add: zones } }));

  for (const zone of zones) {
    const roomId = zone.roomIds[0];
    const host = roomId ? interiorWallForRoom(staged, roomId) : null;
    const room = roomId ? staged.elements[roomId] : undefined;
    const fallback = room && isRoom(room) ? polygonCentroid(room.polygon) : { x: 400, y: 400 };
    const position = host ? wallPoint(host.wall, host.offsetMm) : fallback;
    const stat: HvacThermostatElement = {
      id: createId("hvac_stat"),
      kind: "hvac.thermostat",
      systemId: "hvac",
      levelId: zone.levelId,
      name: `${zone.name} thermostat`,
      hostId: host?.wall.id,
      position,
      wallId: host?.wall.id,
      offsetMm: host?.offsetMm,
      zoneId: zone.id,
      mountHeightMm: THERMOSTAT_HEIGHT_MM,
      tags: ["seed"],
    };
    capture(core(staged, { type: "element.add", payload: { element: stat } }));
  }

  if (added.length === 0) return [];
  return [{ type: "elements.batch", payload: { add: added } }];
}

/**
 * Heating and cooling for "Not a Square": one air handler per floor, the
 * upstairs one in a closet stacked over the downstairs one, sharing a heat
 * pump in the west side yard; bath fans and the kitchen hood where the
 * fixtures and range are; registers, ducts and thermostats planned per floor.
 */
export function seedNotASquareHvac(model: HouseModel): Command[] {
  const levels = [...model.levels].sort((a, b) => a.order - b.order);
  const gf = levels[0]?.id;
  const up = levels[1]?.id;
  if (!gf || !up) return [];
  let staged = model;
  const added: HouseElement[] = [];
  const addAll = (elements: HouseElement[]) => {
    if (!elements.length) return;
    staged = core(staged, { type: "elements.batch", payload: { add: elements } });
    added.push(...elements);
  };
  const climate: ClimatePreset = houseClimate(model.settings);
  const load = houseLoad(model, climate);
  const equipment = (
    id: string,
    levelId: string,
    equipmentType: HvacEquipmentElement["equipmentType"],
    x: number,
    y: number,
    name: string,
    extra: Partial<HvacEquipmentElement> = {},
  ): HvacEquipmentElement => ({
    id,
    kind: "hvac.equipment",
    systemId: "hvac",
    levelId,
    name,
    equipmentType,
    position: { x, y },
    rotation: 0,
    elevationMm: defaultEquipmentElevationMm(equipmentType, ceilingMm(model, levelId)),
    ...extra,
  });
  const kw = Math.max(defaultEquipmentCapacity("heat-pump-outdoor").capacityKw ?? 10.5, Math.ceil(load.suggestedKw * 10) / 10);
  const cfm = Math.max(800, Math.round((load.cfm * 1.05) / 2));
  const units = [
    equipment("nas_ah_ground", gf, "air-handler", 1000, 6150, "Air handler, ground floor", { capacityKw: kw / 2, cfm }),
    equipment("nas_ah_upper", up, "air-handler", 680, 5800, "Air handler, upper floor", { capacityKw: kw / 2, cfm }),
    equipment("nas_hp", gf, "heat-pump-outdoor", -600, 5800, "Heat pump outdoor unit", { capacityKw: kw, rotation: 90 }),
    equipment("nas_ef_shower", gf, "exhaust-fan", 5700, 1300, "Shower room exhaust", { cfm: 80 }),
    equipment("nas_ef_bath", up, "exhaust-fan", 5700, 1900, "Family bathroom exhaust", { cfm: 80 }),
    equipment("nas_ef_ensuite", up, "exhaust-fan", 7600, 1300, "Ensuite exhaust", { cfm: 80 }),
    equipment("nas_ef_laundry", up, "exhaust-fan", 5500, 4500, "Laundry exhaust", { cfm: 80 }),
    equipment("nas_hood", gf, "range-hood", 3855, 8300, "Range hood", { cfm: 250, elevationMm: 1600, rotation: -90 }),
  ];
  addAll(units);
  const handler: Record<string, string> = { [gf]: "nas_ah_ground", [up]: "nas_ah_upper" };
  for (const levelId of [gf, up]) addAll(planRegisters(staged, levelId, climate));
  for (const levelId of [gf, up]) addAll(planDucts(staged, levelId, handler[levelId]!));
  const zones = planZones(staged);
  addAll(zones);
  for (const zone of zones) {
    const roomId = zone.roomIds[0];
    const host = roomId ? interiorWallForRoom(staged, roomId) : null;
    const room = roomId ? staged.elements[roomId] : undefined;
    const fallback = room && isRoom(room) ? polygonCentroid(room.polygon) : { x: 400, y: 400 };
    addAll([
      {
        id: createId("hvac_stat"),
        kind: "hvac.thermostat",
        systemId: "hvac",
        levelId: zone.levelId,
        name: `${zone.name} thermostat`,
        hostId: host?.wall.id,
        position: host ? host.position : fallback,
        wallId: host?.wall.id,
        offsetMm: host?.offsetMm,
        zoneId: zone.id,
        mountHeightMm: THERMOSTAT_HEIGHT_MM,
      } satisfies HvacThermostatElement,
    ]);
  }
  return added.length ? [{ type: "elements.batch", payload: { add: added } }] : [];
}
