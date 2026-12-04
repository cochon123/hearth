/** Facts the architecture checks read off a resolved building. Lengths here are millimetres, as today's checks speak them. */
import type { ResolvedBuilding, ResolvedRoom, StairProduct } from "@hearth/compiler";
import type { Point2 } from "@hearth/engine/src/core/geometry/points";
import { pointInPolygon } from "@hearth/engine/src/core/geometry/polygons";
import type { RoomType } from "@hearth/engine/src/core/model/defaults";
import { formatArea, formatLength, formatSize } from "@hearth/engine/src/core/geometry/units";

export const mm = (n: number): number => n / 10;
export const point = (p: { x: number; y: number }): Point2 => ({ x: mm(p.x), y: mm(p.y) });

export interface WallFact {
  id: string;
  levelId: string;
  name?: string;
  a: Point2;
  b: Point2;
  thicknessMm: number;
  heightMm: number;
  wallRole: "external" | "internal" | "partition";
}
export interface OpeningFact {
  id: string;
  kind: "door" | "window";
  levelId: string;
  name?: string;
  wallId: string;
  offsetMm: number;
  widthMm: number;
  heightMm: number;
  sillHeightMm: number;
  doorType: string;
  swing: "left" | "right";
}
export interface RoomFact {
  id: string;
  levelId: string;
  name?: string;
  roomType: RoomType;
  polygon: Point2[];
  holes: Point2[][];
  areaMm2: number;
  intent: string;
  product: ResolvedRoom;
}
export interface StoreyFact {
  id: string;
  name: string;
  elevationMm: number;
  heightMm: number;
}

const along = (axis: [{ x: number; y: number }, { x: number; y: number }], p: { x: number; y: number }): number => {
  const dx = axis[1].x - axis[0].x;
  const dy = axis[1].y - axis[0].y;
  const len = Math.hypot(dx, dy) || 1;
  return ((p.x - axis[0].x) * dx + (p.y - axis[0].y) * dy) / len;
};

export class CheckContext {
  readonly walls: WallFact[];
  readonly wallById: Map<string, WallFact>;
  readonly openings: OpeningFact[];
  readonly doors: OpeningFact[];
  readonly windows: OpeningFact[];
  readonly rooms: RoomFact[];
  readonly levels: StoreyFact[];
  readonly units: "metric" | "imperial";
  constructor(readonly building: ResolvedBuilding) {
    this.units = building.house.units === "imperial" ? "imperial" : "metric";
    this.levels = building.storeys.map((s) => ({ id: s.id, name: s.name, elevationMm: mm(s.floor), heightMm: mm(s.top - s.floor) }));
    const floorOf = new Map(building.storeys.map((s) => [s.id, s.floor]));
    const outside = new Set(building.outside);
    this.walls = building.walls.map((wall) => ({
      id: wall.wall,
      levelId: wall.storey,
      name: building.names[`walls.${wall.wall}`],
      a: point(wall.axis[0]),
      b: point(wall.axis[1]),
      thicknessMm: mm(wall.thickness),
      heightMm: mm(wall.z1 - wall.z0),
      wallRole: outside.has(wall.wall) ? "external" as const : wall.role === "wall" ? "internal" as const : "partition" as const,
    })).sort((a, b) => a.levelId.localeCompare(b.levelId) || a.id.localeCompare(b.id));
    this.wallById = new Map(this.walls.map((w) => [w.id, w]));
    this.openings = building.walls.flatMap((wall) => wall.openings.map((o) => {
      const start = Math.min(along(wall.axis, o.a), along(wall.axis, o.b));
      const end = Math.max(along(wall.axis, o.a), along(wall.axis, o.b));
      return {
        id: o.id,
        kind: o.kind,
        levelId: wall.storey,
        name: building.names[`openings.${o.id}`],
        wallId: wall.wall,
        offsetMm: mm(start),
        widthMm: mm(end - start),
        heightMm: mm(o.head - o.sill),
        sillHeightMm: mm(o.sill - (floorOf.get(wall.storey) ?? 0)),
        doorType: o.style,
        swing: o.swing,
      };
    })).sort((a, b) => a.levelId.localeCompare(b.levelId) || a.id.localeCompare(b.id));
    this.doors = this.openings.filter((o) => o.kind === "door");
    this.windows = this.openings.filter((o) => o.kind === "window");
    const labelOf = new Map(building.labels.map((l) => [l.space, l]));
    this.rooms = building.rooms.filter((r) => r.part === "own").map((r) => {
      const label = labelOf.get(r.space);
      const use = !label || label.use === "unassigned" || label.use === "outdoor" ? "other" : label.use;
      return {
        id: r.space,
        levelId: r.storey,
        name: label?.name || undefined,
        roomType: use as RoomType,
        polygon: r.ring.map(point),
        holes: r.holes.map((h) => h.map(point)),
        areaMm2: r.area2 / 200,
        intent: label?.intent ?? "room",
        product: r,
      };
    });
  }
  name(of: string, id: string): string | undefined {
    return this.building.names[`${of}.${id}`];
  }
  furnitureKind(id: string): string | undefined {
    return this.building.furniture.find((f) => f.furniture === id)?.kind;
  }
}

