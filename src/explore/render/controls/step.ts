import type { ExploreNavMode } from "../../contracts";
import { LOOK } from "../look";
import { canStandAt, slideBody } from "./collision";
import { lerpFeet, sampleWalkHeight, type HeightQuery, type HeightSample } from "./height";
import type { WalkWorld } from "./world";

const forwardScratch = { x: 0, z: 0 };
const rightScratch = { x: 0, z: 0 };
const positionScratch = { x: 0, z: 0 };
const deltaScratch = { x: 0, z: 0 };
const slideScratch = { x: 0, z: 0 };
const heightQuery: HeightQuery = { xMm: 0, yMm: 0, feetMm: 0, levels: [], rooms: [], stairs: [] };
const heightScratch: HeightSample = { feetY: 0, levelId: null, roomId: null, stair: false, blocked: false };
const optionsScratch = { levelId: null as string | null, outdoors: false, bodyRadius: LOOK.walk.radius };

export interface WalkerPose {
  x: number;
  eyeY: number;
  z: number;
  yaw: number;
  pitch: number;
  vx: number;
  vz: number;
  feetY: number;
  levelId: string | null;
  roomId: string | null;
}

export interface WalkerWish {
  /** -1 back, +1 forward. */
  forward: number;
  /** -1 left, +1 right. */
  strafe: number;
  /** Fly only. -1 down, +1 up. */
  up: number;
  run: boolean;
}

/**
 * One movement tick. Walk stays on the floor and out of the walls.
 * Fly ignores both. `dt` is seconds, capped by the caller.
 */
export function stepWalker(pose: WalkerPose, wish: WalkerWish, dt: number, world: WalkWorld, mode: ExploreNavMode, next: WalkerPose = { ...pose }): WalkerPose {
  if (mode === "fly") {
    const speed = wish.run ? LOOK.fly.run : LOOK.fly.speed;
    const forward = forwardScratch;
    const right = rightScratch;
    forward.x = -Math.sin(pose.yaw); forward.z = -Math.cos(pose.yaw);
    right.x = -forward.z; right.z = forward.x;
    const tx = (forward.x * wish.forward + right.x * wish.strafe) * speed;
    const tz = (forward.z * wish.forward + right.z * wish.strafe) * speed;
    const k = 1 - Math.exp(-LOOK.fly.accel * dt);
    next.vx = pose.vx + (tx - pose.vx) * k;
    next.vz = pose.vz + (tz - pose.vz) * k;
    next.x = pose.x + next.vx * dt;
    next.z = pose.z + next.vz * dt;
    next.eyeY = pose.eyeY + wish.up * speed * dt;
    next.feetY = next.eyeY;
    next.levelId = null;
    next.roomId = null;
    return next;
  }

  const speed = wish.run ? LOOK.walk.run : LOOK.walk.speed;
  const forward = forwardScratch;
  const right = rightScratch;
  forward.x = -Math.sin(pose.yaw); forward.z = -Math.cos(pose.yaw);
  right.x = -forward.z; right.z = forward.x;
  const moving = Math.abs(wish.forward) + Math.abs(wish.strafe) > 0.01;
  const tx = moving ? (forward.x * wish.forward + right.x * wish.strafe) * speed : 0;
  const tz = moving ? (forward.z * wish.forward + right.z * wish.strafe) * speed : 0;
  const scale = moving && Math.hypot(wish.forward, wish.strafe) > 1 ? 1 / Math.hypot(wish.forward, wish.strafe) : 1;
  const k = 1 - Math.exp(-LOOK.walk.accel * dt);
  next.vx = pose.vx + (tx * scale - pose.vx) * k;
  next.vz = pose.vz + (tz * scale - pose.vz) * k;
  return moveWalker(pose, next.vx * dt, next.vz * dt, dt, world, next);
}

