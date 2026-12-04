/**
 * What is wrong with the heating and cooling of a resolved building. What each room loses and gains, how much air each duct carries and can, and which thermostats serve each zone are the compiler's
 * product (`building.hvac`); where each register, thermostat and fan hangs is the shared placement product; this reads those and the building's rooms. Ids are the building's; the editor maps them
 * back to the shape's.
 *
 * Not here: a register's label of the room it serves. The building has none (a register serves the room it is drawn in), so the old findings that a label and the drawing disagree cannot arise.
 * The walk of each duct through walls, floors and ceilings is the routes product (`routeIssues`).
 */
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { distance, type Point2 } from "@hearth/engine/src/core/geometry/points";
import { pointInPolygon } from "@hearth/engine/src/core/geometry/polygons";
import { houseClimate } from "@hearth/engine/src/core/model/settings";
import {
  FLEX_BRANCH_LIMIT_MM,
  HVAC_EQUIPMENT_TYPES,
  HVAC_REGISTER_TYPES,
  LONG_RUN_MM,
  OVERSIZE_WARN,
  REGISTER_CFM_RATIO_INFO,
  THERMOSTAT_SUPPLY_CLEAR_MM,
  WATTS_PER_CFM,
  isConditionedFact,
  plantCoolingIn,
} from "@hearth/engine/hvac";
import { formatModelLength, type CheckContext, type RoomFact } from "./context";
import { placementIssues, registerPlacementIssues } from "./placement";

const SYS = "hvac";
const pt = (p: { x: number; y: number }): Point2 => ({ x: p.x / 10, y: p.y / 10 });
const PLANT_KINDS = new Set(["air-handler", "heat-pump-outdoor", "mini-split-outdoor", "furnace"]);

/** True when a point is inside the room or within 500 mm of a corner of it: gear on the room's perimeter counts as in it. */
function inOrNear(room: RoomFact, position: Point2): boolean {
  return pointInPolygon(position, room.polygon) || room.polygon.some((p) => distance(p, position) < 500);
}

