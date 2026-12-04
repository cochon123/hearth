import type { Point2 } from "@/core/geometry/points";
import { OPEN_TO_SKY_TAG, tagsOfRoomElement } from "./open-air";
import { distanceToPolygonBoundary, pointInPolygon, polygonBounds } from "@/core/geometry/polygons";
import { distanceToSegment } from "@/core/geometry/segments";
import { isBeam, isPost, isRoom, isWall } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";

/** The walls, rooms and structure a service run is judged against, as plain facts (the house's elements and the compiled building both fit). */
export interface SpaceWall {
  id: string;
  a: Point2;
  b: Point2;
  thicknessMm: number;
  wallRole: string;
  name?: string;
}
export interface SpaceRoom {
  id: string;
  roomType: string;
  polygon: readonly Point2[];
  tags?: readonly string[];
  name?: string;
}
/** A beam (a line of some width) or a post (a point of some size, `a` = `b`). */
export interface SpaceMember {
  id: string;
  name?: string;
  post: boolean;
  a: Point2;
  b: Point2;
  widthMm: number;
}

/**
 * Where a horizontal service run lives. Cables, vents and ducts hang in the
 * ceiling framing of their storey; drains and water lines run in the floor
 * framing under it. A stair opening only cuts the framing it passes through.
 */
export type ServicePlane = "ceiling" | "floor";

export type ServiceZone =
  | { kind: "wall"; wall: SpaceWall; external: boolean; beside?: SpaceRoom }
  | { kind: "room"; room: SpaceRoom; heated: boolean }
  | { kind: "opening"; room?: SpaceRoom }
  | { kind: "structure"; element: SpaceMember; post: boolean }
  | { kind: "outside"; room?: SpaceRoom };

/** Gap between a room outline and its wall that still counts as the room. */
const ROOM_GAP_MM = 150;

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface WallBand {
  wall: SpaceWall;
  half: number;
  box: Box;
}

interface RoomArea {
  room: SpaceRoom;
  box: Box;
}

interface Member {
  element: SpaceMember;
  post: boolean;
  a: Point2;
  b: Point2;
  half: number;
  box: Box;
}

function memberOf(element: SpaceMember): Member {
  const half = element.widthMm / 2;
  return { element, post: element.post, a: element.a, b: element.b, half, box: boxOf([element.a, element.b], half) };
}

export interface ServiceSpaceInput {
  levelId: string;
  walls: readonly SpaceWall[];
  rooms: readonly SpaceRoom[];
  /** Beams and posts of this storey: they stand in its ceiling framing. */
  ceilingStructure?: readonly SpaceMember[];
  /** Beams and posts of the storey below: they stand in this storey's floor framing. */
  floorStructure?: readonly SpaceMember[];
  /**
   * The floor openings the framing is cut by, in each plane: the holes in the floor plate of the storey above (they cut this storey's ceiling framing) and in this storey's own floor plate (its floor
   * framing), as the compiler resolved them. Without them (the old house has no floor plate), a stair or lift room with a storey above or below is taken to be the opening.
   */
  openings?: { ceiling: readonly (readonly Point2[])[]; floor: readonly (readonly Point2[])[] };
  /** A storey above means stair rooms cut this storey's ceiling framing. */
  hasLevelAbove: boolean;
  /** A storey below means stair rooms cut this storey's floor framing. */
  hasLevelBelow: boolean;
}

function boxOf(points: readonly Point2[], pad = 0): Box {
  const b = polygonBounds(points)!;
  return { minX: b.min.x - pad, minY: b.min.y - pad, maxX: b.max.x + pad, maxY: b.max.y + pad };
}

function inBox(p: Point2, b: Box): boolean {
  return p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY;
}

/** Patios, courtyards and terraces are drawn as rooms but sit under the sky: the room says so (a tag), never its name. */
function isOpenToSky(room: SpaceRoom): boolean {
  return Boolean(room.tags?.includes(OPEN_TO_SKY_TAG));
}

/** A garage is inside the walls but outside the heated envelope. */
function isHeatedRoom(room: SpaceRoom): boolean {
  return room.roomType !== "garage" && !isOpenToSky(room);
}

