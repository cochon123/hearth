import type { Point2 } from "@/core/geometry/points";
import { pointInPolygon } from "@/core/geometry/polygons";
import { projectPointOnSegment } from "@/core/geometry/segments";
import { resolvedEnvelope } from "@/core/envelope";
import { ROOM_TYPE_LABELS, type RoomType } from "@/core/model/defaults";
import type { HouseElement, RoomElement, WallElement } from "@/core/model/elements";
import { isRoof, isRoom, isWall } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";
import type { FinishMaterialId } from "./catalog";
import {
  BACKSPLASH_REACH_MM,
  CEILING_WHITE,
  SHOWER_FACE_REACH_MM,
  defaultFloorMaterial,
  furnishingFinishRoles,
  isWetRoom,
  objectFinishDefault,
  type ObjectFinish,
} from "./defaults";
import { isFinish } from "./elements";
import { finishHostKind, objectTypeKey } from "./hosts";
import type {
  FinishElement,
  FinishResolver,
  FinishStack,
  FinishSurface,
  ResolvedFinish,
  WallSide,
} from "./types";
import {
  clipLayers,
  colorOf,
  defaultCeilingMaterial,
  defaultRoofMaterial,
  envelopeWallBand,
  full,
  nearFace,
  roomOnFace,
  wallDefaultBands,
  wallFaceSpansIn,
  type BandDraft,
} from "./finish-core";

export { furnishingFinishRoles };

interface Indexed {
  model: HouseModel;
  chosen: Map<string, FinishElement>;
  roomsByLevel: Map<string, RoomElement[]>;
  faceRoom: Map<string, string | null>;
  showers: { levelId: string; x: number; y: number }[];
  splash: { levelId: string; x: number; y: number }[];
  cache: Map<string, FinishStack>;
}

/**
 * Resolves every surface from chosen finishes, then the room, then the
 * envelope, then Hearth's pick for the room type. Lookup maps are built
 * once per model; `surface` is cached because the view asks thousands of times.
 */
export function createFinishResolver(model: HouseModel): FinishResolver & Required<Pick<FinishResolver, "wallSegments">> {
  const indexed = indexModel(model);
  const spans = new Map<string, ReturnType<NonNullable<FinishResolver["wallSegments"]>>>();
  const wallSegments: NonNullable<FinishResolver["wallSegments"]> = (wallId, side) => {
    const key = faceKey(wallId, side);
    const cached = spans.get(key);
    if (cached) return cached;
    const wall = model.elements[wallId];
    if (!wall || !isWall(wall)) return [];
    const result = wallFaceSpans(model, wall, side).map(span => ({ ...span, stack: resolveWallFace(indexed, wall, side, span.roomId) }));
    spans.set(key, result);
    return result;
  };
  return {
    surface(hostId: string, surface: FinishSurface, at?: Point2): FinishStack {
      const wall = model.elements[hostId];
      if (at && wall && isWall(wall) && (surface === "left" || surface === "right")) {
        const segments = wallSegments(hostId, surface);
        const offset = Math.max(0, Math.min(segments.at(-1)?.toMm ?? 0, projectPointOnSegment(at, wall.a, wall.b).offsetMm));
        const hit = segments.find(span => offset >= span.fromMm && offset <= span.toMm);
        if (hit) return hit.stack;
      }
      const key = `${hostId}\0${surface}`;
      const hit = indexed.cache.get(key);
      if (hit) return hit;
      const stack = resolveSurface(indexed, hostId, surface);
      indexed.cache.set(key, stack);
      return stack;
    },
    wallSegments,
  };
}

/** The room a wall face looks into, or null when that side is open or outside. */
export function resolveWallFaceRoom(model: HouseModel, wallId: string, side: WallSide, at?: Point2): string | null {
  const wall = model.elements[wallId];
  if (!wall || !isWall(wall)) return null;
  const rooms = roomsOnLevel(model, wall.levelId);
  if (at) {
    const spans = wallFaceSpans(model, wall, side);
    const offset = Math.max(0, Math.min(spans.at(-1)?.toMm ?? 0, projectPointOnSegment(at, wall.a, wall.b).offsetMm));
    return spans.find(span => offset >= span.fromMm && offset <= span.toMm)?.roomId ?? null;
  }
  return roomOnFace(rooms, wall, side)?.id ?? null;
}

/** "faces the Kitchen" or "outside". */
export function wallFaceLabel(model: HouseModel, wallId: string, side: WallSide): string {
  const roomId = resolveWallFaceRoom(model, wallId, side);
  if (!roomId) return "outside";
  const room = model.elements[roomId];
  if (!room || !isRoom(room)) return "outside";
  const name = room.name?.trim() || ROOM_TYPE_LABELS[room.roomType];
  return `faces the ${name}`;
}