/** All walking input uses the same collision and support checks. */
export function moveWalker(pose: WalkerPose, dx: number, dz: number, dt: number, world: WalkWorld, next = pose): WalkerPose {
  const oldX = pose.x; const oldZ = pose.z;
  positionScratch.x = oldX; positionScratch.z = oldZ;
  deltaScratch.x = dx; deltaScratch.z = dz;
  optionsScratch.levelId = pose.levelId; optionsScratch.outdoors = pose.levelId == null;
  const slid = slideBody(
    positionScratch,
    deltaScratch,
    world.colliders,
    optionsScratch,
    slideScratch,
  );
  next.x = slid.x;
  next.z = slid.z;
  if (Math.hypot(slid.x - oldX, slid.z - oldZ) < Math.hypot(dx, dz) * 0.2) {
    next.vx *= 0.4;
    next.vz *= 0.4;
  }

  heightQuery.xMm = next.x * 1000; heightQuery.yMm = next.z * 1000; heightQuery.feetMm = pose.feetY * 1000;
  heightQuery.levels = world.levels; heightQuery.rooms = world.rooms; heightQuery.stairs = world.stairs;
  heightQuery.floors = world.floors; heightQuery.levelId = pose.levelId;
  heightQuery.groundY = world.groundY; heightQuery.groundTriangles = world.groundTriangles;
  let sample = sampleWalkHeight(heightQuery, LOOK.walk.storeyReach, heightScratch);
  if (!sample.blocked && crossesStairRail(sample.feetY, oldX, oldZ, next.x, next.z, world)) {
    // Stairs have rails: slide along them, never off the side or into the well.
    if (canStepTo(next.x, oldZ, oldX, oldZ, world)) next.z = oldZ;
    else if (canStepTo(oldX, next.z, oldX, oldZ, world)) next.x = oldX;
    else { next.x = oldX; next.z = oldZ; }
    if (next.x === oldX) next.vx = 0;
    if (next.z === oldZ) next.vz = 0;
    heightQuery.xMm = next.x * 1000; heightQuery.yMm = next.z * 1000;
    sample = sampleWalkHeight(heightQuery, LOOK.walk.storeyReach, heightScratch);
  }
  if (sample.blocked) {
    next.x = oldX; next.z = oldZ; next.vx = 0; next.vz = 0;
    heightQuery.xMm = oldX * 1000; heightQuery.yMm = oldZ * 1000;
    sampleWalkHeight(heightQuery, LOOK.walk.storeyReach, sample);
  }
  next.feetY = lerpFeet(pose.feetY, sample.feetY, dt);
  next.eyeY = next.feetY + LOOK.walk.eye;
  next.levelId = sample.levelId;
  next.roomId = sample.roomId;
  return next;
}

const stepSample: HeightSample = { feetY: 0, levelId: null, roomId: null, stair: false, blocked: false };

/**
 * Off the side of a flight, into its well, or across to the other run.
 * Landings meet their floors level, and treads climb a little per step, so
 * only a jump in the surface underfoot crosses a rail.
 */
function crossesStairRail(toFeetY: number, fromX: number, fromZ: number, x: number, z: number, world: WalkWorld): boolean {
  if (!nearStair(fromX, fromZ, world) && !nearStair(x, z, world)) return false;
  heightQuery.xMm = fromX * 1000; heightQuery.yMm = fromZ * 1000;
  const from = sampleWalkHeight(heightQuery, LOOK.walk.storeyReach, stepSample).feetY;
  heightQuery.xMm = x * 1000; heightQuery.yMm = z * 1000;
  return Math.abs(toFeetY - from) > LOOK.walk.stairEdge;
}

function nearStair(x: number, z: number, world: WalkWorld): boolean {
  const xMm = x * 1000, yMm = z * 1000;
  for (const flight of world.stairs) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of flight.footprint) {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }
    if (xMm >= minX && xMm <= maxX && yMm >= minY && yMm <= maxY) return true;
  }
  return false;
}

function canStepTo(x: number, z: number, fromX: number, fromZ: number, world: WalkWorld): boolean {
  positionScratch.x = x; positionScratch.z = z;
  if (!canStandAt(positionScratch, world.colliders, optionsScratch)) return false;
  heightQuery.xMm = x * 1000; heightQuery.yMm = z * 1000;
  const sample = sampleWalkHeight(heightQuery, LOOK.walk.storeyReach, stepSample);
  return !sample.blocked && !crossesStairRail(sample.feetY, fromX, fromZ, x, z, world);
}

/** Drop a flying camera onto the floor under it. */
export function dropToWalk(pose: WalkerPose, world: WalkWorld): WalkerPose {
  const sample = sampleWalkHeight({
    xMm: pose.x * 1000,
    yMm: pose.z * 1000,
    feetMm: pose.eyeY * 1000,
    levels: world.levels,
    rooms: world.rooms,
    floors: world.floors,
    stairs: world.stairs,
    groundY: world.groundY,
    groundTriangles: world.groundTriangles,
  });
  return {
    ...pose,
    feetY: sample.feetY,
    eyeY: sample.feetY + LOOK.walk.eye,
    levelId: sample.levelId,
    roomId: sample.roomId,
    vx: 0,
    vz: 0,
  };
}
