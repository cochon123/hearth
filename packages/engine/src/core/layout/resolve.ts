import { pointInPolygon, distanceToPolygonBoundary } from "../geometry/polygons";
import { midpoint } from "../geometry/points";
import type { HouseElement } from "../model/elements";
import { isRoom, isRoof, isWall } from "../model/guards";
import { forEachGeometryPoint } from "../model/geometry-fields";
import { elementsOnLevel, hostedOn, modelBounds } from "../model/queries";
import type { HouseModel } from "../model/types";
import type { LayoutMember, LayoutSourceInput, ResolvedLayout } from "./types";

const WALL_TOUCH_MM = 80;

export interface ResolveFallback {
  selection: string[];
  activeLevelId: string;
}

type ResolveResult =
  | { ok: true; layout: ResolvedLayout }
  | { ok: false; error: string };

function asMember(el: HouseElement): LayoutMember {
  return { id: el.id, kind: el.kind, name: el.name, levelId: el.levelId };
}

function wallTouchesRoom(wall: HouseElement, room: HouseElement): boolean {
  if (!isWall(wall) || !isRoom(room)) return false;
  const poly = room.polygon;
  if (poly.length < 3) return false;
  if (pointInPolygon(wall.a, poly) || pointInPolygon(wall.b, poly)) return true;
  const mid = midpoint(wall.a, wall.b);
  if (pointInPolygon(mid, poly)) return true;
  return distanceToPolygonBoundary(mid, poly) <= Math.max(wall.thicknessMm, WALL_TOUCH_MM);
}

function geometryInRoom(el: HouseElement, room: HouseElement, model: HouseModel): boolean {
  if (!isRoom(room) || room.polygon.length < 3) return false;
  let inside = false;
  forEachGeometryPoint(el, model, (x, y) => {
    if (pointInPolygon({ x, y }, room.polygon)) inside = true;
  });
  return inside;
}

function expandFromSeed(model: HouseModel, seedIds: string[], includeRoof: boolean): string[] {
  const ids = new Set<string>();
  const queue = [...seedIds];
  for (const id of queue) {
    if (!model.elements[id]) continue;
    ids.add(id);
  }

  const rooms = [...ids].map((id) => model.elements[id]).filter((el): el is HouseElement => Boolean(el) && isRoom(el));
  const seedRooms = new Set(rooms.map((room) => room.id));
  if (rooms.length > 0) {
    for (const el of Object.values(model.elements)) {
      if (ids.has(el.id)) continue;
      if (isRoof(el) && !includeRoof) continue;
      if (isRoom(el) && !seedRooms.has(el.id)) continue;
      if (isWall(el) && rooms.some((room) => room.levelId === el.levelId && wallTouchesRoom(el, room))) {
        ids.add(el.id);
        continue;
      }
      if (rooms.some((room) => room.levelId === el.levelId && geometryInRoom(el, room, model))) ids.add(el.id);
    }
  }

  let grew = true;
  while (grew) {
    grew = false;
    for (const id of [...ids]) {
      for (const child of hostedOn(model, id)) {
        if (ids.has(child.id)) continue;
        if (isRoof(child) && !includeRoof) continue;
        ids.add(child.id);
        grew = true;
      }
    }
    for (const el of Object.values(model.elements)) {
      if (ids.has(el.id)) continue;
      if (isRoof(el) && !includeRoof) continue;
      const rec = el as HouseElement & { wallId?: string; circuitId?: string };
      if (typeof rec.wallId === "string" && ids.has(rec.wallId)) {
        ids.add(el.id);
        grew = true;
        continue;
      }
      if (el.kind === "electrical.circuit") continue;
      if (typeof rec.circuitId === "string" && ids.has(rec.circuitId)) {
        ids.add(el.id);
        grew = true;
      }
    }
  }

  // Circuits referenced by members come along; panels do not unless already seeded.
  for (const el of Object.values(model.elements)) {
    if (el.kind !== "electrical.circuit") continue;
    if (ids.has(el.id)) continue;
    const referenced = Object.values(model.elements).some((other) => {
      if (!ids.has(other.id)) return false;
      const rec = other as HouseElement & { circuitId?: string };
      return rec.circuitId === el.id;
    });
    if (referenced) ids.add(el.id);
  }

  return [...ids];
}

function inferKind(input: LayoutSourceInput, fallback: ResolveFallback): LayoutSourceInput["kind"] {
  if (input.kind) return input.kind;
  if (input.elementIds && input.elementIds.length > 0) return "elements";
  if (input.roomIds && input.roomIds.length > 0) return "rooms";
  if (input.levelId) return "level";
  if (fallback.selection.length > 0) return "selection";
  return "level";
}

export function resolveLayout(
  model: HouseModel,
  input: LayoutSourceInput,
  fallback: ResolveFallback,
): ResolveResult {
  const kind = inferKind(input, fallback);
  let seed: string[] = [];
  let levelId = input.levelId;
  const roomIds = input.roomIds;
  const elementIds = input.elementIds;
  let includeRoof = kind === "level";

  if (kind === "elements") {
    seed = (elementIds ?? []).filter((id) => Boolean(model.elements[id]));
    if (seed.length === 0) return { ok: false, error: "Nothing in that layout to place." };
  } else if (kind === "rooms") {
    seed = (roomIds ?? []).filter((id) => {
      const el = model.elements[id];
      return Boolean(el && isRoom(el));
    });
    if (seed.length === 0) return { ok: false, error: "Name the rooms you want to place." };
  } else if (kind === "selection") {
    seed = fallback.selection.filter((id) => Boolean(model.elements[id]));
    if (seed.length === 0) return { ok: false, error: "Select the pieces you want to place first." };
    includeRoof = seed.some((id) => model.elements[id] && isRoof(model.elements[id]!));
  } else {
    const id = levelId ?? fallback.activeLevelId;
    const level = model.levels.find((item) => item.id === id);
    if (!level) return { ok: false, error: "I could not find that storey." };
    levelId = level.id;
    seed = elementsOnLevel(model, level.id).map((el) => el.id);
    if (seed.length === 0) {
      return {
        ok: false,
        error: "That storey is empty: a layout repeats rooms that already exist. Draw the first rooms with walls and rooms, then repeat them.",
      };
    }
    includeRoof = true;
  }

  const memberIds = expandFromSeed(model, seed, includeRoof);
  if (memberIds.length === 0) return { ok: false, error: "Nothing in that layout to place." };

  const members = memberIds
    .map((id) => model.elements[id])
    .filter((el): el is HouseElement => Boolean(el))
    .map(asMember);

  const bounds = modelBounds(
    {
      ...model,
      elements: Object.fromEntries(memberIds.map((id) => [id, model.elements[id]!])),
    },
    undefined,
  ) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };

  return {
    ok: true,
    layout: {
      memberIds,
      members,
      bounds,
      source: { kind: kind ?? "level", levelId, roomIds, elementIds },
    },
  };
}
