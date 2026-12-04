import { distanceToPolygonBoundary, pointInPolygon, polygonCentroid, poleOfInaccessibility } from "@/core/geometry/polygons";
import type { Point2 } from "@/core/geometry/points";
import { midpoint } from "@/core/geometry/points";
import { distanceToSegment, pointAlongSegment } from "@/core/geometry/segments";
import { isDoor, isRoom, isWall, isWindow } from "@/core/model/guards";
import { getLevel, sortedLevels, type HouseModel } from "@/core/model/types";
import { modelBounds } from "@/core/model/queries";
import { hasLot, lotEdges } from "@/core/site/site";
import { elementsBounds } from "@/editor/canvas/agent-effects";
import type { ExploreLens, ExploreShotSubject } from "../../contracts";
import { frontEntranceDoor } from "../../build/entrance";
import { pitchToward, yawToward } from "../controls/angles";
import { sampleGroundHeight } from "@hearth/scene";
import { findWalkLanding } from "../controls/landing";
import { interiorNormal, resolveNavTarget } from "../controls/targets";
import type { WalkWorld } from "../controls/world";
import type { HouseBounds } from "../prepare";

/**
 * Where the camera stands for a picture the AI asked for. Pure: plan and walk
 * world in, a camera pose out. Pictures are framed like a photographer would:
 * rooms from a corner across the room, things square on with a little room
 * around them, the house from the street or from the air.
 */

const MM = 0.001;
/** Every picture is landscape 3:2, whatever the shape of the window. */
export const PHOTO_ASPECT = 3 / 2;
/** Vertical field of view per lens, in degrees (horizontal ≈ 84°, 65° and 44° at 3:2). */
export const LENS_FOV_DEG: Record<ExploreLens, number> = { wide: 62, normal: 46, close: 30 };
/** Interior pictures are taken a little below eye height, level, so walls stay upright. */
const CAMERA_HEIGHT_M = 1.4;
const OUTSIDE_EYE_M = 1.6;
/** How far out of a corner the camera stands, from each wall. */
const CORNER_CLEARANCE_MM = 450;
/** Air around a framed subject. */
const MARGIN = 1.12;
const MIN_HALF_WIDE_MM = 700;
const MIN_HALF_TALL_MM = 450;
/** Outside pictures stand this far inside the lot, clear of its hedges and fences. */
const LOT_INSET_MM = 1500;
/** On the street side the camera may step this far past the lot line (the pavement and the road). */
const STREET_REACH_MM = 9000;
/** Matches the yard the scenery plants around a house that has no lot drawn. */
const IMPLIED_YARD_MM = 8000;
/** Shares of the farthest spot an outside picture may stand at instead, to get in front of a tree. */
const STEP_IN = [1, 0.8, 0.65];
/** What a fully hidden house costs a spot, against at most 1 for perfect framing. */
const BLOCKED_COST = 1;
const AERIAL_ELEVATION_DEG = 32;
const AERIAL_TURN_DEG = 35;

export interface ShotPose {
  x: number;
  /** Camera height, world metres. */
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  fovDeg: number;
  levelId: string | null;
  roomId: string | null;
}

export interface FramingContext {
  model: HouseModel;
  world: WalkWorld;
  /** The built house, world metres (includes the roof). */
  bounds: HouseBounds;
  /** Whether nothing outside the house (a tree, a hedge) stands between two points. Left out: assume clear. */
  sightClear?: (from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }) => boolean;
}

/** Plan direction for a bearing: 0 is the top of the plan, 90 its right. */
export function bearingDirection(angleDeg: number): Point2 {
  const a = (angleDeg * Math.PI) / 180;
  return { x: Math.sin(a), y: -Math.cos(a) };
}

export function bearingOf(direction: Point2): number {
  const deg = (Math.atan2(direction.x, -direction.y) * 180) / Math.PI;
  return (deg + 360) % 360;
}

