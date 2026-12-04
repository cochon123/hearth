import type { Camera, PerspectiveCamera } from "three";

/**
 * A camera the AI places in the garden can land inside a tree's crown, and
 * the picture comes out as nothing but leaves. A photographer would push the
 * branches aside; the picture does the same by starting just past the
 * planting at the lens, never past the house or the ground.
 */

interface Direction {
  x: number;
  y: number;
  z: number;
}

/** What one ray from the lens met: how far along the ray (metres) and whether it was planting. */
export interface LensHit {
  distance: number;
  planting: boolean;
}

/** One ray across the picture: its unit direction and what it met, nearest first. */
export interface LensRay {
  direction: Direction;
  hits: readonly LensHit[];
}

/** Garden pieces that grow: trees, hedges, flowers and beds. Paths, the street and the ground stay. */
export const PLANTING_ID = /^site:(garden|grove|distance|hedges|bloom|beds)/;

/** Leaves further out along a ray than this are part of the view, not in the way of it. */
export const BRANCH_REACH_M = 6;
/** A step past the last leaf, so its far side does not graze the frame. */
const PAST_LEAF_M = 0.25;
/** Share of the way to the house or the ground the picture may start, so neither is ever cut. */
const KEEP_CLEAR = 0.85;

/** How far out rays have to look: far enough to see what would cap the push. */
export const BRANCH_PROBE_M = BRANCH_REACH_M / KEEP_CLEAR + 1;

/**
 * Where the picture should start (the lens's near plane, a depth straight
 * ahead) so the planting right at the lens is left out, or null when nothing
 * is in the way and the lens stays as it is. A ray off to the side reaches
 * less far ahead than along itself, so every hit is measured as depth.
 */
export function nearPastBranches(rays: readonly LensRay[], forward: Direction, near: number): number | null {
  let past = 0;
  let solid = Infinity;
  for (const { direction, hits } of rays) {
    const ahead = direction.x * forward.x + direction.y * forward.y + direction.z * forward.z;
    if (ahead <= 0) continue;
    let i = 0;
    // Only planting the ray meets first, close by, is pushed aside.
    while (i < hits.length && hits[i]!.planting && hits[i]!.distance <= BRANCH_REACH_M) {
      past = Math.max(past, hits[i]!.distance * ahead + PAST_LEAF_M);
      i += 1;
    }
    const wall = hits.find((hit) => !hit.planting);
    if (wall) solid = Math.min(solid, wall.distance * ahead);
  }
  const start = Math.min(past, solid * KEEP_CLEAR);
  return start > near ? start : null;
}

/** Something that reads the camera's near and far once, like the post effects that turn depth into distance. */
interface CameraReader {
  setMainCamera(camera: Camera): void;
}

/**
 * Move the lens's near plane. The post effects copy near and far when they
 * are handed the camera, not every frame, so they are handed it again.
 */
export function setLensNear(camera: PerspectiveCamera, near: number, effects: CameraReader | null): void {
  camera.near = near;
  camera.updateProjectionMatrix();
  effects?.setMainCamera(camera);
}
