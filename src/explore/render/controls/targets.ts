import { polygonCentroid, poleOfInaccessibility, pointInPolygon, distanceToPolygonBoundary } from "@/core/geometry/polygons";
import type { Point2 } from "@/core/geometry/points";
import { midpoint } from "@/core/geometry/points";
import { segmentLength, segmentNormal } from "@/core/geometry/segments";
import type { HouseModel } from "@/core/model/types";
import type { HouseElement } from "@/core/model/elements";
import type { VisitBuilding } from "@hearth/scene";
import type { ExploreNavMode, ExploreNavTarget, PlanPoint } from "../../contracts";
import { LOOK } from "../look";
import { pitchToward, yawToward } from "./angles";
import type { WalkWorld } from "./world";
import { sampleGroundHeight } from "@hearth/scene";
import { findWalkLanding } from "./landing";

const MM = 0.001;

export interface NavPose {
  x: number;
  /** Eye height, world metres. */
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  levelId: string | null;
  mode: ExploreNavMode;
}

/**
 * Where a navigation request should leave the camera.
 * Plan points become world metres. Missing targets return null.
 */
export function resolveNavTarget(
  model: HouseModel,
  world: WalkWorld,
  target: ExploreNavTarget,
  eye: number = LOOK.walk.eye,
  currentLevelId?: string | null,
  viewer?: { x: number; z: number },
): NavPose | null {
  switch (target.kind) {
    case "entrance":
      return entrancePose(world, eye);
    case "overview":
      return overviewPose(world.visit);
    case "room":
      return roomPose(world, target.roomId, eye);
    case "element":
      return elementPose(model, world, target.elementId, eye, viewer);
    case "point":
      return pointPose(world, target.at, target.lookAt, eye, currentLevelId ?? null);
    default:
      return null;
  }
}

function entrancePose(world: WalkWorld, eye: number): NavPose | null {
  const visit = world.visit;
  const entry = world.entrance;
  if (!entry) {
    const overview = overviewPose(visit);
    if (!overview) return null;
    return { ...overview, mode: "walk", pitch: 0, y: world.groundY + eye };
  }
  const { door, centre } = entry;
  const wall = visit.walls.find((w) => w.openings.some((o) => o.id === door.id));
  if (!wall) return null;
  const rooms = world.rooms.filter((room) => room.levelId === door.levelId);
  const inside = interiorNormal(wall.a, wall.b, wall.thicknessMm, rooms, centre);
  const normal = { x: -inside.x, y: -inside.y };
  const stand = LOOK.glide.entranceStand * 1000;
  const at = {
    x: centre.x + normal.x * (wall.thicknessMm / 2 + stand),
    y: centre.y + normal.y * (wall.thicknessMm / 2 + stand),
  };
  const x = at.x * MM;
  const z = at.y * MM;
  const eyeY = sampleGroundHeight(x, z, world.groundTriangles, world.groundY) + eye;
  return {
    x,
    y: eyeY,
    z,
    yaw: yawToward(centre.x * MM - x, centre.y * MM - z),
    pitch: 0,
    levelId: null,
    mode: "walk",
  };
}

function overviewPose(visit: VisitBuilding): NavPose | null {
  const bounds = visit.bounds();
  if (!bounds) return null;
  const cx = ((bounds.minX + bounds.maxX) / 2) * MM;
  const cz = ((bounds.minY + bounds.maxY) / 2) * MM;
  const levels = visit.levels;
  const top = levels[levels.length - 1];
  const cy = ((top?.elevationMm ?? 0) + (top?.heightMm ?? 2700) * 0.35) * MM;
  const span = Math.max((bounds.maxX - bounds.minX) * MM, (bounds.maxY - bounds.minY) * MM, 6);
  const dist = span * 1.15 + 6;
  const x = cx + dist * 0.72;
  const z = cz + dist * 0.72;
  const y = cy + dist * 0.4;
  return {
    x,
    y,
    z,
    yaw: yawToward(cx - x, cz - z),
    pitch: pitchToward(cx - x, cy - y, cz - z),
    levelId: null,
    mode: "fly",
  };
}