function angleGap(a: number, b: number): number {
  const d = Math.abs(((a - b) % 360) + 360) % 360;
  return Math.min(d, 360 - d);
}

function horizontalFovDeg(verticalDeg: number): number {
  return (2 * Math.atan(Math.tan((verticalDeg * Math.PI) / 360) * PHOTO_ASPECT) * 180) / Math.PI;
}

function tanHalf(deg: number): number {
  return Math.tan((deg * Math.PI) / 360);
}

function roomAt(world: WalkWorld, levelId: string | null, x: number, z: number): string | null {
  if (!levelId) return null;
  const plan = { x: x / MM, y: z / MM };
  return world.rooms.find((room) => room.levelId === levelId && pointInPolygon(plan, room.polygon))?.id ?? null;
}

function aimed(
  from: { x: number; y: number; z: number },
  at: { x: number; y: number; z: number },
  fovDeg: number,
  levelId: string | null,
  roomId: string | null,
): ShotPose {
  return {
    ...from,
    yaw: yawToward(at.x - from.x, at.z - from.z),
    pitch: pitchToward(at.x - from.x, at.y - from.y, at.z - from.z),
    fovDeg,
    levelId,
    roomId,
  };
}

/** Whether the straight line between two plan points stays inside the room. */
function clearSight(a: Point2, b: Point2, polygon: readonly Point2[]): boolean {
  for (let i = 1; i < 12; i += 1) {
    const t = i / 12;
    if (!pointInPolygon({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, polygon)) return false;
  }
  return true;
}

/** Floor points across the room, plan mm: what a picture of it should show. */
function floorSamples(polygon: readonly Point2[]): Point2[] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of polygon) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  const step = Math.max(200, Math.max(maxX - minX, maxY - minY) / 11);
  const samples: Point2[] = [];
  for (let x = minX + step / 2; x < maxX; x += step) {
    for (let y = minY + step / 2; y < maxY; y += step) if (pointInPolygon({ x, y }, polygon)) samples.push({ x, y });
  }
  return samples.length ? samples : [polygonCentroid(polygon)];
}

/** Share of the room's floor a camera here, looking along `direction`, would show. */
function coverage(stand: Point2, direction: Point2, halfFov: number, polygon: readonly Point2[], samples: readonly Point2[]): number {
  const cos = Math.cos(halfFov);
  let seen = 0;
  for (const q of samples) {
    const dx = q.x - stand.x;
    const dy = q.y - stand.y;
    const d = Math.hypot(dx, dy);
    // Floor right at the camera's feet is below the frame.
    if (d < 700 || (dx * direction.x + dy * direction.y) / d < cos) continue;
    if (clearSight(stand, q, polygon)) seen += 1;
  }
  return seen / samples.length;
}

