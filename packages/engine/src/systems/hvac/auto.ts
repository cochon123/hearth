import { ceilingSpot, ceilingSupportOnLevel, solidWallSpot } from "@/systems/placement-surfaces";
import { isFurnishing } from "@/systems/furnishings/elements";
import { isPlumbingFixture } from "@/systems/plumbing/elements";
import { rectangleFootprint } from "@/core/spatial";
import { specFor as fixtureSpec } from "@/systems/plumbing/catalog";
import { distanceToPolygonBoundary, pointInPolygon, polygonBounds, polygonCentroid } from "@/core/geometry/polygons";
import { polylineLength, type Point2 } from "@/core/geometry/points";
import type { Command } from "@/core/commands/types";
import { createId } from "@/core/ids";
import { isWall } from "@/core/model/guards";
import type { RoomElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import {
  FRAMING_DEPTH_MM,
  ductNeedsBulkhead,
  routeService,
  routeServiceThrough,
  serviceSpace,
  tradeContext,
  type CavityRun,
} from "@/systems/services";
import { ductWidthMm } from "./reroute";
import { openingCentre } from "./helpers";
import {
  CFM_PER_REGISTER,
  MASTER_SUITE_M2,
  registerSizeForCfm,
} from "./catalog";
import {
  isReturnRegister,
  isSupplyRegister,
  type HvacDuctElement,
  type HvacRegisterElement,
  type HvacZoneElement,
} from "./elements";
import {
  ceilingMm,
  closestOnPolyline,
  containingRoom,
  devicePosition,
  ductElevationMm,
  findPlantEquipment,
  hvacEquipmentOf,
  hvacRegistersOf,
  inwardFrom,
  isConditionedRoom,
  lShape,
  roomAreaM2,
  roomsOf,
  windowOnExterior,
  windowsForRoom,
} from "./helpers";
import {
  DEFAULT_CLIMATE,
  designCfmForRoom,
  lowProfileDuctSizeMm,
  rectangularDuctSizeMm,
  roundDuctDiameterMm,
  type ClimatePreset,
} from "./loads";

function batch(add: import("@/core/model/elements").HouseElement[]): Command[] {
  if (add.length === 0) return [];
  return [{ type: "elements.batch", payload: { add } }];
}

function supplyTypeFor(room: RoomElement): HvacRegisterElement["registerType"] {
  if (room.roomType === "bathroom" || room.roomType === "powder" || room.roomType === "kitchen") {
    return "supply-ceiling";
  }
  return "supply-floor";
}

function registerCount(cfm: number): number {
  return Math.max(1, Math.ceil(cfm / CFM_PER_REGISTER));
}

function floorObstacles(model: HouseModel, room: RoomElement, margin: number): Point2[][] {
  return Object.values(model.elements).flatMap(el => {
    if (el.levelId !== room.levelId) return [];
    if (isFurnishing(el) && el.elevationMm < 100 && !["desk-lamp", "table-lamp", "potted-plant"].includes(el.objectType)) return [rectangleFootprint(el.position, el.widthMm + margin * 2, el.depthMm + margin * 2, el.rotation)];
    if (isPlumbingFixture(el) && !["water-service", "sewer-connection", "hose-bib", "floor-drain"].includes(el.fixtureType)) {
      const spec = fixtureSpec(el.fixtureType);
      return [rectangleFootprint(el.position, spec.depthMm + margin * 2, spec.widthMm + margin * 2, el.rotation)];
    }
    return [];
  });
}

function supplyPositions(model: HouseModel, room: RoomElement, count: number, ceiling: boolean, margin: number): Point2[] {
  const windows = windowsForRoom(model, room).filter(w => windowOnExterior(model, room, w));
  const targets = windows.flatMap(win => {
    const wall = model.elements[win.wallId];
    return wall && isWall(wall) ? [inwardFrom(room, openingCentre(wall, win), 420)] : [];
  });
  const bounds = polygonBounds(room.polygon);
  if (!bounds) return [];
  const candidates: Point2[] = [];
  const obstacles = ceiling ? [] : floorObstacles(model, room, margin);
  const ceilingAt = ceilingSupportOnLevel(model, room.levelId);
  for (let x = bounds.min.x + margin; x <= bounds.max.x - margin; x += 250) for (let y = bounds.min.y + margin; y <= bounds.max.y - margin; y += 250) {
    const p = { x, y };
    if (!pointInPolygon(p, room.polygon) || distanceToPolygonBoundary(p, room.polygon) < margin) continue;
    const clear = ceiling
      ? [[0, 0], [-margin, 0], [margin, 0], [0, -margin], [0, margin]].every(([dx, dy]) => ceilingAt({ x: x + dx!, y: y + dy! }) !== null)
      : obstacles.every(polygon => !pointInPolygon(p, polygon));
    if (clear) candidates.push(p);
  }
  const chosen: Point2[] = [];
  for (let i = 0; i < count; i++) {
    const target = targets[i % targets.length];
    candidates.sort((a, b) => {
      const score = (p: Point2) => {
        const spacing = chosen.length ? Math.min(...chosen.map(q => Math.hypot(p.x - q.x, p.y - q.y))) : 0;
        const perimeter = distanceToPolygonBoundary(p, room.polygon);
        return (chosen.length ? Math.min(spacing, 2200) * 3 : 0) - (target ? Math.hypot(p.x - target.x, p.y - target.y) : perimeter);
      };
      return score(b) - score(a);
    });
    const next = candidates.find(p => chosen.every(q => Math.hypot(p.x - q.x, p.y - q.y) >= 1000));
    if (!next) break;
    chosen.push(next);
  }
  return chosen;
}

function returnPosition(room: RoomElement): Point2 {
  const c = polygonCentroid(room.polygon), b = polygonBounds(room.polygon);
  if (!b) return c;
  return room.roomType === "hall" ? { x: (b.min.x + c.x) / 2, y: c.y } : inwardFrom(room, { x: c.x, y: b.max.y }, 200);
}

function existingSupply(model: HouseModel, roomId: string): boolean {
  return hvacRegistersOf(model).some((r) => isSupplyRegister(r) && r.roomId === roomId);
}

function existingReturnOnLevel(model: HouseModel, levelId: string): boolean {
  return hvacRegistersOf(model, levelId).some(isReturnRegister);
}

export function supplyRegistersForRoom(
  model: HouseModel,
  room: RoomElement,
  climate: ClimatePreset = DEFAULT_CLIMATE,
): HvacRegisterElement[] {
  if (!isConditionedRoom(room) || existingSupply(model, room.id)) return [];
  const ceiling = ceilingMm(model, room.levelId);
  const cfm = Math.max(40, designCfmForRoom(model, room.id, climate));
  const n = Math.min(registerCount(cfm), Math.max(1, Math.floor(roomAreaM2(room) / 8)));
  const each = Math.round(cfm / n);
  let kind = supplyTypeFor(room);
  const size = registerSizeForCfm(kind, each), margin = Math.max(...size) / 2 + 80;
  let positions = supplyPositions(model, room, n, kind.endsWith("ceiling"), margin);
  if (positions.length < n && kind === "supply-floor") {
    kind = "supply-ceiling";
    positions = supplyPositions(model, room, n, true, margin);
  }
  return positions.map((position) => ({
    id: createId("hvac_reg"),
    kind: "hvac.register" as const,
    systemId: "hvac" as const,
    levelId: room.levelId,
    name: `${room.name ?? "Room"} supply`,
    registerType: kind,
    position,
    sizeMm: registerSizeForCfm(kind, each),
    cfmDesign: each,
    roomId: room.id,
    elevationMm: kind === "supply-floor" ? 0 : kind === "supply-wall" ? 200 : Math.max(0, ceiling - 40),
    tags: ["auto"],
  }));
}

export function returnRegistersForLevel(
  model: HouseModel,
  levelId: string,
  pendingSupplies: readonly HvacRegisterElement[] = [],
): HvacRegisterElement[] {
  if (existingReturnOnLevel(model, levelId)) return [];
  const ceiling = ceilingMm(model, levelId);
  const conditioned = roomsOf(model, levelId).filter(isConditionedRoom);
  const halls = conditioned.filter((r) => r.roomType === "hall");
  const living = conditioned.filter((r) => r.roomType === "living" || r.roomType === "dining");
  const large = [...conditioned].sort((a, b) => roomAreaM2(b) - roomAreaM2(a));
  const targets: RoomElement[] = [];
  const take = (r: RoomElement) => {
    if (!targets.some((t) => t.id === r.id)) targets.push(r);
  };
  halls.forEach(take);
  living.forEach(take);
  if (targets.length === 0 && large[0]) take(large[0]);
  if (targets.length === 0 && conditioned[0]) take(conditioned[0]);
  const supplyCfm =
    hvacRegistersOf(model, levelId).filter(isSupplyRegister).reduce((s, r) => s + r.cfmDesign, 0) +
    pendingSupplies.reduce((s, r) => s + r.cfmDesign, 0);
  const cfm = Math.max(80, supplyCfm / Math.max(1, targets.length));
  const out: HvacRegisterElement[] = [];
  for (const room of targets) {
    const size = registerSizeForCfm("return-ceiling", cfm);
    const height = Math.max(350, size[1] / 2 + 80);
    const host = room.roomType === "hall" ? solidWallSpot(model, room, height, size[0], size[1], false, returnPosition(room)) : null;
    const position = host?.position ?? ceilingSpot(model, room, returnPosition(room), Math.max(...size) / 2 + 50);
    if (!position) continue;
    out.push({
      id: createId("hvac_reg"),
      kind: "hvac.register",
      systemId: "hvac",
      levelId,
      name: `${room.name ?? "Room"} return`,
      registerType: host ? "return-wall" : "return-ceiling",
      position,
      sizeMm: registerSizeForCfm("return-ceiling", cfm),
      cfmDesign: Math.round(cfm),
      roomId: room.id,
      elevationMm: host ? height : Math.max(0, ceiling - 40),
      tags: ["auto", "return"],
    });
  }
  return out;
}

export function planRegisters(
  model: HouseModel,
  levelId: string,
  climate: ClimatePreset = DEFAULT_CLIMATE,
): HvacRegisterElement[] {
  const supplies: HvacRegisterElement[] = [];
  for (const room of roomsOf(model, levelId).filter(isConditionedRoom)) {
    supplies.push(...supplyRegistersForRoom(model, room, climate));
  }
  return [...supplies, ...returnRegistersForLevel(model, levelId, supplies)];
}

export function autoRegisters(
  model: HouseModel,
  levelId: string,
  climate: ClimatePreset = DEFAULT_CLIMATE,
): Command[] {
  return batch(planRegisters(model, levelId, climate));
}

function roomLongAxis(room: RoomElement): { a: Point2; b: Point2; horizontal: boolean } {
  const b = polygonBounds(room.polygon) ?? {
    min: { x: 0, y: 0 },
    max: { x: 0, y: 0 },
  };
  const c = polygonCentroid(room.polygon);
  const w = b.max.x - b.min.x;
  const h = b.max.y - b.min.y;
  const inset = 400;
  if (w >= h) {
    return {
      a: { x: b.min.x + inset, y: c.y },
      b: { x: b.max.x - inset, y: c.y },
      horizontal: true,
    };
  }
  return {
    a: { x: c.x, y: b.min.y + inset },
    b: { x: c.x, y: b.max.y - inset },
    horizontal: false,
  };
}

/** Enter the trunk line at its nearer end so it never doubles back on itself. */
function nearFirst(start: Point2, a: Point2, b: Point2): Point2[] {
  const da = Math.hypot(a.x - start.x, a.y - start.y);
  const db = Math.hypot(b.x - start.x, b.y - start.y);
  return da <= db ? [start, a, b] : [start, b, a];
}

/**
 * Slide the trunk line across its room until it clears beams and posts: a
 * hall beam often sits right on the hall's centre line.
 */
function clearOfStructure(
  model: HouseModel,
  room: RoomElement,
  axis: { a: Point2; b: Point2; horizontal: boolean },
  halfWidthMm: number,
): { a: Point2; b: Point2; horizontal: boolean } {
  const space = serviceSpace(model, room.levelId);
  const pad = halfWidthMm + 25;
  const clear = (p: Point2) => !space.memberAt(p, "ceiling", pad) && pointInPolygon(p, room.polygon);
  for (const step of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
    const shift = step * 150;
    const move = (p: Point2) => (axis.horizontal ? { x: p.x, y: p.y + shift } : { x: p.x + shift, y: p.y });
    const a = move(axis.a);
    const b = move(axis.b);
    if (clear(a) && clear(b)) return { a, b, horizontal: axis.horizontal };
  }
  return axis;
}

function trunkHost(model: HouseModel, levelId: string): RoomElement | undefined {
  const rooms = roomsOf(model, levelId);
  const halls = rooms.filter((r) => r.roomType === "hall");
  const scored = (halls.length ? halls : rooms.filter(isConditionedRoom)).map((r) => {
    const b = polygonBounds(r.polygon);
    const long = b ? Math.max(b.max.x - b.min.x, b.max.y - b.min.y) : 0;
    return { r, long };
  });
  scored.sort((a, b) => b.long - a.long);
  return scored[0]?.r;
}

export function planDucts(
  model: HouseModel,
  levelId: string,
  equipmentId: string,
): HvacDuctElement[] {
  const plant = hvacEquipmentOf(model).find((e) => e.id === equipmentId);
  if (!plant) return [];
  const registers = hvacRegistersOf(model, levelId);
  const supplies = registers.filter(isSupplyRegister);
  const returns = registers.filter(isReturnRegister);
  if (supplies.length === 0 && returns.length === 0) return [];

  const host = trunkHost(model, levelId);
  const hostAxis = host
    ? roomLongAxis(host)
    : { a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, horizontal: true };
  const elevationMm = ductElevationMm(model, levelId);
  const supplyCfm = supplies.reduce((s, r) => s + r.cfmDesign, 0);
  const returnCfm = returns.reduce((s, r) => s + r.cfmDesign, 0) || supplyCfm;
  const out: HvacDuctElement[] = [];
  // Ducts already laid in this pass, so the next one keeps clear of them.
  const planned = (): CavityRun[] =>
    out.map((d) => ({ id: d.id, points: d.points, halfWidthMm: ductWidthMm(d) / 2 }));

  const trunkId = createId("hvac_duct");
  const trunkDia = roundDuctDiameterMm(supplyCfm);
  // Under a floor, a trunk too deep for the joists goes flat and wide instead.
  const flatSize = (cfm: number, depthMm: number): [number, number] | undefined =>
    ductNeedsBulkhead(tradeContext(model, levelId, "duct", depthMm))
      ? lowProfileDuctSizeMm(cfm, FRAMING_DEPTH_MM - 50)
      : undefined;
  const trunkFlat = flatSize(supplyCfm, trunkDia);
  const axis = host ? clearOfStructure(model, host, hostAxis, (trunkFlat?.[0] ?? trunkDia) / 2) : hostAxis;
  const start = plant.levelId === levelId ? devicePosition(plant, model) : axis.a;
  // Through heated ceilings, around stair openings and structure, over the hall where it can be boxed in.
  const trunkPoints =
    routeServiceThrough(
      model,
      levelId,
      "duct",
      nearFirst(start, axis.a, axis.b),
      trunkFlat ? { depthMm: trunkFlat[1], widthMm: trunkFlat[0] } : { depthMm: trunkDia },
    ) ?? lShape(start, axis.a, axis.horizontal).concat(axis.b);
  // Deduplicate consecutive points
  const compact: Point2[] = [];
  for (const p of trunkPoints) {
    const last = compact[compact.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 30) compact.push(p);
  }
  out.push({
    id: trunkId,
    kind: "hvac.duct",
    systemId: "hvac",
    levelId,
    name: "Supply trunk",
    points: compact.length >= 2 ? compact : [axis.a, axis.b],
    ductType: "supply-trunk",
    ...(trunkFlat ? { shape: "rectangular" as const, sizeMm: trunkFlat } : { shape: "round" as const }),
    diameterMm: trunkDia,
    material: "sheet-metal",
    elevationMm,
    fromId: equipmentId,
    tags: ["auto"],
  });

  const trunkLine = out[0]!.points;
  for (const reg of supplies) {
    const attach = closestOnPolyline(trunkLine, reg.position);
    const dia = roundDuctDiameterMm(reg.cfmDesign);
    const pts =
      routeService(model, levelId, "duct", attach, reg.position, { depthMm: dia, alsoAvoid: planned() }) ??
      lShape(attach, reg.position, axis.horizontal);
    // A register sitting on the trunk taps it directly: no branch to draw.
    // (Without this, tiny plan edits collapse a branch to zero length and
    // downstream exporters must guess whether to write it.)
    if (polylineLength(pts) < 60) continue;
    const flex = polylineLength(pts) < 6000;
    out.push({
      id: createId("hvac_duct"),
      kind: "hvac.duct",
      systemId: "hvac",
      levelId,
      name: `Branch to ${reg.name ?? "register"}`,
      points: pts,
      ductType: "supply-branch",
      shape: "round",
      diameterMm: dia,
      material: flex ? "flex" : "sheet-metal",
      elevationMm,
      fromId: trunkId,
      toId: reg.id,
      tags: ["auto"],
    });
  }

  if (returns.length > 0) {
    const retTrunkId = createId("hvac_duct");
    const retStart = plant.levelId === levelId ? devicePosition(plant, model) : axis.b;
    // The trunk runs to the nearest grille; the others branch off it.
    const byReach = [...returns].sort(
      (p, q) => Math.hypot(p.position.x - retStart.x, p.position.y - retStart.y) - Math.hypot(q.position.x - retStart.x, q.position.y - retStart.y),
    );
    const retHost = byReach[0]!.position;
    const retDia = roundDuctDiameterMm(returnCfm);
    const standard = rectangularDuctSizeMm(returnCfm);
    const [rw, rh] = flatSize(returnCfm, standard[1]) ?? standard;
    const retPts =
      routeService(model, levelId, "duct", retStart, retHost, { depthMm: rh, widthMm: rw, alsoAvoid: planned() }) ??
      lShape(retStart, retHost, !axis.horizontal);
    out.push({
      id: retTrunkId,
      kind: "hvac.duct",
      systemId: "hvac",
      levelId,
      name: "Return trunk",
      points: retPts.length >= 2 ? retPts : [retStart, retHost],
      ductType: "return",
      shape: "rectangular",
      sizeMm: [rw, rh],
      diameterMm: retDia,
      material: "sheet-metal",
      elevationMm,
      toId: equipmentId,
      tags: ["auto"],
    });
    for (const reg of byReach.slice(1)) {
      const attach = closestOnPolyline(out.find((d) => d.id === retTrunkId)!.points, reg.position);
      const standardSize = rectangularDuctSizeMm(reg.cfmDesign);
      const size = flatSize(reg.cfmDesign, standardSize[1]) ?? standardSize;
      const pts =
        routeService(model, levelId, "duct", reg.position, attach, {
          depthMm: size[1],
          widthMm: size[0],
          alsoAvoid: planned(),
        }) ??
        lShape(reg.position, attach, axis.horizontal);
      out.push({
        id: createId("hvac_duct"),
        kind: "hvac.duct",
        systemId: "hvac",
        levelId,
        name: `Return from ${reg.name ?? "register"}`,
        points: pts,
        ductType: "return",
        shape: "rectangular",
        sizeMm: size,
        diameterMm: roundDuctDiameterMm(reg.cfmDesign),
        material: "sheet-metal",
        elevationMm,
        fromId: reg.id,
        toId: retTrunkId,
        tags: ["auto"],
      });
    }
    const first = out.find((d) => d.id === retTrunkId);
    if (first && byReach[0]) first.fromId = byReach[0].id;
  }

  return out;
}

export function autoDuct(model: HouseModel, levelId: string, equipmentId: string): Command[] {
  return batch(planDucts(model, levelId, equipmentId));
}

export function planZones(model: HouseModel): HvacZoneElement[] {
  const existing = Object.values(model.elements).filter((el) => el.kind === "hvac.zone");
  if (existing.length > 0) return [];
  const plant = findPlantEquipment(model);
  const zone = (levelId: string, name: string, roomIds: string[]): HvacZoneElement => ({
    id: createId("hvac_zone"),
    kind: "hvac.zone",
    systemId: "hvac",
    levelId,
    name,
    roomIds,
    equipmentId: plant?.id,
    tags: ["auto"],
  });
  const out: HvacZoneElement[] = [];
  for (const level of [...model.levels].sort((a, b) => a.order - b.order)) {
    const rooms = roomsOf(model, level.id).filter(isConditionedRoom);
    if (rooms.length === 0) continue;
    const master = rooms
      .filter((r) => r.roomType === "bedroom" && roomAreaM2(r) >= MASTER_SUITE_M2)
      .sort((a, b) => roomAreaM2(b) - roomAreaM2(a))[0];
    const rest = master ? rooms.filter((r) => r.id !== master.id) : rooms;
    if (master && rest.length > 0) {
      out.push(zone(level.id, "Primary suite", [master.id]));
      out.push(zone(level.id, `${level.name} zone`, rest.map((r) => r.id)));
    } else {
      out.push(zone(level.id, `${level.name} zone`, rooms.map((r) => r.id)));
    }
  }
  return out;
}

export function autoZone(model: HouseModel): Command[] {
  return batch(planZones(model));
}

export function resolveRoomId(model: HouseModel, position: Point2, levelId: string, explicit?: string): string | undefined {
  if (explicit && model.elements[explicit]) return explicit;
  return containingRoom(model, position, levelId)?.id;
}