function roomPose(world: WalkWorld, roomId: string, eye: number): NavPose | null {
  const room = world.rooms.find((item) => item.id === roomId);
  if (!room) return null;
  const level = world.levels.find((item) => item.id === room.levelId);
  const centroid = polygonCentroid(room.polygon);
  const door = mainDoor(world.visit, room.polygon, room.levelId);
  const interior = pointInPolygon(centroid, room.polygon) ? centroid : poleOfInaccessibility(room.polygon);
  let stand = interior;
  if (door) {
    const toward = {
      x: centroid.x - door.x,
      y: centroid.y - door.y,
    };
    const len = Math.hypot(toward.x, toward.y) || 1;
    const step = LOOK.glide.roomStand * 1000;
    stand = { x: door.x + (toward.x / len) * step, y: door.y + (toward.y / len) * step };
    if (!pointInPolygon(stand, room.polygon)) stand = interior;
  }
  const landing = findWalkLanding({ x: stand.x * MM, z: stand.y * MM }, world, room.levelId, room.polygon);
  if (!landing) return null;
  const { x, z } = landing;
  const y = (level?.elevationMm ?? 0) * MM + eye;
  return {
    x,
    y,
    z,
    yaw: yawToward(centroid.x * MM - x, centroid.y * MM - z),
    pitch: 0,
    levelId: room.levelId,
    mode: "walk",
  };
}

function elementPose(model: HouseModel, world: WalkWorld, elementId: string, eye: number, viewer?: { x: number; z: number }): NavPose | null {
  const visit = world.visit;
  if (visit.rooms.some((room) => room.id === elementId)) return roomPose(world, elementId, eye);
  const levelElevation = (levelId: string) => (world.levels.find((level) => level.id === levelId)?.elevationMm ?? 0) * MM;
  // a wall, or a door or window in one: the building's own
  const wall = visit.walls.find((w) => w.id === elementId);
  const opening = wall ? undefined : visit.openings.find((o) => o.id === elementId);
  const host = wall ?? (opening ? visit.walls.find((w) => w.id === opening.wallId) : undefined);
  if (host) {
    const levelId = host.levelId;
    const eyeY = levelElevation(levelId) + eye;
    const mid = opening ? midpoint(opening.a, opening.b) : midpoint(host.a, host.b);
    let normal = interiorNormal(host.a, host.b, host.thicknessMm, world.rooms.filter((room) => room.levelId === levelId), mid);
    if (viewer && (viewer.x * 1000 - mid.x) * normal.x + (viewer.z * 1000 - mid.y) * normal.y < 0) normal = { x: -normal.x, y: -normal.y };
    const dist = host.thicknessMm / 2 + LOOK.glide.elementStand * 1000;
    const at = { x: mid.x + normal.x * dist, y: mid.y + normal.y * dist };
    const landing = findWalkLanding({ x: at.x * MM, z: at.y * MM }, world, levelId);
    if (!landing) return null;
    const { x, z } = landing;
    return { x, y: eyeY, z, yaw: yawToward(mid.x * MM - x, mid.y * MM - z), pitch: 0, levelId, mode: "walk" };
  }
  // furniture and fixtures are the building's too; whatever else a person can point at (a device, a beam) is placed by the old house
  const furniture = visit.furniture.find((b) => b.id === elementId);
  const body = furniture ?? visit.fixtures.find((b) => b.id === elementId);
  const el = model.elements[elementId];
  const levelId = body?.levelId ?? el?.levelId;
  if (!levelId) return null;
  // (a piece of furniture faces along its own width, a fixture by 600 mm)
  const place = body ? { x: body.position.x, y: body.position.y, depthMm: furniture ? furniture.depthMm : 600, rotationDeg: body.rotation + (furniture ? 90 : 0) } : el ? elementAnchor(el) : null;
  if (!place) return null;
  const eyeY = levelElevation(levelId) + eye;
  const rad = (place.rotationDeg * Math.PI) / 180;
  const facing = { x: Math.cos(rad), y: Math.sin(rad) };
  const dist = place.depthMm / 2 + LOOK.glide.elementStand * 1000;
  const at = { x: place.x + facing.x * dist, y: place.y + facing.y * dist };
  const room = world.rooms.find(room => room.levelId === levelId && pointInPolygon(at, room.polygon));
  const landing = findWalkLanding({ x: at.x * MM, z: at.y * MM }, world, levelId, room?.polygon);
  if (!landing) return null;
  const { x, z } = landing;
  return {
    x,
    y: eyeY,
    z,
    yaw: yawToward(place.x * MM - x, place.y * MM - z),
    pitch: 0,
    levelId,
    mode: "walk",
  };
}