/** Places a photographer would stand: just out of each corner, and in each doorway. */
function standingSpots(model: HouseModel, polygon: readonly Point2[], levelId: string): Point2[] {
  const spots: Point2[] = [];
  const n = polygon.length;
  for (let i = 0; i < n; i += 1) {
    const corner = polygon[i]!;
    const prev = polygon[(i + n - 1) % n]!;
    const next = polygon[(i + 1) % n]!;
    const toPrev = { x: prev.x - corner.x, y: prev.y - corner.y };
    const toNext = { x: next.x - corner.x, y: next.y - corner.y };
    const lp = Math.hypot(toPrev.x, toPrev.y);
    const ln = Math.hypot(toNext.x, toNext.y);
    if (lp < 1 || ln < 1) continue;
    const bisector = { x: toPrev.x / lp + toNext.x / ln, y: toPrev.y / lp + toNext.y / ln };
    const lb = Math.hypot(bisector.x, bisector.y);
    if (lb < 0.05) continue;
    // Half the corner's angle sets how far along the bisector keeps the clearance from both walls.
    const half = Math.acos(Math.min(1, Math.max(-1, (toPrev.x * bisector.x + toPrev.y * bisector.y) / (lp * lb))));
    const along = Math.min(1200, CORNER_CLEARANCE_MM / Math.max(0.2, Math.sin(half)));
    const stand = { x: corner.x + (bisector.x / lb) * along, y: corner.y + (bisector.y / lb) * along };
    // A reflex corner points its bisector out of the room: nothing to see from there.
    if (pointInPolygon(stand, polygon)) spots.push(stand);
  }
  for (const el of Object.values(model.elements)) {
    if (!isDoor(el) || el.levelId !== levelId) continue;
    const wall = model.elements[el.wallId];
    if (!wall || !isWall(wall)) continue;
    const centre = pointAlongSegment(wall.a, wall.b, el.offsetMm + el.widthMm / 2);
    if (distanceToPolygonBoundary(centre, polygon) > wall.thicknessMm) continue;
    const n2 = { x: -(wall.b.y - wall.a.y), y: wall.b.x - wall.a.x };
    const ln2 = Math.hypot(n2.x, n2.y) || 1;
    const step = wall.thicknessMm / 2 + 300;
    for (const sign of [1, -1]) {
      const stand = { x: centre.x + (n2.x / ln2) * step * sign, y: centre.y + (n2.y / ln2) * step * sign };
      if (pointInPolygon(stand, polygon)) spots.push(stand);
    }
  }
  return spots;
}

function roomShot(ctx: FramingContext, roomId: string, angleDeg: number | undefined, lens: ExploreLens): ShotPose | null {
  const room = ctx.world.rooms.find((item) => item.id === roomId);
  if (!room) return null;
  const floor = (getLevel(ctx.model, room.levelId)?.elevationMm ?? 0) * MM;
  const centroid = polygonCentroid(room.polygon);
  const middle = pointInPolygon(centroid, room.polygon) ? centroid : poleOfInaccessibility(room.polygon);
  const samples = floorSamples(room.polygon);
  const halfFov = ((horizontalFovDeg(LENS_FOV_DEG[lens]) / 2) * Math.PI) / 180;
  const aims = [middle, ...room.polygon];
  let best: { stand: Point2; aim: Point2; score: number } | null = null;
  for (const spot of standingSpots(ctx.model, room.polygon, room.levelId)) {
    const landing = findWalkLanding({ x: spot.x * MM, z: spot.y * MM }, ctx.world, room.levelId, room.polygon);
    if (!landing) continue;
    const stand = { x: landing.x / MM, y: landing.z / MM };
    // Asked for a side: spots on that side of the room win, the rest pay for the turn.
    const side = angleDeg === undefined ? 0 : angleGap(bearingOf({ x: stand.x - middle.x, y: stand.y - middle.y }), angleDeg) / 180;
    for (const aim of aims) {
      const dx = aim.x - stand.x;
      const dy = aim.y - stand.y;
      const length = Math.hypot(dx, dy);
      if (length < 500) continue;
      const score = coverage(stand, { x: dx / length, y: dy / length }, halfFov, room.polygon, samples) - side;
      if (!best || score > best.score) best = { stand, aim, score };
    }
  }
  if (best) {
    const from = { x: best.stand.x * MM, y: floor + CAMERA_HEIGHT_M, z: best.stand.y * MM };
    const reach = Math.hypot(best.aim.x * MM - from.x, best.aim.y * MM - from.z);
    // Level, a touch down: the far wall and a little of the floor.
    const at = { x: best.aim.x * MM, y: from.y - Math.max(0.15, reach * 0.06), z: best.aim.y * MM };
    return aimed(from, at, LENS_FOV_DEG[lens], room.levelId, room.id);
  }
  const fallback = resolveNavTarget(ctx.model, ctx.world, { kind: "room", roomId }, CAMERA_HEIGHT_M);
  return fallback ? { x: fallback.x, y: fallback.y, z: fallback.z, yaw: fallback.yaw, pitch: fallback.pitch, fovDeg: LENS_FOV_DEG[lens], levelId: fallback.levelId, roomId } : null;
}