/**
 * Plan of one storey as a service trade sees it: wall cavities, heated and
 * unheated rooms, floor openings (stairs, lift shafts) and open air.
 */
export class ServiceSpace {
  readonly levelId: string;
  readonly walls: WallBand[];
  readonly rooms: RoomArea[];
  readonly structure: Record<ServicePlane, Member[]>;
  readonly hasLevelAbove: boolean;
  readonly hasLevelBelow: boolean;
  readonly bounds: Box | null;
  readonly openings: ServiceSpaceInput["openings"];

  constructor(input: ServiceSpaceInput) {
    this.openings = input.openings;
    this.levelId = input.levelId;
    this.hasLevelAbove = input.hasLevelAbove;
    this.hasLevelBelow = input.hasLevelBelow;
    this.walls = input.walls
      .filter((wall) => Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) > 1)
      .map((wall) => ({ wall, half: wall.thicknessMm / 2, box: boxOf([wall.a, wall.b], wall.thicknessMm / 2) }));
    this.rooms = input.rooms.filter((room) => room.polygon.length >= 3).map((room) => ({ room, box: boxOf(room.polygon) }));
    this.structure = {
      ceiling: (input.ceilingStructure ?? []).map(memberOf),
      floor: (input.floorStructure ?? []).map(memberOf),
    };
    const all = [...this.walls.map((w) => w.box), ...this.rooms.map((r) => r.box)];
    this.bounds = all.length
      ? {
          minX: Math.min(...all.map((b) => b.minX)),
          minY: Math.min(...all.map((b) => b.minY)),
          maxX: Math.max(...all.map((b) => b.maxX)),
          maxY: Math.max(...all.map((b) => b.maxY)),
        }
      : null;
  }

  /** Without rooms there is no inside to check against yet. */
  get modelled(): boolean {
    return this.rooms.length > 0;
  }

  wallAt(p: Point2): WallBand | undefined {
    let best: WallBand | undefined;
    let bestD = Infinity;
    for (const band of this.walls) {
      if (!inBox(p, band.box)) continue;
      const d = distanceToSegment(p, band.wall.a, band.wall.b);
      if (d <= band.half + 0.5 && d < bestD) {
        best = band;
        bestD = d;
      }
    }
    return best;
  }

  roomAt(p: Point2): SpaceRoom | undefined {
    let best: SpaceRoom | undefined;
    for (const { room, box } of this.rooms) {
      if (!inBox(p, box) || !pointInPolygon(p, room.polygon)) continue;
      // Openings win over the hall drawn around them.
      if (isOpeningRoom(room, "ceiling", true, true)) return room;
      best ??= room;
    }
    if (best) return best;
    // Rooms are often drawn to the finished face, leaving a sliver before the wall.
    let bestD = ROOM_GAP_MM;
    for (const { room, box } of this.rooms) {
      if (!inBox(p, { minX: box.minX - ROOM_GAP_MM, minY: box.minY - ROOM_GAP_MM, maxX: box.maxX + ROOM_GAP_MM, maxY: box.maxY + ROOM_GAP_MM })) continue;
      const d = distanceToPolygonBoundary(p, room.polygon);
      if (d <= bestD) {
        best = room;
        bestD = d;
      }
    }
    return best;
  }

  /** Beam or post at `p`, grown by `padMm` so a wide run keeps its edge clear. */
  memberAt(p: Point2, plane: ServicePlane, padMm = 0): Member | undefined {
    let hit: Member | undefined;
    for (const member of this.structure[plane]) {
      if (
        p.x < member.box.minX - padMm ||
        p.x > member.box.maxX + padMm ||
        p.y < member.box.minY - padMm ||
        p.y > member.box.maxY + padMm ||
        distanceToSegment(p, member.a, member.b) > member.half + padMm
      ) {
        continue;
      }
      // A post under a beam is the one nothing may pass.
      if (member.post) return member;
      hit ??= member;
    }
    return hit;
  }

  classify(p: Point2, plane: ServicePlane, padMm = 0): ServiceZone {
    const member = this.memberAt(p, plane, padMm);
    if (member) return { kind: "structure", element: member.element, post: member.post };
    return this.classifyShell(p, plane);
  }

  /** Walls, rooms, openings and open air, leaving structure out. */
  classifyShell(p: Point2, plane: ServicePlane): ServiceZone {
    const band = this.wallAt(p);
    if (band) {
      return { kind: "wall", wall: band.wall, external: band.wall.wallRole === "external", beside: this.roomAt(p) };
    }
    const room = this.roomAt(p);
    if (this.openings && this.openings[plane].some((ring) => pointInPolygon(p, ring as Point2[]))) return { kind: "opening", room };
    if (!room) return { kind: "outside" };
    if (isOpenToSky(room)) return { kind: "outside", room };
    if (!this.openings && isOpeningRoom(room, plane, this.hasLevelAbove, this.hasLevelBelow)) return { kind: "opening", room };
    return { kind: "room", room, heated: isHeatedRoom(room) };
  }
}