function indexModel(model: HouseModel): Indexed {
  const chosen = new Map<string, FinishElement>();
  const roomsByLevel = new Map<string, RoomElement[]>();
  const walls: WallElement[] = [];
  const showers: { levelId: string; x: number; y: number }[] = [];
  const splash: { levelId: string; x: number; y: number }[] = [];

  for (const el of Object.values(model.elements)) {
    if (isFinish(el)) {
      chosen.set(`${el.hostId}:${el.surface}`, el);
      continue;
    }
    if (isRoom(el)) {
      const list = roomsByLevel.get(el.levelId);
      if (list) list.push(el);
      else roomsByLevel.set(el.levelId, [el]);
      continue;
    }
    if (isWall(el)) {
      walls.push(el);
      continue;
    }
    if (el.kind === "plumbing.fixture") {
      const fixture = el as HouseElement & { fixtureType?: string; position?: { x: number; y: number } };
      if (!fixture.position) continue;
      if (fixture.fixtureType === "shower" || fixture.fixtureType === "bathtub") {
        showers.push({ levelId: el.levelId, x: fixture.position.x, y: fixture.position.y });
      }
      if (fixture.fixtureType === "kitchen-sink") {
        splash.push({ levelId: el.levelId, x: fixture.position.x, y: fixture.position.y });
      }
      continue;
    }
    if (el.kind === "furnishings.object") {
      const piece = el as HouseElement & { objectType?: string; position?: { x: number; y: number } };
      if (!piece.position) continue;
      if (piece.objectType === "base-cabinet" || piece.objectType === "range") {
        splash.push({ levelId: el.levelId, x: piece.position.x, y: piece.position.y });
      }
    }
  }

  const faceRoom = new Map<string, string | null>();
  for (const wall of walls) {
    const rooms = roomsByLevel.get(wall.levelId) ?? [];
    for (const side of ["left", "right"] as const) {
      const key = faceKey(wall.id, side);
      const room = roomOnFace(rooms, wall, side);
      faceRoom.set(key, room?.id ?? null);
    }
  }

  return { model, chosen, roomsByLevel, faceRoom, showers, splash, cache: new Map() };
}

function roomsOnLevel(model: HouseModel, levelId: string): RoomElement[] {
  const rooms: RoomElement[] = [];
  for (const el of Object.values(model.elements)) {
    if (isRoom(el) && el.levelId === levelId) rooms.push(el);
  }
  return rooms;
}

/** Partition a face wherever its inset line crosses a room boundary. */
export function wallFaceSpans(model: HouseModel, wall: WallElement, side: WallSide): { fromMm: number; toMm: number; roomId: string | null }[] {
  return wallFaceSpansIn(roomsOnLevel(model, wall.levelId), wall, side);
}

function faceKey(wallId: string, side: WallSide): string {
  return `${wallId}:${side}`;
}

function resolveSurface(indexed: Indexed, hostId: string, surface: FinishSurface): FinishStack {
  const host = indexed.model.elements[hostId];
  if (!host) return [full("paint-matte", "default")];
  const kind = finishHostKind(host);
  if (kind === "wall" && (surface === "left" || surface === "right") && isWall(host)) {
    return resolveWallFace(indexed, host, surface);
  }
  if (kind === "room" && isRoom(host)) return resolveRoom(indexed, host, surface);
  if (kind === "door" && (surface === "leaf" || surface === "frame")) return resolveDoor(indexed, host, surface);
  if (kind === "window" && surface === "frame") return resolveWindow(indexed, hostId);
  if (kind === "roof" && surface === "covering" && isRoof(host)) return resolveRoof(indexed, host);
  if (kind === "object" && (surface === "body" || surface === "accent")) return resolveObject(indexed, host, surface);
  const chosen = indexed.chosen.get(`${hostId}:${surface}`);
  if (chosen) return [fromElement(chosen)];
  return [full(fallbackMaterial(surface), "default")];
}

function resolveWallFace(indexed: Indexed, wall: WallElement, side: WallSide, roomId = indexed.faceRoom.get(faceKey(wall.id, side)) ?? null): FinishStack {
  const room = roomId ? (indexed.model.elements[roomId] as RoomElement | undefined) : undefined;
  const layers: BandDraft[][] = [];
  const faceChosen = indexed.chosen.get(`${wall.id}:${side}`);
  if (faceChosen) layers.push([fromElement(faceChosen)]);
  if (room) {
    const wallsChosen = indexed.chosen.get(`${room.id}:walls`);
    if (wallsChosen) layers.push([{ ...fromElement(wallsChosen), source: "room" }]);
  }
  if (!room && wall.wallRole === "external") layers.push([envelopeWall(indexed.model)]);
  else {
    const inRoom = (point: Point2) => !room || pointInPolygon(point, room.polygon);
    layers.push(wallDefaultBands(room?.roomType,
      nearFace(wall, side, indexed.showers.filter(inRoom), wall.levelId, SHOWER_FACE_REACH_MM),
      nearFace(wall, side, indexed.splash.filter(inRoom), wall.levelId, BACKSPLASH_REACH_MM)));
  }
  return clipLayers(layers);
}