interface Subject {
  /** Plan centre and half extents (mm). */
  centre: Point2;
  halfX: number;
  halfY: number;
  /** World metres. */
  bottom: number;
  top: number;
  levelId: string | null;
  /** Which way the subject faces in plan, when it has a front. */
  facing: Point2 | null;
}

function subjectOf(model: HouseModel, world: WalkWorld, elementId: string): Subject | null {
  const el = model.elements[elementId];
  if (!el) return null;
  const level = getLevel(model, el.levelId);
  const floor = level?.elevationMm ?? 0;
  const rooms = world.rooms.filter((room) => room.levelId === el.levelId);
  if (isWall(el) || isDoor(el) || isWindow(el)) {
    const wall = isWall(el) ? el : model.elements[el.wallId];
    if (!wall || !isWall(wall)) return null;
    const centre = isWall(el) ? midpoint(wall.a, wall.b) : pointAlongSegment(wall.a, wall.b, el.offsetMm + el.widthMm / 2);
    const length = isWall(el) ? Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) : el.widthMm;
    const along = { x: (wall.b.x - wall.a.x), y: (wall.b.y - wall.a.y) };
    const la = Math.hypot(along.x, along.y) || 1;
    const bottom = isWindow(el) ? el.sillHeightMm : 0;
    const height = isWall(el) ? el.heightMm : el.heightMm;
    return {
      centre,
      halfX: Math.abs(along.x / la) * length / 2 + wall.thicknessMm / 2,
      halfY: Math.abs(along.y / la) * length / 2 + wall.thicknessMm / 2,
      bottom: (floor + bottom) * MM,
      top: (floor + bottom + height) * MM,
      levelId: el.levelId,
      facing: interiorNormal(wall.a, wall.b, wall.thicknessMm, rooms, centre),
    };
  }
  const plan = elementsBounds(model, [elementId]);
  if (!plan) return null;
  const record = el as { heightMm?: unknown; elevationMm?: unknown; rotation?: unknown };
  const lift = typeof record.elevationMm === "number" ? record.elevationMm : 0;
  const height = typeof record.heightMm === "number" ? record.heightMm : level?.heightMm ?? 2700;
  const rotation = typeof record.rotation === "number" ? record.rotation : null;
  // Furniture faces along its rotation turned a quarter (the same convention walking up to it uses).
  const facing = el.kind === "furnishings.object" && rotation !== null
    ? { x: Math.cos(((rotation + 90) * Math.PI) / 180), y: Math.sin(((rotation + 90) * Math.PI) / 180) }
    : null;
  return {
    centre: { x: (plan.minX + plan.maxX) / 2, y: (plan.minY + plan.maxY) / 2 },
    halfX: Math.max(150, (plan.maxX - plan.minX) / 2),
    halfY: Math.max(150, (plan.maxY - plan.minY) / 2),
    bottom: (floor + lift) * MM,
    top: (floor + lift + height) * MM,
    levelId: el.levelId,
    facing,
  };
}

/** The camera distance (mm, from the subject's centre) that fits it, seen along `toward`. */
function fitDistanceMm(subject: Subject, toward: Point2, fovDeg: number): number {
  const across = { x: -toward.y, y: toward.x };
  // A small thing keeps some of its surroundings in the picture.
  const halfWide = Math.max(MIN_HALF_WIDE_MM, Math.abs(across.x) * subject.halfX + Math.abs(across.y) * subject.halfY);
  const halfDeep = Math.abs(toward.x) * subject.halfX + Math.abs(toward.y) * subject.halfY;
  const halfTall = Math.max(MIN_HALF_TALL_MM, ((subject.top - subject.bottom) / MM) / 2);
  const fit = Math.max(halfWide / tanHalf(horizontalFovDeg(fovDeg)), halfTall / tanHalf(fovDeg));
  return fit * MARGIN + halfDeep;
}