export const wallLengthOf = (w: WallFact): number => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
export const roomAreaMm2 = (r: RoomFact): number => r.areaMm2;
export const roomsOnLevel = (c: CheckContext, id: string): RoomFact[] => c.rooms.filter((r) => r.levelId === id);
export const levelHeightMm = (c: CheckContext, id: string): number => c.levels.find((s) => s.id === id)?.heightMm ?? 0;
export const openingCentre = (w: WallFact, o: OpeningFact): Point2 => {
  const t = wallLengthOf(w) === 0 ? 0 : (o.offsetMm + o.widthMm / 2) / wallLengthOf(w);
  return { x: w.a.x + (w.b.x - w.a.x) * t, y: w.a.y + (w.b.y - w.a.y) * t };
};
export const formatModelSize = (c: CheckContext, n: number): string => formatSize(n, c.units);
export const formatModelLength = (c: CheckContext, n: number, digits = 2): string => formatLength(n, c.units, digits);
export const formatModelArea = (c: CheckContext, n: number, digits = 1): string => formatArea(n, c.units, digits);

/** Today's ceiling: the storey height less 8 mm of finish, and never above the next floor less its 262 mm build-up. */
export function finishedCeilingForRoomMm(c: CheckContext, level: StoreyFact, room: RoomFact | null): number {
  const above = c.levels.filter((other) => other.elevationMm > level.elevationMm).sort((a, b) => a.elevationMm - b.elevationMm)[0];
  const walls = room
    ? c.walls.filter((wall) => wall.levelId === level.id && distanceToBoundary(wall, room) <= wall.thicknessMm / 2 + 250)
    : [];
  return Math.min(level.elevationMm + Math.min(level.heightMm, ...walls.map((wall) => wall.heightMm)) - 8, above ? above.elevationMm - 262 : Infinity);
}

function distanceToBoundary(wall: WallFact, room: RoomFact): number {
  const mid = { x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 };
  let best = Infinity;
  const rings = [room.polygon, ...room.holes];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((mid.x - a.x) * dx + (mid.y - a.y) * dy) / len2));
      best = Math.min(best, Math.hypot(mid.x - (a.x + dx * t), mid.y - (a.y + dy * t)));
    }
  }
  return best;
}

export function stairPlanForRoom(c: CheckContext, room: RoomFact): (Pick<StairProduct, "risers" | "fits" | "kind"> & { riserMm: number }) | null {
  const stair = c.building.stairs.find((s) => {
    if (s.lowerStorey !== room.levelId && s.upperStorey !== room.levelId) return false;
    if (s.rect.length === 0) return false;
    const at = { x: s.rect.reduce((n, p) => n + p.x, 0) / s.rect.length, y: s.rect.reduce((n, p) => n + p.y, 0) / s.rect.length };
    return pointInPolygon(point(at), room.polygon);
  });
  return stair ? { risers: stair.risers, riserMm: mm(stair.riser), fits: stair.fits, kind: stair.kind } : null;
}
