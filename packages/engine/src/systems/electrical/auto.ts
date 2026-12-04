import { buildingRooms } from "@/core/building-rooms";
import { wallMountPose } from "@/systems/wall-mount";
import { controlledLights, deviceRoom } from "./relationships";
import { ceilingSpot, solidWallSpot, wallSurfaceFor } from "@/systems/placement-surfaces";
import { addToGroup } from "@/systems/groups";
import { levelHeightMm } from "@/systems/levels";
import type { Command } from "@/core/commands/types";
import { createId } from "@/core/ids";
import { isRoom, isWall } from "@/core/model/guards";
import { roomsOnLevel } from "@/core/model/queries";
import { getLevel } from "@/core/model/types";
import type { HouseElement, RoomElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import type { Point2 } from "@/core/geometry/points";
import { distance } from "@/core/geometry/points";
import { projectPointOnSegment } from "@/core/geometry/segments";
import { pointInPolygon } from "@/core/geometry/polygons";
import { wallRunsMinusOpenings } from "@/core/geometry/walls";
import {
  BATH_ROOM_TYPES,
  DEVICE_SPECS,
  GENERAL_CIRCUIT_MAX_DEVICES,
  GENERAL_CIRCUIT_MAX_VA,
  HABITABLE_ROOM_TYPES,
  KITCHEN_COUNTER_SPACING_MM,
  LIGHTING_TYPES,
  MIN_WALL_SPACE_MM,
  RECEPTACLE_MAX_FROM_POINT_MM,
  RECEPTACLE_TYPES,
  SWITCH_TYPES,
  cableFor,
  continuousLimitVa,
  gaugeForAmps,
  resolveMountHeight,
} from "./catalog";
import type {
  CircuitProtection,
  ElectricalCircuitElement,
  ElectricalDeviceElement,
  ElectricalDeviceType,
  ElectricalPanelElement,
  ElectricalWireRunElement,
} from "./elements";
import { isElectricalCircuit, isElectricalPanel } from "./elements";
import {
  circuitLoadVa,
  circuitsForPanel,
  deviceWorldPosition,
  devicesIn,
  devicesOnCircuit,
  devicesOnLevel,
  doorsOfRoom,
  nearestNeighbourOrder,
  panelWorldPosition,
  panelsIn,
  plumbingFixtures,
  pointOnEdge,
  roomCentroid,
  roomContaining,
  roomEdges,
  spacingOffsets,
  switchOffsetBesideDoor,
  wallOffsetForPoint,
  wireRunsIn,
} from "./geometry";
import { breakingOpeningsOnEdge, receptacleServesRoom, receptacleSpacingGapsFor } from "./spacing";
import { levelsBetween, riserPoint, routeService, routeServiceThrough } from "@/systems/services";

function batch(add: HouseElement[] = [], update: { id: string; patch: Record<string, unknown> }[] = [], remove: string[] = []): Command[] {
  if (add.length === 0 && update.length === 0 && remove.length === 0) return [];
  return [{ type: "elements.batch", payload: { add, update, remove } }];
}

function makeDevice(
  model: HouseModel,
  opts: {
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
    hostId?: string;
  },
): ElectricalDeviceElement {
  const spec = DEVICE_SPECS[opts.deviceType];
  const height = opts.mountHeightMm ?? resolveMountHeight(spec, levelHeightMm(model, opts.levelId));
  let wallSide = opts.wallSide;
  const wall = opts.wallId ? model.elements[opts.wallId] : undefined;
  if (spec.wallHosted && wallSide === undefined && wall && isWall(wall)) {
    const pose = wallMountPose(model, opts.levelId, opts, height);
    const nx = -(wall.b.y - wall.a.y), ny = wall.b.x - wall.a.x;
    wallSide = Math.sin(pose.yaw) * nx + Math.cos(pose.yaw) * ny >= 0 ? 1 : -1;
  }
  return {
    id: createId("eldev"),
    kind: "electrical.device",
    systemId: "electrical",
    levelId: opts.levelId,
    name: opts.label ?? spec.label,
    hostId: opts.hostId ?? opts.wallId,
    deviceType: opts.deviceType,
    position: opts.position,
    wallId: opts.wallId,
    offsetMm: opts.offsetMm,
    mountHeightMm: height,
    circuitId: opts.circuitId,
    wattsOrVa: opts.wattsOrVa ?? spec.wattsOrVa,
    roomId: opts.roomId,
    wallSide,
    controlledByIds: opts.controlledByIds,
    label: opts.label,
  };
}

function existingNear(
  existing: ElectricalDeviceElement[],
  model: HouseModel,
  point: Point2,
  types: Set<ElectricalDeviceType> | ElectricalDeviceType[],
  maxMm: number,
): boolean {
  const set = types instanceof Set ? types : new Set(types);
  return existing.some((d) => {
    if (!set.has(d.deviceType)) return false;
    return distance(deviceWorldPosition(d, model), point) <= maxMm;
  });
}

function coveredOnEdge(
  existing: ElectricalDeviceElement[],
  model: HouseModel,
  edge: { a: Point2; b: Point2 },
  offsetMm: number,
  coverMm: number,
): boolean {
  return existing.some((d) => {
    if (!RECEPTACLE_TYPES.has(d.deviceType)) return false;
    const pos = deviceWorldPosition(d, model);
    const proj = projectPointOnSegment(pos, edge.a, edge.b);
    if (proj.distanceMm > 450) return false;
    return Math.abs(proj.offsetMm - offsetMm) <= coverMm + 0.5;
  });
}

function placeAlongEdges(
  model: HouseModel,
  room: RoomElement,
  existing: ElectricalDeviceElement[],
  deviceType: ElectricalDeviceType,
  spacing: { maxFromEndMm: number; minLengthMm: number; cornerMm?: number },
  mountHeightMm?: number,
): ElectricalDeviceElement[] {
  const added: ElectricalDeviceElement[] = [];
  const known = existing.filter((d) => RECEPTACLE_TYPES.has(d.deviceType) && (deviceRoom(model, d)?.id === room.id || (!d.roomId && receptacleServesRoom(d, room))));
  for (const edge of roomEdges(model, room)) {
    if (!edge.wall) continue;
    const openings = breakingOpeningsOnEdge(model, edge);
    const runs = wallRunsMinusOpenings(edge.length, openings);
    for (const run of runs) {
      const runLen = run.end - run.start;
      const locals = spacingOffsets(runLen, spacing);
      for (const local of locals) {
        const offset = run.start + local;
        const position = pointOnEdge(edge, offset);
        if (coveredOnEdge(known, model, edge, offset, spacing.maxFromEndMm)) continue;
        const wall = edge.wall;
        const device = makeDevice(model, {
          levelId: room.levelId,
          deviceType,
          position,
          wallId: wall?.id,
          offsetMm: wall ? wallOffsetForPoint(wall, position) : undefined,
          mountHeightMm,
          hostId: wall?.id,
          roomId: room.id,
          label: DEVICE_SPECS[deviceType].label,
        });
        if (!wallSurfaceFor(model, room.levelId, device, device.mountHeightMm)) continue;
        added.push(device);
        known.push(device);
      }
    }
  }
  return added;
}

function placeBathroomGfci(
  model: HouseModel,
  room: RoomElement,
  existing: ElectricalDeviceElement[],
): ElectricalDeviceElement[] {
  const lavs = plumbingFixtures(model).filter(
    (f) => f.levelId === room.levelId && f.fixtureType === "lavatory",
  );
  const nearLav = lavs.filter((f) => {
    const roomOf = roomContaining(model, room.levelId, f.position);
    return roomOf?.id === room.id;
  });
  if (nearLav.length === 0) return [];
  const lav = nearLav[0]!;
  if (existingNear(existing, model, lav.position, ["gfci-receptacle"], 900)) return [];
  const spot = solidWallSpot(model, room, 1100, 90, 90, false, lav.position);
  if (!spot) return [];
  return [
    makeDevice(model, {
      levelId: room.levelId,
      deviceType: "gfci-receptacle",
      ...spot,
      mountHeightMm: 1100,
      hostId: spot.wallId,
      label: "Bath GFCI",
    }),
  ];
}

function placeLightingAndSwitches(
  model: HouseModel,
  room: RoomElement,
  existing: ElectricalDeviceElement[],
): ElectricalDeviceElement[] {
  if (room.roomType === "closet") return [];
  const added: ElectricalDeviceElement[] = [];
  const centroid = ceilingSpot(model, room, roomCentroid(room));
  const hasLight = [...existing].some((d) => {
    if (!LIGHTING_TYPES.has(d.deviceType)) return false;
    if (d.levelId !== room.levelId) return false;
    return roomContaining(model, room.levelId, d.position)?.id === room.id;
  });
  let light: ElectricalDeviceElement | undefined;
  const wallLight = !centroid ? solidWallSpot(model, room, 2200, 95, 180, false, roomCentroid(room)) : null;
  if (!hasLight && (centroid || wallLight)) {
    light = makeDevice(model, {
      levelId: room.levelId,
      deviceType: centroid ? "ceiling-light" : "wall-sconce",
      position: centroid ?? wallLight!.position,
      ...(centroid ? {} : { ...wallLight!, mountHeightMm: 2200 }),
      roomId: room.id,
      label: `${room.name ?? "Room"} light`,
    });
    added.push(light);
  } else {
    light = existing.find((d) => {
      if (!LIGHTING_TYPES.has(d.deviceType)) return false;
      return roomContaining(model, room.levelId, d.position)?.id === room.id;
    });
  }

  const doors = doorsOfRoom(model, room);
  const switchType: ElectricalDeviceType = doors.length >= 2 ? "three-way-switch" : "switch";
// Only this room's switches count: the hall's switch on the far face of the same wall does not light this room.
  const ownSwitches = existing.filter(d => deviceRoom(model, d)?.id === room.id);
  for (const door of doors) {
    const beside = switchOffsetBesideDoor(model, door, room);
    const spot = solidWallSpot(model, room, 1200, 95, 90, false, beside?.position);
    if (!spot) continue;
    if (existingNear([...ownSwitches, ...added], model, spot.position, SWITCH_TYPES, 350)) continue;
    added.push(
      makeDevice(model, {
        levelId: room.levelId,
        deviceType: switchType,
        position: spot.position,
        wallId: spot.wallId,
        offsetMm: spot.offsetMm,
        hostId: spot.wallId,
        roomId: room.id,
        controlledByIds: light ? [light.id] : [],
        label: `${room.name ?? "Room"} switch`,
      }),
    );
  }
  return added;
}

export function placeDetectors(model: HouseModel, levelId: string, existing: ElectricalDeviceElement[]): ElectricalDeviceElement[] {
  const added: ElectricalDeviceElement[] = [];
  const rooms = roomsOnLevel(model, levelId);
  for (const room of rooms) {
    if (room.roomType !== "bedroom" && room.roomType !== "hall") continue;
    const c = ceilingSpot(model, room, roomCentroid(room), 60);
    if (!c) continue;
    const type = "smoke-detector" as const;
    // National Building Code – 2023 Alberta Edition, 9.10.19.3.(1)(b)(i) (page 9-79): a smoke alarm in each sleeping room. An alarm in the next room
    // or the hall does not stand in for it, so a bedroom is skipped only when an alarm is already in it.
    const alarmsIn = (room.roomType === "bedroom")
      ? [...existing, ...added].some((d) => d.deviceType === type && d.levelId === levelId && pointInPolygon(deviceWorldPosition(d, model), room.polygon))
      : existingNear([...existing, ...added], model, c, [type], 2000);
    if (alarmsIn) continue;
    added.push(
      makeDevice(model, {
        levelId,
        deviceType: type,
        position: c,
        label: room.roomType === "bedroom" ? `${room.name ?? "Bedroom"} smoke` : "Hall smoke",
      }),
    );
  }
  const hasCo = [...existing, ...added].some((d) => d.levelId === levelId && d.deviceType === "co-detector");
  if (!hasCo) {
    const hall = rooms.find((r) => r.roomType === "hall") ?? rooms[0];
    if (hall) {
      const preferred = roomCentroid(hall);
      const c = ceilingSpot(model, hall, { x: preferred.x + 400, y: preferred.y }, 60);
      if (c) added.push(
        makeDevice(model, {
          levelId,
          deviceType: "co-detector",
          position: c,
          label: "CO detector",
        }),
      );
    }
  }
  return added;
}

function withDevices(model: HouseModel, extra: ElectricalDeviceElement[]): HouseModel {
  if (extra.length === 0) return model;
  const elements = { ...model.elements };
  for (const el of extra) elements[el.id] = el;
  return { ...model, elements };
}

const GAP_FILL_MAX_ITERS = 32;

export function fillReceptacleGaps(
  model: HouseModel,
  rooms: RoomElement[],
  alreadyAdded: ElectricalDeviceElement[],
  opts?: { maxAdds?: number },
): ElectricalDeviceElement[] {
  const maxAdds = opts?.maxAdds ?? Infinity;
  const filled: ElectricalDeviceElement[] = [];
  const scratch = { ...model.elements };
  for (const el of alreadyAdded) scratch[el.id] = el;
  const live: HouseModel = { ...model, elements: scratch };
  const devices = devicesOnLevel(live, rooms[0]?.levelId ?? "");
  if (alreadyAdded.length) {
    const seen = new Set(devices.map((d) => d.id));
    for (const el of alreadyAdded) {
      if (!seen.has(el.id)) {
        devices.push(el);
        seen.add(el.id);
      }
    }
  }
  for (const room of rooms) {
    if (!HABITABLE_ROOM_TYPES.has(room.roomType) || room.roomType === "kitchen") continue;
    const edges = roomEdges(live, room);
    const roomDevices = () => devices.filter((d) => d.levelId === room.levelId);
    for (let i = 0; i < GAP_FILL_MAX_ITERS; i += 1) {
      const known = roomDevices();
      const gaps = receptacleSpacingGapsFor(live, room, known, edges);
      if (gaps.length === 0) break;
      let placed = 0;
      for (const gap of gaps) {
        if (
          known.some((d) => {
            if (!RECEPTACLE_TYPES.has(d.deviceType)) return false;
            if (!receptacleServesRoom(d, room)) return false;
            return distance(d.position, gap.position) <= 80;
          })
        ) {
          continue;
        }
        const spot = solidWallSpot(model, room, 450, 95, 90, false, gap.position);
        if (!spot) continue;
        const device = makeDevice(model, {
          levelId: room.levelId,
          deviceType: "receptacle",
          ...spot,
          hostId: spot.wallId,
          roomId: room.id,
          label: DEVICE_SPECS.receptacle.label,
        });
        if (!wallSurfaceFor(model, room.levelId, device, device.mountHeightMm)) continue;
        filled.push(device);
        scratch[device.id] = device;
        devices.push(device);
        known.push(device);
        placed += 1;
        if (filled.length >= maxAdds) return filled;
      }
      if (placed === 0) break;
    }
  }
  return filled;
}

function isGeneralLightingCircuit(circuit: ElectricalCircuitElement): boolean {
  if (circuit.poles !== 1) return false;
  if (circuit.breakerAmps !== 15 && circuit.breakerAmps !== 20) return false;
  const label = circuit.label.toLowerCase();
  if (/small appliance|kitchen|bathroom|laundry|garage|range|dryer|\bev\b|exterior/.test(label)) {
    return false;
  }
  return true;
}

export function assignAddedReceptacles(
  model: HouseModel,
  added: ElectricalDeviceElement[],
): { devices: ElectricalDeviceElement[]; circuits: ElectricalCircuitElement[] } {
  const panel = panelsIn(model)[0];
  if (!panel) return { devices: added, circuits: [] };

  const newCircuits: ElectricalCircuitElement[] = [];
  const usedSlots = new Set<number>();
  for (const c of circuitsForPanel(model, panel.id)) {
    usedSlots.add(c.slot);
    if (c.poles === 2) usedSlots.add(c.slot + 1);
  }

  const extraLoad = new Map<string, { va: number; count: number }>();
  const loadState = (circuitId: string) =>
    extraLoad.get(circuitId) ?? {
      va: circuitLoadVa(model, circuitId),
      count: devicesOnCircuit(model, circuitId).length,
    };

  const devices = added.map((d) => ({ ...d }));
  const live = withDevices(model, devices);
  const general = (): ElectricalCircuitElement[] => [
    ...Object.values(model.elements).filter(isElectricalCircuit).filter(isGeneralLightingCircuit),
    ...newCircuits,
  ];

  const headroomOk = (circuit: ElectricalCircuitElement, va: number) => {
    const limit = continuousLimitVa(circuit.breakerAmps, circuit.poles);
    const state = loadState(circuit.id);
    return state.count < GENERAL_CIRCUIT_MAX_DEVICES && state.va + va <= limit + 0.5;
  };

  const circuitDistance = (circuit: ElectricalCircuitElement, point: Point2) => {
    let best = Infinity;
    for (const d of devicesOnCircuit(model, circuit.id)) {
      best = Math.min(best, distance(point, deviceWorldPosition(d, model)));
    }
    for (const d of devices) {
      if (d.circuitId !== circuit.id) continue;
      best = Math.min(best, distance(point, deviceWorldPosition(d, live)));
    }
    if (!Number.isFinite(best)) {
      return distance(point, panelWorldPosition(panel, model));
    }
    return best;
  };

  const createGeneral = (roomType: string | undefined) => {
    const slot = nextSlots(usedSlots, panel.spaces, 1);
    const n = general().length + 1;
    const circuit = makeCircuit(panel, {
      breakerAmps: 15,
      poles: 1,
      protection: protectionForRoom(roomType, false, true),
      label: `General lighting ${n}`,
      slot,
    });
    newCircuits.push(circuit);
    extraLoad.set(circuit.id, { va: 0, count: 0 });
    return circuit;
  };

  for (const device of devices) {
    if (!RECEPTACLE_TYPES.has(device.deviceType) || device.circuitId) continue;
    const va = device.wattsOrVa;
    const point = deviceWorldPosition(device, live);
    const candidates = general().filter((c) => headroomOk(c, va));
    let circuit =
      candidates.length === 0
        ? null
        : candidates.reduce((best, c) =>
            circuitDistance(c, point) < circuitDistance(best, point) ? c : best,
          );
    if (!circuit) {
      const room = deviceRoom(live, device);
      circuit = createGeneral(room?.roomType);
    }
    const state = loadState(circuit.id);
    extraLoad.set(circuit.id, { va: state.va + va, count: state.count + 1 });
    device.circuitId = circuit.id;
  }

  return { devices, circuits: newCircuits };
}

export function devicesForRoom(
  model: HouseModel,
  room: RoomElement,
  existing: ElectricalDeviceElement[],
  opts?: { lighting?: boolean },
): ElectricalDeviceElement[] {
  const added: ElectricalDeviceElement[] = [];
  const known = () => [...existing, ...added];
  if (room.roomType === "kitchen") {
    added.push(
      ...placeAlongEdges(model, room, known(), "gfci-receptacle", {
        maxFromEndMm: KITCHEN_COUNTER_SPACING_MM / 2,
        minLengthMm: 300,
        cornerMm: 600,
      }, 1100),
    );
  } else if (HABITABLE_ROOM_TYPES.has(room.roomType)) {
    added.push(
      ...placeAlongEdges(model, room, known(), "receptacle", {
        maxFromEndMm: RECEPTACLE_MAX_FROM_POINT_MM,
        minLengthMm: MIN_WALL_SPACE_MM,
        cornerMm: 300,
      }),
    );
  } else if (BATH_ROOM_TYPES.has(room.roomType)) {
    added.push(...placeBathroomGfci(model, room, known()));
  } else if (room.roomType === "laundry") {
    added.push(
      ...placeAlongEdges(model, room, known(), "gfci-receptacle", {
        maxFromEndMm: 1800,
        minLengthMm: 400,
        cornerMm: 400,
      }),
    );
  } else if (room.roomType === "garage") {
    added.push(
      ...placeAlongEdges(model, room, known(), "gfci-receptacle", {
        maxFromEndMm: RECEPTACLE_MAX_FROM_POINT_MM,
        minLengthMm: MIN_WALL_SPACE_MM,
      }),
    );
  } else if (room.roomType === "hall") {
    added.push(
      ...placeAlongEdges(model, room, known(), "receptacle", {
        maxFromEndMm: 3000,
        minLengthMm: 3000,
        cornerMm: 1500,
      }),
    );
  }
  if (opts?.lighting !== false) {
    added.push(...placeLightingAndSwitches(model, room, known()));
  }
  return added.map(device => {
    const wall = device.wallId ? model.elements[device.wallId] : undefined;
    const side = wall && isWall(wall)
      ? (() => {
        const pose = wallMountPose(model, device.levelId, { ...device, roomId: room.id }, device.mountHeightMm);
        return Math.sin(pose.yaw) * -(wall.b.y - wall.a.y) + Math.cos(pose.yaw) * (wall.b.x - wall.a.x) < 0 ? -1 : 1;
      })()
      : undefined;
    return { ...device, roomId: room.id, wallSide: side };
  });
}

/**
 * Place receptacles, lighting, switches, and detectors on a level
 * following the spirit of NEC 210.52 / 210.11 / 210.12.
 */
export function autoPlaceReceptacles(
  model: HouseModel,
  levelId: string,
  opts?: { roomId?: string },
): Command[] {
  const existing = devicesOnLevel(model, levelId);
  const added: ElectricalDeviceElement[] = [];
  const outlines = new Map(buildingRooms(model)?.map(r => [r.id, r.polygon]));
  const rooms = roomsOnLevel(model, levelId).filter((r) => !opts?.roomId || r.id === opts.roomId)
    .map(room => ({ ...room, polygon: outlines.get(room.id) ?? room.polygon }));

  for (const room of rooms) {
    added.push(...devicesForRoom(model, room, [...existing, ...added], { lighting: !opts?.roomId }));
  }

  if (!opts?.roomId) {
    added.push(...placeDetectors(model, levelId, [...existing, ...added]));
  }

  added.push(...fillReceptacleGaps(model, rooms, added));
  const assigned = assignAddedReceptacles(model, added);
  return batch([...assigned.circuits, ...assigned.devices]);
}

function packByLoad(
  devices: ElectricalDeviceElement[],
  maxVa: number,
  maxDevices: number,
  slackVa = 0.5,
  groupOf: (device: ElectricalDeviceElement) => string = device => device.id,
): ElectricalDeviceElement[][] {
  const packs: ElectricalDeviceElement[][] = [];
  let cur: ElectricalDeviceElement[] = [];
  let va = 0;
  const groups = new Map<string, ElectricalDeviceElement[]>();
  for (const device of devices) addToGroup(groups, groupOf(device), device);
  for (const group of groups.values()) {
    const nextVa = va + group.reduce((sum, device) => sum + device.wattsOrVa, 0);
    if (cur.length > 0 && (cur.length + group.length > maxDevices || nextVa > maxVa + slackVa)) {
      packs.push(cur);
      cur = [];
      va = 0;
    }
    cur.push(...group);
    va = cur.reduce((sum, device) => sum + device.wattsOrVa, 0);
  }
  if (cur.length) packs.push(cur);
  return packs;
}

function roomOfDevice(model: HouseModel, device: ElectricalDeviceElement): RoomElement | undefined {
  return deviceRoom(model, device);
}

function nextSlots(used: Set<number>, spaces: number, poles: 1 | 2): number {
  if (poles === 2) {
    for (let i = 1; i <= spaces - 1; i += 2) {
      if (!used.has(i) && !used.has(i + 1)) {
        used.add(i);
        used.add(i + 1);
        return i;
      }
    }
  }
  for (let i = 1; i <= spaces; i += 1) {
    if (!used.has(i)) {
      used.add(i);
      return i;
    }
  }
  const fallback = used.size + 1;
  for (let i = 0; i < poles; i += 1) used.add(fallback + i);
  return fallback;
}

function makeCircuit(
  panel: ElectricalPanelElement,
  opts: {
    breakerAmps: 15 | 20 | 30 | 40 | 50;
    poles: 1 | 2;
    protection: CircuitProtection;
    label: string;
    slot: number;
  },
): ElectricalCircuitElement {
  return {
    id: createId("elcirc"),
    kind: "electrical.circuit",
    systemId: "electrical",
    levelId: panel.levelId,
    name: opts.label,
    hostId: panel.id,
    panelId: panel.id,
    breakerAmps: opts.breakerAmps,
    poles: opts.poles,
    wireGauge: gaugeForAmps(opts.breakerAmps),
    protection: opts.protection,
    label: opts.label,
    slot: opts.slot,
  };
}

function protectionForRoom(roomType: string | undefined, wantsGfci: boolean, wantsAfci: boolean): CircuitProtection {
  if (wantsGfci && wantsAfci) return "dual";
  if (wantsGfci) return "gfci";
  if (wantsAfci) return "afci";
  if (!roomType) return "none";
  if (roomType === "kitchen" || BATH_ROOM_TYPES.has(roomType) || roomType === "laundry" || roomType === "garage") {
    return "gfci";
  }
  if (roomType === "bedroom" || roomType === "living" || roomType === "dining" || roomType === "office" || roomType === "study" || roomType === "family") {
    return "afci";
  }
  return "none";
}

/**
 * Group unassigned devices on the panel's house into circuits.
 * Kitchen gets two 20 A small-appliance circuits; bathroom and laundry get 20 A;
 * lighting/receptacles pack into 15 A general circuits; range/dryer/EV get dedicated 2-pole breakers.
 */
export function autoCircuit(
  model: HouseModel,
  panelId: string,
  opts?: { levelId?: string },
): Command[] {
  const panel = model.elements[panelId];
  if (!panel || !isElectricalPanel(panel)) return [];

  const usedSlots = new Set<number>();
  for (const c of circuitsForPanel(model, panelId)) {
    usedSlots.add(c.slot);
    if (c.poles === 2) usedSlots.add(c.slot + 1);
  }

  const repairs: { id: string; patch: Record<string, unknown> }[] = [];
  for (const sw of devicesIn(model)) {
    if (!SWITCH_TYPES.has(sw.deviceType) || (opts?.levelId && sw.levelId !== opts.levelId)) continue;
    const lights = controlledLights(model, sw);
    const ids = new Set(lights.map(light => light.circuitId));
    if (ids.size !== 1) continue;
    const circuitId = [...ids][0];
    const circuit = circuitId ? model.elements[circuitId] : undefined;
    if (circuit && isElectricalCircuit(circuit) && circuit.panelId === panelId && sw.circuitId !== circuitId) {
      repairs.push({ id: sw.id, patch: { circuitId } });
    }
  }
  const unassigned = devicesIn(model).filter(
    (d) => !d.circuitId && (!opts?.levelId || d.levelId === opts.levelId),
  );
  if (unassigned.length === 0) return batch([], repairs);

  const switches = devicesIn(model).filter(d => (!opts?.levelId || d.levelId === opts.levelId) && SWITCH_TYPES.has(d.deviceType) && controlledLights(model, d).length > 0);
  const switchIds = new Set(switches.map(d => d.id));
  for (let i = unassigned.length - 1; i >= 0; i--) {
    if (switchIds.has(unassigned[i]!.id)) unassigned.splice(i, 1);
  }
  const parents = new Map<string, string>();
  const root = (id: string): string => {
    const parent = parents.get(id);
    if (!parent || parent === id) return id;
    const found = root(parent);
    parents.set(id, found);
    return found;
  };
  for (const sw of switches) {
    const targets = controlledLights(model, sw);
    for (const target of targets.slice(1)) parents.set(root(target.id), root(targets[0]!.id));
  }
  const groupOf = (device: ElectricalDeviceElement) => root(device.id);
  const pack = (devices: ElectricalDeviceElement[], va: number, count: number, slack = .5) =>
    packByLoad(devices, va, count, slack, groupOf);
  const roomMemo = new Map<string, RoomElement | undefined>();
  const roomOf = (device: ElectricalDeviceElement) => {
    if (roomMemo.has(device.id)) return roomMemo.get(device.id);
    const room = roomOfDevice(model, device);
    roomMemo.set(device.id, room);
    return room;
  };

  const circuits: ElectricalCircuitElement[] = [];
  const updates: { id: string; patch: Record<string, unknown> }[] = [...repairs];

  const assign = (circuit: ElectricalCircuitElement, devices: ElectricalDeviceElement[]) => {
    circuits.push(circuit);
    for (const d of devices) updates.push({ id: d.id, patch: { circuitId: circuit.id } });
  };

  // A new light added to an existing control group inherits that group's circuit.
  const anchored = new Map<string, Set<string>>();
  for (const sw of switches) {
    for (const light of controlledLights(model, sw)) {
      if (!light.circuitId) continue;
      const ids = anchored.get(groupOf(light)) ?? new Set<string>();
      ids.add(light.circuitId);
      anchored.set(groupOf(light), ids);
    }
  }
  const additionsByGroup = new Map<string, ElectricalDeviceElement[]>();
  for (const device of unassigned) addToGroup(additionsByGroup, groupOf(device), device);
  const inheritedLoad = new Map<string, number>();
  for (const [group, additions] of additionsByGroup) {
    const ids = anchored.get(group);
    if (ids?.size !== 1) continue;
    const circuitId = [...ids][0]!, circuit = model.elements[circuitId];
    if (!circuit || !isElectricalCircuit(circuit) || circuit.panelId !== panelId) continue;
    const extraVa = additions.reduce((sum, device) => sum + device.wattsOrVa, 0);
    const load = inheritedLoad.get(circuitId) ?? circuitLoadVa(model, circuitId);
    if (load + extraVa <= continuousLimitVa(circuit.breakerAmps, circuit.poles) + .5) {
      inheritedLoad.set(circuitId, load + extraVa);
      for (const device of additions) updates.push({ id: device.id, patch: { circuitId } });
      const addedIds = new Set(additions.map(device => device.id));
      for (let i = unassigned.length - 1; i >= 0; i--) if (addedIds.has(unassigned[i]!.id)) unassigned.splice(i, 1);
    } else {
      // Move the entire control group to a new circuit rather than overloading
      // its existing circuit or splitting its lights across circuits.
      const existingLoads = devicesIn(model).filter(device => LIGHTING_TYPES.has(device.deviceType) && groupOf(device) === group && device.circuitId);
      unassigned.push(...existingLoads.map(device => ({ ...device, circuitId: undefined })));
    }
  }

  const take = (pred: (d: ElectricalDeviceElement) => boolean) => {
    const groups = new Set(unassigned.filter(pred).map(groupOf));
    const hit = unassigned.filter(device => groups.has(groupOf(device)));
    for (let i = unassigned.length - 1; i >= 0; i--) {
      if (groups.has(groupOf(unassigned[i]!))) unassigned.splice(i, 1);
    }
    return hit;
  };

  const assignPacks = (
    packs: ElectricalDeviceElement[][],
    breakerAmps: 15 | 20,
    label: (index: number, count: number) => string,
  ) => {
    packs.forEach((pack, i) => {
      if (pack.reduce((sum, device) => sum + device.wattsOrVa, 0) > continuousLimitVa(breakerAmps, 1) + .5) return;
      const slot = nextSlots(usedSlots, panel.spaces, 1);
      assign(
        makeCircuit(panel, { breakerAmps, poles: 1, protection: "gfci", label: label(i, packs.length), slot }),
        pack,
      );
    });
  };
  const numbered = (name: string) => (index: number, count: number) => (count > 1 ? `${name} ${index + 1}` : name);

  const dedicated = [
    { type: "range-outlet", label: "Range", protection: "none", amps: () => 50 },
    { type: "dryer-outlet", label: "Dryer", protection: "none", amps: () => 30 },
    { type: "ev-charger", label: "EV charger", protection: "gfci", amps: (d) => (d.wattsOrVa > 8000 ? 50 : 40) },
  ] as const satisfies readonly {
    type: ElectricalDeviceElement["deviceType"];
    label: string;
    protection: CircuitProtection;
    amps: (d: ElectricalDeviceElement) => 30 | 40 | 50;
  }[];
  for (const spec of dedicated) {
    for (const d of take((device) => device.deviceType === spec.type)) {
      const slot = nextSlots(usedSlots, panel.spaces, 2);
      assign(
        makeCircuit(panel, {
          breakerAmps: spec.amps(d),
          poles: 2,
          protection: spec.protection,
          label: d.label ?? spec.label,
          slot,
        }),
        [d],
      );
    }
  }

  const kitchenReceps = take((d) => {
    if (!RECEPTACLE_TYPES.has(d.deviceType)) return false;
    return roomOf(d)?.roomType === "kitchen";
  });
  const kitchenExists =
    kitchenReceps.length > 0 ||
    Object.values(model.elements).some(
      (el) => isRoom(el) && el.roomType === "kitchen" && (!opts?.levelId || el.levelId === opts.levelId),
    );
  const saLimit = continuousLimitVa(20, 1);
  const saPacks = pack(kitchenReceps, saLimit, GENERAL_CIRCUIT_MAX_DEVICES);
  if (kitchenExists) {
    while (saPacks.length < 2) saPacks.push([]);
    assignPacks(saPacks, 20, (i) => `Kitchen small appliance ${i + 1}`);
  }

  const bath = take((d) => {
    const rt = roomOf(d)?.roomType;
    return rt != null && BATH_ROOM_TYPES.has(rt);
  });
  assignPacks(pack(bath, saLimit, GENERAL_CIRCUIT_MAX_DEVICES), 20, numbered("Bathroom"));

  const laundry = take((d) => {
    if (d.deviceType === "dryer-outlet") return false;
    return roomOf(d)?.roomType === "laundry";
  });
  assignPacks(pack(laundry, saLimit, GENERAL_CIRCUIT_MAX_DEVICES), 20, numbered("Laundry"));

  const garage = take((d) => roomOf(d)?.roomType === "garage");
  assignPacks(pack(garage, saLimit, GENERAL_CIRCUIT_MAX_DEVICES), 20, numbered("Garage"));

  const exterior = take((d) => {
    if (d.deviceType === "exterior-light") return true;
    if (!RECEPTACLE_TYPES.has(d.deviceType)) return false;
    if (d.wallId) {
      const wall = model.elements[d.wallId];
      if (wall && isWall(wall) && wall.wallRole === "external") {
        return roomOf(d) == null;
      }
    }
    return false;
  });
  assignPacks(pack(exterior, GENERAL_CIRCUIT_MAX_VA, GENERAL_CIRCUIT_MAX_DEVICES, 0), 15, numbered("Exterior"));

  const packs = pack(unassigned, GENERAL_CIRCUIT_MAX_VA, GENERAL_CIRCUIT_MAX_DEVICES, 0);
  packs.forEach((pack, i) => {
    const load = pack.reduce((sum, device) => sum + device.wattsOrVa, 0);
    const breakerAmps = load <= continuousLimitVa(15, 1) + .5 ? 15 : 20;
    if (load > continuousLimitVa(breakerAmps, 1) + .5) return;
    const roomTypes = pack.map((d) => roomOf(d)?.roomType).filter(Boolean) as string[];
    const wantsGfci = roomTypes.some(
      (t) => t === "kitchen" || BATH_ROOM_TYPES.has(t) || t === "laundry" || t === "garage",
    );
    const wantsAfci = roomTypes.some(
      (t) => t === "bedroom" || t === "living" || t === "dining" || t === "office" || t === "study" || t === "family",
    );
    const slot = nextSlots(usedSlots, panel.spaces, 1);
    assign(
      makeCircuit(panel, {
        breakerAmps,
        poles: 1,
        protection: protectionForRoom(roomTypes[0], wantsGfci, wantsAfci),
        label: `General lighting ${i + 1}`,
        slot,
      }),
      pack,
    );
  });

  // Resolve linked switches after packing loads: device count and zero-VA switches
  // must not split a switch from the light it operates.
  const assigned = new Map(updates.map(update => [update.id, update.patch.circuitId as string]));
  for (const sw of switches) {
    const targetCircuits = new Set(controlledLights(model, sw).map(light => assigned.get(light.id) ?? light.circuitId));
    if (targetCircuits.size === 1 && [...targetCircuits][0]) updates.push({ id: sw.id, patch: { circuitId: [...targetCircuits][0] } });
  }
  return batch(circuits, updates);
}

/**
 * Nearest-neighbour daisy-chain from the panel through a circuit's devices,
 * laid through walls and ceilings and around stair openings. One run per
 * storey so each floor plan keeps its own cable; an upper storey is fed
 * through a riser in a wall that stands on every storey in between.
 */
export function autoWire(model: HouseModel, circuitId: string): Command[] {
  const circuit = model.elements[circuitId];
  if (!circuit || !isElectricalCircuit(circuit)) return [];
  const devices = devicesOnCircuit(model, circuitId);
  if (devices.length === 0) return [];

  const existing = wireRunsIn(model).filter((w) => w.circuitId === circuitId).map((w) => w.id);

  const panel = model.elements[circuit.panelId];
  const panelEl = panel && isElectricalPanel(panel) ? panel : null;
  const start: Point2 = panelEl ? panelWorldPosition(panelEl, model) : deviceWorldPosition(devices[0]!, model);
  const homeLevelId = panelEl?.levelId ?? devices[0]!.levelId;

  const byLevel = new Map<string, ElectricalDeviceElement[]>();
  for (const d of devices) {
    addToGroup(byLevel, d.levelId, d);
  }

  const cable = (levelId: string, points: Point2[], name: string, toId?: string): ElectricalWireRunElement => ({
    id: createId("elwire"),
    kind: "electrical.wire-run",
    systemId: "electrical",
    levelId,
    name,
    hostId: circuit.id,
    points,
    circuitId: circuit.id,
    gauge: circuit.wireGauge,
    cableType: cableFor(circuit.wireGauge, circuit.poles),
    fromId: panelEl ? panelEl.id : devices[0]?.id,
    toId,
  });

  const runs: ElectricalWireRunElement[] = [];
  for (const [levelId, levelDevices] of byLevel) {
    let origin = start;
    if (levelId !== homeLevelId) {
      const riser = riserPoint(model, levelsBetween(model, homeLevelId, levelId), "power", start);
      if (!riser) continue;
      origin = riser.point;
      const feed = routeService(model, homeLevelId, "power", start, origin);
      if (!feed) continue;
      const level = getLevel(model, levelId);
      if (feed.length >= 2) runs.push(cable(homeLevelId, feed, `${circuit.label} riser to ${level?.name ?? "upper floor"}`));
    }
    const nodes = levelDevices.map((d) => ({ id: d.id, position: deviceWorldPosition(d, model) }));
    const order = nearestNeighbourOrder(origin, nodes);
    const orderedPoints: Point2[] = [origin];
    const byId = new Map(nodes.map((n) => [n.id, n.position] as const));
    for (const id of order) {
      const p = byId.get(id);
      if (p) orderedPoints.push(p);
    }
    const points = routeServiceThrough(model, levelId, "power", orderedPoints);
    if (!points || points.length < 2) continue;
    runs.push(cable(levelId, points, `${circuit.label} home run`, order[order.length - 1]));
  }
  if (runs.length === 0) return [];
  return batch(runs, [], existing);
}

export function autoWireAll(model: HouseModel, panelId?: string): Command[] {
  const circuits = panelId
    ? circuitsForPanel(model, panelId)
    : Object.values(model.elements).filter(isElectricalCircuit);
  const add: HouseElement[] = [];
  const remove: string[] = [];
  let current: HouseModel = model;
  for (const c of circuits) {
    const cmds = autoWire(current, c.id);
    for (const cmd of cmds) {
      if (cmd.type === "elements.batch") {
        add.push(...(cmd.payload.add ?? []));
        remove.push(...(cmd.payload.remove ?? []));
        const nextEls = { ...current.elements };
        for (const id of cmd.payload.remove ?? []) delete nextEls[id];
        for (const el of cmd.payload.add ?? []) nextEls[el.id] = el;
        current = { ...current, elements: nextEls };
      }
    }
  }
  return batch(add, [], remove);
}

function suggestPanelPlacement(model: HouseModel): {
  levelId: string;
  position: Point2;
  wallId?: string;
  offsetMm?: number;
} | null {
  const rooms = Object.values(model.elements).filter(isRoom);
  const utility =
    rooms.find((r) => r.roomType === "garage") ??
    rooms.find((r) => r.roomType === "laundry") ??
    rooms.find((r) => /util|mech|plant/i.test(r.name ?? ""));
  const room = utility ?? rooms[0];
  if (!room) {
    const level = model.levels[0];
    if (!level) return null;
    return { levelId: level.id, position: { x: 400, y: 400 } };
  }
  const edges = roomEdges(model, room);
  const edge = [...edges].sort((a, b) => b.length - a.length)[0];
  if (!edge) {
    return { levelId: room.levelId, position: roomCentroid(room) };
  }
  const position = pointOnEdge(edge, Math.min(600, edge.length / 2));
  return {
    levelId: room.levelId,
    position,
    wallId: edge.wall?.id,
    offsetMm: edge.wall ? wallOffsetForPoint(edge.wall, position) : undefined,
  };
}

export function makePanelElement(
  model: HouseModel,
  opts?: {
    levelId?: string;
    position?: Point2;
    wallId?: string;
    offsetMm?: number;
    mainAmps?: 100 | 150 | 200;
    spaces?: number;
    name?: string;
  },
): ElectricalPanelElement | null {
  const suggested = suggestPanelPlacement(model);
  const levelId = opts?.levelId ?? suggested?.levelId;
  if (!levelId) return null;
  const position = opts?.position ?? suggested?.position ?? { x: 400, y: 400 };
  return {
    id: createId("elpanel"),
    kind: "electrical.panel",
    systemId: "electrical",
    levelId,
    name: opts?.name ?? "Main panel",
    hostId: opts?.wallId ?? suggested?.wallId,
    position,
    wallId: opts?.wallId ?? suggested?.wallId,
    offsetMm: opts?.offsetMm ?? suggested?.offsetMm,
    mainAmps: opts?.mainAmps ?? 200,
    spaces: opts?.spaces ?? 40,
  };
}