function elementShot(ctx: FramingContext, elementId: string, angleDeg: number | undefined, lens: ExploreLens | undefined): ShotPose | null {
  const el = ctx.model.elements[elementId];
  if (!el) return null;
  if (isRoom(el)) return roomShot(ctx, el.id, angleDeg, lens ?? "wide");
  const subject = subjectOf(ctx.model, ctx.world, elementId);
  if (!subject) return null;
  const rooms = ctx.world.rooms.filter((room) => room.levelId === subject.levelId);
  let side = subject.facing;
  if (angleDeg !== undefined) {
    const asked = bearingDirection(angleDeg);
    // Walls, doors and windows have two faces: take the one on the asked side.
    side = subject.facing && (isWall(el) || isDoor(el) || isWindow(el))
      ? (subject.facing.x * asked.x + subject.facing.y * asked.y >= 0 ? subject.facing : { x: -subject.facing.x, y: -subject.facing.y })
      : asked;
  }
  if (!side) {
    // Nothing says which side is the front: shoot from the middle of the room it stands in.
    const room = rooms.find((item) => pointInPolygon(subject.centre, item.polygon));
    const middle = room ? polygonCentroid(room.polygon) : null;
    const away = middle ? { x: middle.x - subject.centre.x, y: middle.y - subject.centre.y } : { x: 0, y: 1 };
    const length = Math.hypot(away.x, away.y);
    side = length > 1 ? { x: away.x / length, y: away.y / length } : { x: 0, y: 1 };
  }
  const toward = { x: -side.x, y: -side.y };
  const centreY = (subject.bottom + subject.top) / 2;
  const lenses: ExploreLens[] = lens ? [lens] : ["normal", "wide"];
  let best: ShotPose | null = null;
  for (const candidate of lenses) {
    const fov = LENS_FOV_DEG[candidate];
    const wanted = fitDistanceMm(subject, toward, fov);
    // Back up as far as the framing wants, stopping short where the room ends.
    for (const share of [1, 0.85, 0.7, 0.55, 0.42, 0.32]) {
      const reach = Math.max(600, wanted * share);
      const desired = { x: subject.centre.x + side.x * reach, y: subject.centre.y + side.y * reach };
      const room = rooms.find((item) => pointInPolygon(desired, item.polygon));
      if (subject.levelId && !room) continue;
      if (room && distanceToPolygonBoundary(desired, room.polygon) < 250) continue;
      const landing = findWalkLanding({ x: desired.x * MM, z: desired.y * MM }, ctx.world, subject.levelId, room?.polygon);
      if (!landing) continue;
      const floor = subject.levelId ? (getLevel(ctx.model, subject.levelId)?.elevationMm ?? 0) * MM : sampleGroundHeight(landing.x, landing.z, ctx.world.groundTriangles, ctx.world.groundY);
      const height = Math.max(floor + 0.9, Math.min(floor + CAMERA_HEIGHT_M, centreY + 0.5));
      const pose = aimed(
        { x: landing.x, y: height, z: landing.z },
        { x: subject.centre.x * MM, y: centreY, z: subject.centre.y * MM },
        fov,
        subject.levelId,
        room?.id ?? roomAt(ctx.world, subject.levelId, landing.x, landing.z),
      );
      // The normal lens is kept only when it could back up far enough to fit the subject.
      if (share >= 0.85 || candidate === lenses[lenses.length - 1]) return pose;
      best ??= pose;
      break;
    }
  }
  if (best) return best;
  const near = resolveNavTarget(ctx.model, ctx.world, { kind: "element", elementId }, CAMERA_HEIGHT_M);
  return near ? { x: near.x, y: near.y, z: near.z, yaw: near.yaw, pitch: near.pitch, fovDeg: LENS_FOV_DEG[lens ?? "wide"], levelId: near.levelId, roomId: roomAt(ctx.world, near.levelId, near.x, near.z) } : null;
}

