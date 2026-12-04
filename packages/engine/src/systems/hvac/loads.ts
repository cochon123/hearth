import { isRoom, isWall, isWindow } from "@/core/model/guards";
import { CLIMATE_LABELS, CLIMATE_PRESETS, type ClimatePreset } from "@/core/model/settings";
import type { HouseModel } from "@/core/model/types";
import { resolvedEnvelope } from "@/core/envelope";
import { siteNorthDeg } from "@/core/site";
import { cfmForDiameterMm, equivalentDiameterMm } from "./flow-core";
import { openingCentre, roomsOf } from "./helpers";
import { tagsOfRoomElement } from "@/systems/services/open-air";
import {
  CLIMATE_COEFFS,
  coolingWToCfm,
  houseLoadIn,
  roomLoadIn,
  roundDuctDiameterMm,
  type ClimateCoeffs,
  type HouseLoad,
  type LoadFacts,
  type LoadRoomFact,
  type LoadWindowFact,
  type RoomLoad,
} from "./load-core";

export { cfmForDiameterMm, equivalentDiameterMm };
export { CLIMATE_LABELS, CLIMATE_PRESETS, CLIMATE_COEFFS, coolingWToCfm, roundDuctDiameterMm, type ClimatePreset, type ClimateCoeffs, type HouseLoad, type RoomLoad };

export const DEFAULT_CLIMATE: ClimatePreset = "mixed";

let lastHouseLoad:
  | {
      climate: ClimatePreset;
      levels: HouseModel["levels"];
      settings: HouseModel["settings"];
      geometry: readonly object[];
      value: HouseLoad;
    }
  | undefined;

const roomLoadsByModel = new WeakMap<HouseModel, Map<string, RoomLoad | null>>();

function loadGeometry(model: HouseModel): object[] {
  const geometry: object[] = [];
  for (const element of Object.values(model.elements)) {
    if (element.kind === "room" || element.kind === "wall" || element.kind === "window") {
      geometry.push(element);
    }
  }
  return geometry;
}

function sameGeometry(a: readonly object[], b: readonly object[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

/** What the loads are worked from, read off the house's elements. */
function loadFactsOf(model: HouseModel, climate: ClimatePreset): LoadFacts {
  const env = resolvedEnvelope(model);
  const levels = [...model.levels].sort((a, b) => a.elevationMm - b.elevationMm);
  const rooms: LoadRoomFact[] = roomsOf(model).map((r) => ({ id: r.id, name: r.name, roomType: r.roomType, levelId: r.levelId, polygon: r.polygon, tags: tagsOfRoomElement(r) }));
  const windows: LoadWindowFact[] = [];
  for (const el of Object.values(model.elements)) {
    if (!isWindow(el)) continue;
    const wall = model.elements[el.wallId];
    if (!wall || !isWall(wall)) continue;
    windows.push({ levelId: el.levelId, wallA: wall.a, wallB: wall.b, centre: openingCentre(wall, el), widthMm: el.widthMm, heightMm: el.heightMm });
  }
  return { climate, u: env.u, northDeg: siteNorthDeg(model.settings?.site), levels: levels.map((l) => ({ id: l.id, heightMm: l.heightMm })), rooms, windows };
}

export function rectangularDuctSizeMm(cfm: number): [number, number] {
  const d = roundDuctDiameterMm(cfm);
  const snap = (n: number) => Math.max(100, Math.round(n / 25) * 25);
  return [snap(d * 1.45), snap(d * 0.75)];
}

/**
 * Flat rectangular duct no deeper than `maxHeightMm` that carries `cfm`:
 * what a trunk becomes when it has to fit between floor joists.
 */
export function lowProfileDuctSizeMm(cfm: number, maxHeightMm: number): [number, number] {
  const height = Math.max(100, Math.floor(maxHeightMm / 25) * 25);
  let width = height;
  while (width < 1200 && cfmForDiameterMm(equivalentDiameterMm(width, height)) < cfm) width += 25;
  return [width, height];
}

export function roomLoad(
  model: HouseModel,
  roomId: string,
  climate: ClimatePreset = DEFAULT_CLIMATE,
): RoomLoad | null {
  let cached = roomLoadsByModel.get(model);
  if (!cached) {
    cached = new Map();
    roomLoadsByModel.set(model, cached);
  }
  const cacheKey = `${climate}:${roomId}`;
  if (cached.has(cacheKey)) return cached.get(cacheKey) ?? null;
  const el = model.elements[roomId];
  if (!el || !isRoom(el)) {
    cached.set(cacheKey, null);
    return null;
  }
  const facts = loadFactsOf(model, climate);
  const room = facts.rooms.find((r) => r.id === roomId)!;
  const value = roomLoadIn(facts, room, facts.rooms.filter((r) => r.levelId === room.levelId), facts.windows);
  cached.set(cacheKey, value);
  return value;
}

export function houseLoad(model: HouseModel, climate: ClimatePreset = DEFAULT_CLIMATE): HouseLoad {
  const geometry = loadGeometry(model);
  if (
    lastHouseLoad &&
    lastHouseLoad.climate === climate &&
    lastHouseLoad.levels === model.levels &&
    lastHouseLoad.settings === model.settings &&
    sameGeometry(lastHouseLoad.geometry, geometry)
  ) {
    return lastHouseLoad.value;
  }
  const value = houseLoadIn(loadFactsOf(model, climate));
  let roomCache = roomLoadsByModel.get(model);
  if (!roomCache) {
    roomCache = new Map();
    roomLoadsByModel.set(model, roomCache);
  }
  for (const load of value.rooms) roomCache.set(`${climate}:${load.roomId}`, load);
  lastHouseLoad = { climate, levels: model.levels, settings: model.settings, geometry, value };
  return value;
}

export function designCfmForRoom(
  model: HouseModel,
  roomId: string,
  climate: ClimatePreset = DEFAULT_CLIMATE,
): number {
  return roomLoad(model, roomId, climate)?.cfm ?? 0;
}
