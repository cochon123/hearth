import { LOOK } from "./look";

export interface WalkLens {
  /** Vertical field of view, degrees. */
  fov: number;
  near: number;
}

const DEG = Math.PI / 180;

/**
 * The walkthrough's lens for a view `aspect` wide per unit of height. Pictures
 * bring their own lens and give this one back when they are taken.
 */
export function walkLens(aspect: number, lens = LOOK.walk.lens, bodyRadius = LOOK.walk.radius): WalkLens {
  const shape = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  // The vertical field an upright view needs for its width to see `portraitWideDeg`.
  const upright = (2 * Math.atan(Math.tan((lens.portraitWideDeg * DEG) / 2) / shape)) / DEG;
  const fov = Math.min(lens.maxFovDeg, Math.max(lens.fovDeg, upright));
  const tall = Math.tan((fov * DEG) / 2);
  // How far a corner of the near plane is from the eye, per metre of near.
  const corner = Math.hypot(1, tall, tall * shape);
  return { fov, near: Math.min(lens.near, (bodyRadius * lens.nearShare) / corner) };
}