/** The side of the house with the front door, else the bottom of the plan. */
function frontBearing(ctx: FramingContext): number {
  const door = frontEntranceDoor(ctx.model);
  const wall = door ? ctx.model.elements[door.wallId] : null;
  if (!door || !wall || !isWall(wall)) return 180;
  const centre = pointAlongSegment(wall.a, wall.b, door.offsetMm + door.widthMm / 2);
  const inside = interiorNormal(wall.a, wall.b, wall.thicknessMm, ctx.world.rooms.filter((room) => room.levelId === door.levelId), centre);
  return bearingOf({ x: -inside.x, y: -inside.y });
}

function houseCentre(bounds: HouseBounds): { x: number; y: number; z: number } {
  return { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2, z: (bounds.minZ + bounds.maxZ) / 2 };
}

interface Yard {
  outline: Point2[];
  /** The street edge: no hedge grows there, so the camera may step back onto the pavement. */
  front: { a: Point2; b: Point2 } | null;
}

/** The lot, or the yard the scenery draws around a house without one (hedges run along its sides and back). */
function yardOf(model: HouseModel): Yard | null {
  const site = model.settings?.site;
  if (hasLot(site)) {
    const street = lotEdges(site).find((edge) => edge.side === "front");
    return { outline: site.boundary, front: street ? { a: street.a, b: street.b } : null };
  }
  const plan = modelBounds(model);
  if (!plan) return null;
  const outline = [
    { x: plan.minX - IMPLIED_YARD_MM, y: plan.minY - IMPLIED_YARD_MM }, { x: plan.maxX + IMPLIED_YARD_MM, y: plan.minY - IMPLIED_YARD_MM },
    { x: plan.maxX + IMPLIED_YARD_MM, y: plan.maxY + IMPLIED_YARD_MM }, { x: plan.minX - IMPLIED_YARD_MM, y: plan.maxY + IMPLIED_YARD_MM },
  ];
  // The scenery takes the edge nearest the front door as the street.
  const door = frontEntranceDoor(model);
  const wall = door ? model.elements[door.wallId] : null;
  const at = door && wall && isWall(wall) ? pointAlongSegment(wall.a, wall.b, door.offsetMm + door.widthMm / 2) : { x: (plan.minX + plan.maxX) / 2, y: plan.maxY };
  const edges = outline.map((a, i) => ({ a, b: outline[(i + 1) % outline.length]! }));
  const front = edges.reduce((best, edge) => distanceToSegment(at, edge.a, edge.b) < distanceToSegment(at, best.a, best.b) ? edge : best);
  return { outline, front };
}

function crosses(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
  const side = (p: Point2, q: Point2, r: Point2) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
}

/**
 * Whether the camera can stand here: inside the yard clear of its hedges, or
 * out past the open street edge with no hedge between it and the house.
 */
function canStandOutside(yard: Yard, at: Point2, house: Point2): boolean {
  if (pointInPolygon(at, yard.outline)) return distanceToPolygonBoundary(at, yard.outline) >= LOT_INSET_MM;
  const street = yard.front;
  if (!street || distanceToSegment(at, street.a, street.b) > STREET_REACH_MM) return false;
  return yard.outline.every((p, i) => {
    const q = yard.outline[(i + 1) % yard.outline.length]!;
    return (p === street.a && q === street.b) || !crosses(at, house, p, q);
  });
}

/** How far out along `out` (mm from the centre) the camera can stand, up to `wanted`. */
function yardReach(yard: Yard | null, centre: Point2, out: Point2, wanted: number, least: number): number {
  if (!yard) return wanted;
  for (let reach = wanted; reach > least; reach -= 250) {
    if (canStandOutside(yard, { x: centre.x + out.x * reach, y: centre.y + out.y * reach }, centre)) return reach;
  }
  return least;
}