export function validateHvac(c: CheckContext): Issue[] {
  const issues: Issue[] = [...placementIssues(c, SYS), ...registerPlacementIssues(c)];
  const product = c.building.hvac;
  const placement = new Map(c.building.placement.placements.map((p) => [p.fitting, p]));
  const hvac = c.building.fittings.filter((f) => f.system === SYS);
  const registerKinds = new Set<string>(HVAC_REGISTER_TYPES);
  const equipmentKinds = new Set<string>(HVAC_EQUIPMENT_TYPES);
  const registers = hvac.filter((f) => registerKinds.has(f.kind)).map((f) => ({ id: f.fitting, levelId: f.storey, supply: f.kind.startsWith("supply"), cfm: f.numbers["cfm"] ?? 100, room: placement.get(f.fitting)?.room ?? null, at: pt(f.at) }));
  const equipment = hvac.filter((f) => equipmentKinds.has(f.kind)).map((f) => ({ id: f.fitting, levelId: f.storey, kind: f.kind, room: placement.get(f.fitting)?.room ?? null, name: c.name("fittings", f.fitting) ?? f.label ?? undefined, at: pt(placement.get(f.fitting)?.at ?? f.at), capacityW: f.numbers["capacity-w"], capacityBtuh: f.numbers["capacity-btuh"], cfm: f.numbers["cfm"] }));
  const thermostats = hvac.filter((f) => f.kind === "thermostat").map((f) => ({ id: f.fitting, levelId: f.storey, name: c.name("fittings", f.fitting) ?? f.label ?? undefined, at: pt(placement.get(f.fitting)?.at ?? f.at), wall: placement.get(f.fitting)?.wall ?? null }));
  const loadOf = new Map(product.rooms.map((r) => [r.room, r]));
  const cfmOf = (room: string): number | undefined => {
    const l = loadOf.get(room);
    return l ? l.cooling / 1000 / WATTS_PER_CFM : undefined;
  };
  const climate = houseClimate({ climate: c.building.house?.climate } as Parameters<typeof houseClimate>[0]);
  const hasMiniSplitHead = (room: RoomFact) => equipment.some((e) => e.kind === "mini-split-indoor" && e.levelId === room.levelId && e.room === room.id);
  // what a room is for and whether it is open to the sky are the building's (its use and its intent); a name decides nothing
  const conditioned = (room: RoomFact) => isConditionedFact({ roomType: room.roomType, tags: room.intent === "open-to-sky" ? ["envelope:open-to-sky"] : [] });

  for (const room of c.rooms) {
    if (!conditioned(room)) continue;
    const supplies = registers.filter((r) => r.levelId === room.levelId && r.supply && r.room === room.id);
    const roomName = room.name ?? "Room";
    if (supplies.length === 0 && !hasMiniSplitHead(room)) {
      issues.push({
        id: `hvac.room.no-supply.${room.id}`,
        systemId: SYS,
        severity: "error",
        message: `Conditioned room “${roomName}” has no supply register.`,
        elementIds: [room.id],
        levelId: room.levelId,
        fix: { type: "hvac.addRegister", payload: { levelId: room.levelId, registerType: "supply-floor", position: room.polygon[0] ?? { x: 0, y: 0 }, roomId: room.id, cfmDesign: Math.round(cfmOf(room.id) ?? 100), name: `${roomName} supply` } },
      });
    } else if (supplies.length > 0) {
      const design = cfmOf(room.id);
      if (design !== undefined && design > 0) {
        const total = supplies.reduce((s, r) => s + r.cfm, 0);
        if (total < design * REGISTER_CFM_RATIO_INFO) {
          issues.push({
            id: `hvac.room.low-cfm.${room.id}`,
            systemId: SYS,
            severity: "info",
            message: `Supply CFM in “${roomName}” is ${Math.round(total)} (${Math.round((total / design) * 100)}% of the ${Math.round(design)} CFM design).`,
            elementIds: [room.id, ...supplies.map((s) => s.id)],
            levelId: room.levelId,
            fix: { type: "hvac.balanceRegister", payload: { id: supplies[0]!.id, climate } },
          });
        }
      }
    }
  }

  for (const level of c.levels) {
    const returns = registers.filter((r) => r.levelId === level.id && !r.supply);
    const levelRooms = c.rooms.filter((r) => r.levelId === level.id);
    const conditionedRooms = levelRooms.filter(conditioned);
    const fullyDuctless = conditionedRooms.length > 0 && conditionedRooms.every(hasMiniSplitHead) && !equipment.some((e) => e.levelId === level.id && (e.kind === "air-handler" || e.kind === "furnace"));
    if (conditionedRooms.length > 0 && returns.length === 0 && !fullyDuctless) {
      const hall = levelRooms.find((r) => r.roomType === "hall") ?? levelRooms.find(conditioned);
      issues.push({
        id: `hvac.level.no-return.${level.id}`,
        systemId: SYS,
        severity: "error",
        message: `${level.name} has no return register.`,
        elementIds: hall ? [hall.id] : [],
        levelId: level.id,
        fix: hall ? { type: "hvac.addRegister", payload: { levelId: level.id, registerType: "return-wall", position: hall.polygon[0] ?? { x: 0, y: 0 }, roomId: hall.id, cfmDesign: 200, name: `${hall.name ?? "Hall"} return` } } : undefined,
      });
    }
  }

  const lineOf = new Map(c.building.lines.map((l) => [l.line, l]));
  const equipmentOf = new Map(equipment.map((e) => [e.id, e]));
  for (const duct of product.ducts) {
    const line = lineOf.get(duct.line)!;
    const name = c.name("lines", duct.line) ?? "Duct";
    const base = { systemId: SYS, elementIds: [duct.line], levelId: duct.storey };
    const lengthMm = duct.length / 10;
    if (duct.demand > 0 && duct.capacity > 0 && duct.capacity < duct.demand * 0.95) {
      issues.push({ id: `hvac.duct.undersized.${duct.line}`, ...base, severity: "warning", message: `Duct “${name}” carries ${Math.round(duct.demand)} CFM but is sized for about ${Math.round(duct.capacity)} CFM.`, fix: { type: "hvac.autoSizeDuct", payload: { id: duct.line } } });
    }
    if (lengthMm > LONG_RUN_MM) {
      issues.push({ id: `hvac.duct.long.${duct.line}`, ...base, severity: "info", message: `Duct “${name}” runs ${formatModelLength(c, lengthMm, 1)}. Runs over ${formatModelLength(c, LONG_RUN_MM, 0)} add friction and heat gain.` });
    }
    if (line.material === "flex" && line.kind === "supply-branch" && lengthMm > FLEX_BRANCH_LIMIT_MM) {
      issues.push({
        id: `hvac.duct.flex-long.${duct.line}`,
        ...base,
        severity: "warning",
        message: `Flex branch “${name}” is ${formatModelLength(c, lengthMm, 1)}. Keep flex branches under ${formatModelLength(c, FLEX_BRANCH_LIMIT_MM, 1)}.`,
        suggestion: `Keep flex under about ${formatModelLength(c, FLEX_BRANCH_LIMIT_MM, 1)}, or switch the run to sheet metal.`,
        fix: { type: "element.update", payload: { id: duct.line, patch: { material: "sheet-metal" } } },
      });
    }
    const end = line.kind === "supply-trunk" ? line.from : line.kind === "return" ? line.to : null;
    const plant = end && "fitting" in end ? equipmentOf.get(end.fitting) : undefined;
    if (plant && plant.levelId !== duct.storey) {
      const here = c.levels.find((l) => l.id === duct.storey)?.name ?? "this floor";
      const there = c.levels.find((l) => l.id === plant.levelId)?.name ?? "another floor";
      issues.push({
        id: `hvac.duct.unfed.${duct.line}`,
        ...base,
        elementIds: [duct.line, plant.id],
        severity: "warning",
        code: "hvac.duct.unfed",
        title: "This floor's ducts have no way to the air handler",
        message: `“${name}” on ${here} is drawn as if it met “${plant.name ?? "the air handler"}” on ${there}, but no duct climbs between the floors.`,
        suggestion: "Plan a duct chase between the floors, usually a closet stacked over the unit, or give this floor its own unit.",
      });
    }
  }

  const cooling = plantCoolingIn(equipment.map((e) => ({ kind: e.kind, capacityW: e.capacityW, capacityBtuh: e.capacityBtuh, cfm: e.cfm })));
  const loadW = product.cooling / 1000;
  const plantIds = equipment.filter((e) => PLANT_KINDS.has(e.kind)).map((e) => e.id);
  if (loadW > 50 && cooling > 0 && cooling < loadW) {
    issues.push({ id: "hvac.equipment.undersized", systemId: SYS, severity: "error", message: `Plant cooling capacity (${(cooling / 1000).toFixed(1)} kW) is below the house cooling load (${(loadW / 1000).toFixed(1)} kW).`, elementIds: plantIds, levelId: c.levels[0]?.id });
  } else if (loadW > 50 && cooling > loadW * OVERSIZE_WARN) {
    issues.push({ id: "hvac.equipment.oversized", systemId: SYS, severity: "warning", message: `Plant cooling capacity (${(cooling / 1000).toFixed(1)} kW) is more than 125% of the house load (${(loadW / 1000).toFixed(1)} kW). Short-cycling risk.`, elementIds: plantIds, levelId: c.levels[0]?.id });
  }

  const roomById = new Map(c.rooms.map((r) => [r.id, r]));
  for (const zone of product.zones) {
    if (zone.thermostats.length > 0) continue;
    const room = zone.spaces[0] ? roomById.get(zone.spaces[0]) : undefined;
    issues.push({
      id: `hvac.zone.no-stat.${zone.zone}`,
      systemId: SYS,
      severity: "warning",
      message: `Zone “${zone.name}” has no thermostat.`,
      elementIds: [zone.zone],
      levelId: zone.storey ?? undefined,
      fix: zone.storey === null ? undefined : { type: "hvac.addThermostat", payload: { levelId: zone.storey, position: room ? room.polygon[0]! : { x: 400, y: 400 }, zoneId: zone.zone, name: `${zone.name} thermostat` } },
    });
  }

  for (const stat of thermostats) {
    const wall = stat.wall ? c.wallById.get(stat.wall) : undefined;
    const label = stat.name ?? "Thermostat";
    if (wall && wall.wallRole === "external") {
      issues.push({ id: `hvac.stat.exterior.${stat.id}`, systemId: SYS, severity: "info", message: `Thermostat “${label}” is on an exterior wall and will read a biased temperature.`, elementIds: [stat.id, wall.id], levelId: stat.levelId });
    }
    const near = registers.find((r) => r.levelId === stat.levelId && r.supply && distance(stat.at, r.at) < THERMOSTAT_SUPPLY_CLEAR_MM);
    if (near) {
      issues.push({ id: `hvac.stat.near-supply.${stat.id}`, systemId: SYS, severity: "info", message: `Thermostat “${label}” is within ${formatModelLength(c, THERMOSTAT_SUPPLY_CLEAR_MM, 1)} of a supply register.`, elementIds: [stat.id, near.id], levelId: stat.levelId });
    }
  }

  for (const room of c.rooms) {
    const here = (kind: string) => equipment.filter((e) => e.kind === kind && e.levelId === room.levelId && inOrNear(room, e.at));
    const roomName = room.name ?? "Room";
    if ((room.roomType === "bathroom" || room.roomType === "powder") && here("exhaust-fan").length === 0) {
      issues.push({
        id: `hvac.bath.no-fan.${room.id}`,
        systemId: SYS,
        severity: "error",
        message: `${room.roomType === "powder" ? "Powder room" : "Bathroom"} “${roomName}” has no exhaust fan.`,
        elementIds: [room.id],
        levelId: room.levelId,
        fix: { type: "hvac.addEquipment", payload: { levelId: room.levelId, equipmentType: "exhaust-fan", position: room.polygon[0] ?? { x: 0, y: 0 }, cfm: 80, name: `${room.name ?? "Bath"} exhaust` } },
      });
    }
    if (room.roomType === "kitchen" && here("range-hood").length === 0) {
      issues.push({
        id: `hvac.kitchen.no-hood.${room.id}`,
        systemId: SYS,
        severity: "info",
        message: `Kitchen “${roomName}” has no range hood.`,
        elementIds: [room.id],
        levelId: room.levelId,
        fix: { type: "hvac.addEquipment", payload: { levelId: room.levelId, equipmentType: "range-hood", position: room.polygon[0] ?? { x: 0, y: 0 }, cfm: 250, name: "Range hood" } },
      });
    }
  }

  const indoor = equipment.filter((e) => e.kind === "mini-split-indoor");
  if (indoor.length > 0 && !equipment.some((e) => e.kind === "mini-split-outdoor")) {
    const first = indoor[0]!;
    issues.push({
      id: "hvac.minisplit.no-outdoor",
      systemId: SYS,
      severity: "error",
      message: "A mini-split indoor head is placed without an outdoor unit.",
      elementIds: indoor.map((e) => e.id),
      levelId: first.levelId,
      fix: { type: "hvac.addEquipment", payload: { levelId: first.levelId, equipmentType: "mini-split-outdoor", position: { x: first.at.x + 1200, y: first.at.y + 1200 }, name: "Mini-split outdoor" } },
    });
  }
  return issues;
}