function resolveRoom(indexed: Indexed, room: RoomElement, surface: FinishSurface): FinishStack {
  if (surface === "floor") {
    const chosen = indexed.chosen.get(`${room.id}:floor`);
    if (chosen) return [fromElement(chosen)];
    return [full(defaultFloorMaterial(room.roomType), "default")];
  }
  if (surface === "ceiling") {
    const chosen = indexed.chosen.get(`${room.id}:ceiling`);
    if (chosen) return [fromElement(chosen)];
    return [ceilingDefault(room.roomType)];
  }
  if (surface === "walls") {
    const layers: BandDraft[][] = [];
    const chosen = indexed.chosen.get(`${room.id}:walls`);
    if (chosen) layers.push([fromElement(chosen)]);
    layers.push(wallDefaultBands(room.roomType, false, false));
    return clipLayers(layers);
  }
  return [full("paint-matte", "default")];
}

function resolveDoor(indexed: Indexed, door: HouseElement, surface: "leaf" | "frame"): FinishStack {
  const chosen = indexed.chosen.get(`${door.id}:${surface}`);
  if (chosen) return [fromElement(chosen)];
  const wall = "wallId" in door && typeof door.wallId === "string" ? indexed.model.elements[door.wallId] : undefined;
  const exterior = Boolean(wall && isWall(wall) && wall.wallRole === "external");
  if (exterior) {
    return [full(surface === "leaf" ? "wood-oak" : "frame-aluminium", "default")];
  }
  return [full("paint-eggshell", "default")];
}

function resolveWindow(indexed: Indexed, hostId: string): FinishStack {
  const chosen = indexed.chosen.get(`${hostId}:frame`);
  if (chosen) return [fromElement(chosen)];
  return [full("frame-aluminium", "default")];
}

function resolveRoof(indexed: Indexed, roof: HouseElement & { roofType: string; pitchDeg: number }): FinishStack {
  const chosen = indexed.chosen.get(`${roof.id}:covering`);
  if (chosen) return [fromElement(chosen)];
  const covering = roofMaterial(indexed.model, roof);
  return [full(covering.materialId, covering.source)];
}

function resolveObject(indexed: Indexed, host: HouseElement, surface: "body" | "accent"): FinishStack {
  const chosen = indexed.chosen.get(`${host.id}:${surface}`);
  if (chosen) return [fromElement(chosen)];
  const key = objectTypeKey(host);
  const row = key ? objectFinishDefault(key) : null;
  if (!row) return [full(surface === "body" ? "lacquer" : "metal-black", "default")];
  return [fromObject(row, surface)];
}

function ceilingDefault(roomType: RoomType): BandDraft {
  return { materialId: defaultCeilingMaterial(roomType), color: CEILING_WHITE, source: "default" };
}

function envelopeWall(model: HouseModel): BandDraft {
  return envelopeWallBand(resolvedEnvelope(model).wall.layers);
}

function roofMaterial(model: HouseModel, roof: { roofType: string; pitchDeg: number }): { materialId: FinishMaterialId; source: ResolvedFinish["source"] } {
  const envelope = resolvedEnvelope(model);
  return defaultRoofMaterial({ climate: envelope.climate, roofLayers: envelope.roof.layers }, { flat: roof.roofType === "flat" || roof.pitchDeg <= 0 });
}

function fromElement(el: FinishElement): BandDraft {
  return {
    materialId: el.materialId,
    color: colorOf(el.materialId, el.color),
    ...(el.upToMm !== undefined ? { upToMm: el.upToMm } : {}),
    ...(el.rotationDeg !== undefined ? { rotationDeg: el.rotationDeg } : {}),
    source: "chosen",
    finishId: el.id,
  };
}

function fromObject(row: ObjectFinish, surface: "body" | "accent"): BandDraft {
  const materialId = surface === "body" ? row.bodyMaterialId : row.accentMaterialId;
  const color = surface === "body" ? row.bodyColor : row.accentColor;
  return full(materialId, "default", color);
}

function fallbackMaterial(surface: FinishSurface): FinishMaterialId {
  switch (surface) {
    case "floor":
      return "wood-oak";
    case "ceiling":
    case "left":
    case "right":
    case "walls":
      return "paint-matte";
    case "leaf":
      return "paint-eggshell";
    case "frame":
      return "frame-aluminium";
    case "covering":
      return "roof-shingle";
    case "body":
      return "lacquer";
    case "accent":
      return "metal-black";
    default:
      return "paint-matte";
  }
}