/** Heights up the house, as shares of its height, that an outside picture checks it can see. */
const SIGHT_HEIGHTS = [0.4, 0.75];
/** Along the face: the middle and both ends. */
const SIGHT_SPREAD = [0, 0.7, -0.7];

/** Share of the house hidden behind trees or hedges from this spot: the middle and both ends, low and high. */
function blockedShare(ctx: FramingContext, plan: Point2, out: Point2, reach: number, halfX: number, halfY: number): number {
  if (!ctx.sightClear) return 0;
  const { bounds } = ctx;
  const x = plan.x + out.x * reach;
  const z = plan.y + out.y * reach;
  const from = { x: x * MM, y: sampleGroundHeight(x * MM, z * MM, ctx.world.groundTriangles, ctx.world.groundY) + OUTSIDE_EYE_M, z: z * MM };
  const across = { x: -out.y, y: out.x };
  const half = Math.abs(across.x) * halfX + Math.abs(across.y) * halfY;
  let blocked = 0;
  for (const rise of SIGHT_HEIGHTS) {
    const height = ctx.world.groundY + (bounds.maxY - ctx.world.groundY) * rise;
    for (const share of SIGHT_SPREAD) {
      const at = { x: (plan.x + across.x * half * share) * MM, y: height, z: (plan.y + across.y * half * share) * MM };
      if (!ctx.sightClear(from, at)) blocked += 1;
    }
  }
  return blocked / (SIGHT_HEIGHTS.length * SIGHT_SPREAD.length);
}

function outsideShot(ctx: FramingContext, angleDeg: number | undefined, lens: ExploreLens | undefined): ShotPose {
  const { bounds } = ctx;
  const asked = angleDeg ?? frontBearing(ctx);
  const halfX = ((bounds.maxX - bounds.minX) / 2) / MM;
  const halfY = ((bounds.maxZ - bounds.minZ) / 2) / MM;
  const centre = houseCentre(bounds);
  const plan = { x: centre.x / MM, y: centre.z / MM };
  const ground = ctx.world.groundY;
  const yard = yardOf(ctx.model);
  // Standing at eye height, the roof is further above the eye than the house is tall.
  const tall = Math.max(bounds.maxY - (ground + OUTSIDE_EYE_M), (bounds.maxY - ground) / 2);
  // Normal lens unless the yard is too tight; a tight side turns toward the yard's diagonal (a three-quarter view).
  const lenses: ExploreLens[] = lens ? [lens] : ["normal", "wide"];
  let best = null as { bearing: number; lens: ExploreLens; reach: number; halfDeep: number; score: number } | null;
  for (const candidate of lenses) {
    for (const turn of [0, 10, -10, 20, -20, 30, -30, 40, -40]) {
      const bearing = asked + turn;
      const out = bearingDirection(bearing);
      const toward = { x: -out.x, y: -out.y };
      const subject: Subject = { centre: plan, halfX, halfY, bottom: ground, top: bounds.maxY, levelId: null, facing: out };
      const halfDeep = Math.abs(toward.x) * halfX + Math.abs(toward.y) * halfY;
      const fov = LENS_FOV_DEG[candidate];
      const wanted = Math.max(fitDistanceMm(subject, toward, fov), (tall / tanHalf(fov)) / MM * MARGIN + halfDeep);
      const least = halfDeep + 2500;
      const farthest = yardReach(yard, plan, out, wanted, least);
      // A tree in the way: the photographer may step in front of it, giving up some of the framing.
      for (const step of STEP_IN) {
        if (step < 1 && farthest * step < least) break;
        const reach = farthest * step;
        const score = Math.min(1, (reach - halfDeep) / (wanted - halfDeep)) - Math.abs(turn) / 400 - blockedShare(ctx, plan, out, reach, halfX, halfY) * BLOCKED_COST;
        if (!best || score > best.score + 1e-9) best = { bearing, lens: candidate, reach, halfDeep, score };
      }
    }
    if (best && best.score >= 0.9) break;
  }
  const { bearing, reach, halfDeep } = best!;
  const fov = LENS_FOV_DEG[best!.lens];
  const out = bearingDirection(bearing);
  const x = centre.x + out.x * reach * MM;
  const z = centre.z + out.y * reach * MM;
  const y = sampleGroundHeight(x, z, ctx.world.groundTriangles, ground) + OUTSIDE_EYE_M;
  const lookY = Math.min(bounds.maxY, ground + (bounds.maxY - ground) * 0.42);
  const pose = aimed({ x, y, z }, { x: centre.x, y: Math.max(y, lookY), z: centre.z }, fov, null, null);
  // Tilt to keep the roof in the picture, but never so far that the house leaves the ground: the grade stays in frame.
  const half = (fov * Math.PI) / 360;
  const face = Math.max(1, (reach - halfDeep) * MM);
  const roofTilt = Math.atan2(bounds.maxY - y, face) - half * 0.88;
  const groundTilt = -Math.atan2(y - ground, face) + half * 0.8;
  const pitch = roofTilt <= groundTilt ? Math.min(groundTilt, Math.max(pose.pitch, roofTilt)) : groundTilt;
  return { ...pose, pitch };
}

