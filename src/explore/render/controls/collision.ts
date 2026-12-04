/**
 * Plan-view collision. The body is a circle. Walls are thick segments with
 * doorway gaps already cut out. Furniture is a convex footprint.
 * Movement slides along whatever it hits.
 */

export interface WallCollider {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  /** How far the body centre stays from the centreline (half the wall plus the body). */
  radius: number;
  /** Moving/open door leaves are passable; ordinary walls stay enabled. */
  readonly enabled?: boolean;
  levelId: string;
}

export interface Blocker {
  corners: readonly { x: number; z: number }[];
  levelId: string;
  /** Only furnishings disappear with the empty-room switch. */
  furnitureId?: string;
}

export interface ColliderWorld {
  walls: WallCollider[];
  blockers: Blocker[];
  /** Lot outline in world metres. Null means the grounds are open. */
  lot: readonly { x: number; z: number }[] | null;
  lotMargin: number;
  groundLevelId: string | null;
  furnitureVisible?: boolean;
  /** Restored pieces stay passable until the body has completely left them. */
  passThroughFurniture?: Set<string>;
}

export interface SlideOptions {
  /** Storey the person is on. Null means they are outside on the ground. */
  levelId: string | null;
  /** When set, keep the body inside the lot plus its margin. */
  outdoors: boolean;
}

const EPS = 1e-6;
const contact = { x: 0, z: 0, hit: false };
function result(x: number, z: number, hit = false) {
  contact.x = x;
  contact.z = z;
  contact.hit = hit;
  return contact;
}

function pushFromSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  radius: number,
): { x: number; z: number; hit: boolean } {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  let t = 0;
  if (lenSq > EPS) {
    t = ((px - ax) * abx + (pz - az) * abz) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const cx = ax + abx * t;
  const cz = az + abz * t;
  let dx = px - cx;
  let dz = pz - cz;
  const dist = Math.hypot(dx, dz);
  if (dist >= radius) return result(px, pz, false);
  if (dist < EPS) {
    const len = Math.hypot(abx, abz) || 1;
    dx = -abz / len;
    dz = abx / len;
  } else {
    dx /= dist;
    dz /= dist;
  }
  const push = radius - dist;
  return result(px + dx * push, pz + dz * push, true);
}

function pointInPolygon(x: number, z: number, corners: readonly { x: number; z: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = corners.length - 1; i < corners.length; j = i, i += 1) {
    const a = corners[i]!;
    const b = corners[j]!;
    const intersect = a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z || EPS) + a.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pushFromPolygon(
  px: number,
  pz: number,
  corners: readonly { x: number; z: number }[],
  radius: number,
): { x: number; z: number; hit: boolean } {
  if (corners.length < 3) return result(px, pz, false);
  const inside = pointInPolygon(px, pz, corners);
  let best = Infinity;
  let nx = 0;
  let nz = 0;
  let cx = px;
  let cz = pz;
  let sx = 0;
  let sz = 0;
  for (const c of corners) {
    sx += c.x;
    sz += c.z;
  }
  sx /= corners.length;
  sz /= corners.length;

  for (let i = 0; i < corners.length; i += 1) {
    const a = corners[i]!;
    const b = corners[(i + 1) % corners.length]!;
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const lenSq = abx * abx + abz * abz;
    let t = 0;
    if (lenSq > EPS) {
      t = ((px - a.x) * abx + (pz - a.z) * abz) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
    }
    const qx = a.x + abx * t;
    const qz = a.z + abz * t;
    const dist = Math.hypot(px - qx, pz - qz);
    if (dist >= best) continue;
    const len = Math.hypot(abx, abz) || 1;
    let ex = -abz / len;
    let ez = abx / len;
    if ((sx - qx) * ex + (sz - qz) * ez > 0) {
      ex = -ex;
      ez = -ez;
    }
    best = dist;
    nx = ex;
    nz = ez;
    cx = qx;
    cz = qz;
  }

  if (inside) {
    return result(cx + nx * (radius + 0.01), cz + nz * (radius + 0.01), true);
  }
  if (best < radius) {
    // Straight away from the nearest point, so a corner pushes the body fully clear.
    const push = radius - best;
    const ux = best > EPS ? (px - cx) / best : nx;
    const uz = best > EPS ? (pz - cz) / best : nz;
    return result(px + ux * push, pz + uz * push, true);
  }
  return result(px, pz, false);
}

export function overlapsBlocker(pos: { x: number; z: number }, blocker: Blocker, radius: number): boolean {
  return pushFromPolygon(pos.x, pos.z, blocker.corners, radius).hit;
}

function furnitureIsPassable(blocker: Blocker, world: ColliderWorld): boolean {
  return blocker.furnitureId !== undefined && (world.furnitureVisible === false || world.passThroughFurniture?.has(blocker.furnitureId) === true);
}

/** Check every substep so walking clear immediately restores the barrier. */
export function releaseFurniturePassThrough(pos: { x: number; z: number }, world: ColliderWorld, options: SlideOptions & { bodyRadius: number }): void {
  const passThrough = world.passThroughFurniture;
  if (!passThrough?.size) return;
  const levelId = options.levelId ?? world.groundLevelId;
  for (const id of passThrough) {
    const blocker = world.blockers.find(item => item.furnitureId === id);
    if (!blocker || blocker.levelId !== levelId || !overlapsBlocker(pos, blocker, options.bodyRadius)) passThrough.delete(id);
  }
}

function constrainLot(
  x: number,
  z: number,
  lot: readonly { x: number; z: number }[],
  margin: number,
): { x: number; z: number } {
  if (lot.length < 3 || pointInPolygon(x, z, lot)) return result(x, z);
  let best = Infinity;
  let cx = x;
  let cz = z;
  for (let i = 0; i < lot.length; i += 1) {
    const a = lot[i]!;
    const b = lot[(i + 1) % lot.length]!;
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const lenSq = abx * abx + abz * abz;
    let t = 0;
    if (lenSq > EPS) {
      t = ((x - a.x) * abx + (z - a.z) * abz) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
    }
    const qx = a.x + abx * t;
    const qz = a.z + abz * t;
    const dist = Math.hypot(x - qx, z - qz);
    if (dist < best) {
      best = dist;
      cx = qx;
      cz = qz;
    }
  }
  if (best <= margin) return result(x, z);
  const dx = x - cx;
  const dz = z - cz;
  const len = Math.hypot(dx, dz) || 1;
  return result(cx + (dx / len) * margin, cz + (dz / len) * margin);
}

/** Validate a destination without moving the body or relying on push-out iterations. */
export function canStandAt(
  pos: { x: number; z: number },
  world: ColliderWorld,
  options: SlideOptions & { bodyRadius: number },
  clearance = 0,
): boolean {
  const levelId = options.levelId ?? world.groundLevelId;
  for (const wall of world.walls) {
    if (wall.enabled === false || (levelId && wall.levelId !== levelId)) continue;
    if (pushFromSegment(pos.x, pos.z, wall.ax, wall.az, wall.bx, wall.bz, wall.radius + clearance).hit) return false;
  }
  for (const blocker of world.blockers) {
    if (blocker.levelId !== levelId) continue;
    if (furnitureIsPassable(blocker, world)) continue;
    if (pushFromPolygon(pos.x, pos.z, blocker.corners, options.bodyRadius + clearance).hit) return false;
  }
  if (options.outdoors && world.lot) {
    const kept = constrainLot(pos.x, pos.z, world.lot, world.lotMargin);
    if (Math.hypot(kept.x - pos.x, kept.z - pos.z) > EPS) return false;
  }
  return true;
}

/** Substeps prevent tunnelling even for wheel steps and fast destination glides. */
export function slideBody(
  pos: { x: number; z: number },
  delta: { x: number; z: number },
  world: ColliderWorld,
  options: SlideOptions & { bodyRadius: number },
  out = { x: 0, z: 0 },
): { x: number; z: number } {
  let x = pos.x;
  let z = pos.z;
  const steps = Math.max(1, Math.ceil(Math.hypot(delta.x, delta.z) / Math.max(0.04, options.bodyRadius * 0.45)));
  const dx = delta.x / steps;
  const dz = delta.z / steps;
  const levelId = options.levelId ?? world.groundLevelId;
  releaseFurniturePassThrough(pos, world, options);
  for (let step = 0; step < steps; step += 1) {
    x += dx;
    z += dz;
    for (let iter = 0; iter < 3; iter += 1) {
      for (const wall of world.walls) {
        if (wall.enabled === false || (levelId && wall.levelId !== levelId)) continue;
        const pushed = pushFromSegment(x, z, wall.ax, wall.az, wall.bx, wall.bz, wall.radius);
        x = pushed.x;
        z = pushed.z;
      }
      for (const blocker of world.blockers) {
        if (blocker.levelId !== levelId) continue;
        if (furnitureIsPassable(blocker, world)) continue;
        const pushed = pushFromPolygon(x, z, blocker.corners, options.bodyRadius);
        x = pushed.x;
        z = pushed.z;
      }
    }
    out.x = x; out.z = z;
    releaseFurniturePassThrough(out, world, options);
  }
  if (options.outdoors && world.lot) {
    const kept = constrainLot(x, z, world.lot, world.lotMargin);
    x = kept.x;
    z = kept.z;
  }
  out.x = x;
  out.z = z;
  return out;
}