function pointPose(
  world: WalkWorld,
  at: PlanPoint,
  lookAt: PlanPoint | undefined,
  eye: number,
  currentLevelId: string | null,
): NavPose | null {
  const here = planPointWorld(world, at, eye, currentLevelId);
  if (!here) return null;
  const room = world.rooms.find(room => room.levelId === here.levelId && pointInPolygon({ x: at.x, y: at.y }, room.polygon));
  const landing = findWalkLanding(here, world, here.levelId, room?.polygon);
  if (!landing) return null;
  here.x = landing.x; here.z = landing.z;
  const there = lookAt ? planPointWorld(world, lookAt, eye, here.levelId) : null;
  const yaw = there ? yawToward(there.x - here.x, there.z - here.z) : 0;
  const pitch = there ? pitchToward(there.x - here.x, there.y - here.y, there.z - here.z) : 0;
  return { x: here.x, y: here.y, z: here.z, yaw, pitch, levelId: here.levelId, mode: "walk" };
}

function planPointWorld(
  world: WalkWorld,
  point: PlanPoint,
  eye: number,
  fallbackLevel: string | null,
): { x: number; y: number; z: number; levelId: string | null } | null {
  const levelId = point.levelId ?? fallbackLevel ?? world.groundLevelId ?? null;
  const level = levelId ? world.levels.find((item) => item.id === levelId) : undefined;
  const height = point.heightMm ?? eye * 1000;
  return {
    x: point.x * MM,
    y: ((level?.elevationMm ?? 0) + height) * MM,
    z: point.y * MM,
    levelId: level?.id ?? null,
  };
}

export function interiorNormal(a: Point2, b: Point2, thicknessMm: number, rooms: readonly { polygon: readonly Point2[] }[], at = midpoint(a, b)): Point2 {
  const n = segmentNormal(a, b);
  const mid = at;
  const reach = thicknessMm / 2 + 500;
  const plus = { x: mid.x + n.x * reach, y: mid.y + n.y * reach };
  const minus = { x: mid.x - n.x * reach, y: mid.y - n.y * reach };
  const plusIn = rooms.some((room) => pointInPolygon(plus, room.polygon));
  const minusIn = rooms.some((room) => pointInPolygon(minus, room.polygon));
  if (plusIn && !minusIn) return n;
  if (minusIn && !plusIn) return { x: -n.x, y: -n.y };
  return n;
}

function mainDoor(visit: VisitBuilding, polygon: readonly Point2[], levelId: string): Point2 | null {
  let best: { point: Point2; width: number } | null = null;
  for (const door of visit.openings) {
    if (door.kind !== "door" || door.levelId !== levelId) continue;
    const centre = midpoint(door.a, door.b);
    if (distanceToPolygonBoundary(centre, polygon) > 450) continue;
    if (!best || door.widthMm > best.width) best = { point: centre, width: door.widthMm };
  }
  return best?.point ?? null;
}

function elementAnchor(el: HouseElement): { x: number; y: number; depthMm: number; rotationDeg: number } | null {
  if (el.kind === "furnishings.object" || el.kind === "plumbing.fixture") {
    const depth = el.kind === "furnishings.object" ? el.depthMm : 600;
    return { x: el.position.x, y: el.position.y, depthMm: depth, rotationDeg: el.rotation + (el.kind === "furnishings.object" ? 90 : 0) };
  }
  if ("position" in el && el.position && typeof el.position.x === "number") {
    return { x: el.position.x, y: el.position.y, depthMm: 400, rotationDeg: 0 };
  }
  if ("a" in el && "b" in el && el.a && el.b) {
    const mid = midpoint(el.a, el.b);
    const len = segmentLength(el.a, el.b);
    return { x: mid.x, y: mid.y, depthMm: len, rotationDeg: 0 };
  }
  return null;
}