function overviewShot(ctx: FramingContext, angleDeg: number | undefined, lens: ExploreLens): ShotPose {
  const { bounds } = ctx;
  const bearing = angleDeg ?? frontBearing(ctx) + AERIAL_TURN_DEG;
  const out = bearingDirection(bearing);
  const centre = houseCentre(bounds);
  const radius = Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY, bounds.maxZ - bounds.minZ) / 2;
  const distance = (radius / Math.sin((LENS_FOV_DEG[lens] * Math.PI) / 360)) * 1.02;
  const up = (AERIAL_ELEVATION_DEG * Math.PI) / 180;
  const from = {
    x: centre.x + out.x * Math.cos(up) * distance,
    y: centre.y + Math.sin(up) * distance,
    z: centre.z + out.y * Math.cos(up) * distance,
  };
  return aimed(from, centre, LENS_FOV_DEG[lens], null, null);
}

function pointShot(ctx: FramingContext, subject: Extract<ExploreShotSubject, { kind: "point" }>, lens: ExploreLens): ShotPose | null {
  const fallbackLevel = subject.at.levelId ?? sortedLevels(ctx.model)[0]?.id ?? null;
  const pose = resolveNavTarget(ctx.model, ctx.world, { kind: "point", at: { heightMm: CAMERA_HEIGHT_M * 1000, ...subject.at }, lookAt: { heightMm: CAMERA_HEIGHT_M * 1000, ...subject.lookAt } }, CAMERA_HEIGHT_M, fallbackLevel);
  if (!pose) return null;
  return { x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw, pitch: pose.pitch, fovDeg: LENS_FOV_DEG[lens], levelId: pose.levelId, roomId: roomAt(ctx.world, pose.levelId, pose.x, pose.z) };
}

/** The camera for one picture, or null when its subject is not in this house. `view` has no pose: it is the person's own. */
export function frameShot(ctx: FramingContext, subject: ExploreShotSubject, lens?: ExploreLens): ShotPose | null {
  switch (subject.kind) {
    case "room": return roomShot(ctx, subject.roomId, subject.angleDeg, lens ?? "wide");
    case "element": return elementShot(ctx, subject.elementId, subject.angleDeg, lens);
    case "point": return pointShot(ctx, subject, lens ?? "normal");
    case "outside": return outsideShot(ctx, subject.angleDeg, lens);
    case "overview": return overviewShot(ctx, subject.angleDeg, lens ?? "normal");
    default: return null;
  }
}