function isOpeningRoom(room: SpaceRoom, plane: ServicePlane, above: boolean, below: boolean): boolean {
  if (room.roomType === "elevator") return true;
  if (room.roomType !== "stair") return false;
  return plane === "ceiling" ? above : below;
}

const spaces = new WeakMap<HouseModel, Map<string, ServiceSpace>>();

/**
 * Pipes and cables are added one command at a time, each making a new model
 * with the same walls and rooms. Keying on the architecture itself lets every
 * one of those revisions share one storey map (and the routing grid built on it).
 */
const objectIds = new WeakMap<object, number>();
let nextObjectId = 1;
function objectId(obj: object): number {
  let id = objectIds.get(obj);
  if (id === undefined) {
    id = nextObjectId++;
    objectIds.set(obj, id);
  }
  return id;
}
const bySignature = new Map<string, ServiceSpace>();
const SIGNATURE_CACHE = 32;

export function serviceSpace(model: HouseModel, levelId: string): ServiceSpace {
  let byLevel = spaces.get(model);
  if (!byLevel) {
    byLevel = new Map();
    spaces.set(model, byLevel);
  }
  const cached = byLevel.get(levelId);
  if (cached) return cached;
  const ordered = [...model.levels].sort((a, b) => a.order - b.order);
  const index = ordered.findIndex((level) => level.id === levelId);
  const belowId = index > 0 ? ordered[index - 1]!.id : undefined;
  const walls: SpaceWall[] = [];
  const rooms: SpaceRoom[] = [];
  const ceilingStructure: SpaceMember[] = [];
  const floorStructure: SpaceMember[] = [];
  const ids: number[] = [];
  for (const el of Object.values(model.elements)) {
    if (isBeam(el) || isPost(el)) {
      const member: SpaceMember = isPost(el)
        ? { id: el.id, name: el.name, post: true, a: el.position, b: el.position, widthMm: el.sizeMm }
        : { id: el.id, name: el.name, post: false, a: el.a, b: el.b, widthMm: el.widthMm };
      if (el.levelId === levelId) ceilingStructure.push(member);
      else if (el.levelId === belowId) floorStructure.push(member);
      else continue;
      ids.push(objectId(el) * (el.levelId === levelId ? 1 : -1));
      continue;
    }
    if (el.levelId !== levelId) continue;
    if (isWall(el)) walls.push(el);
    else if (isRoom(el)) rooms.push({ id: el.id, name: el.name, roomType: el.roomType, polygon: el.polygon, tags: tagsOfRoomElement(el) });
    else continue;
    ids.push(objectId(el));
  }
  const hasLevelAbove = index >= 0 && index < ordered.length - 1;
  const hasLevelBelow = index > 0;
  const signature = `${levelId}|${hasLevelAbove}|${hasLevelBelow}|${ids.join(",")}`;
  let space = bySignature.get(signature);
  if (!space) {
    space = new ServiceSpace({ levelId, walls, rooms, ceilingStructure, floorStructure, hasLevelAbove, hasLevelBelow });
    bySignature.set(signature, space);
    if (bySignature.size > SIGNATURE_CACHE) bySignature.delete(bySignature.keys().next().value!);
  }
  byLevel.set(levelId, space);
  return space;
}
