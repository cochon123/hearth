/**
 * The thumb stick a finger draws at the lower right of the walkthrough. The walkthrough
 * writes it as the finger moves and reads it every frame; the HUD draws it.
 * Positions are in client pixels; `forward` and `turn` run from -1 to 1.
 */
export const walkStick = {
  held: false,
  originX: 0,
  originY: 0,
  /** Where the knob sits, relative to the origin, kept inside the ring. */
  knobX: 0,
  knobY: 0,
  forward: 0,
  /** Positive turns left, as ← does. */
  turn: 0,
  run: false,
};

export type WalkStick = typeof walkStick;

const listeners = new Set<() => void>();

export function subscribeWalkStick(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function notifyWalkStick(): void {
  for (const listener of listeners) listener();
}

export interface StickTuning {
  /** Pixels from the origin to the ring, where the push is full. */
  radiusPx: number;
  /** Share of the ring near the middle that does nothing, so a resting thumb stands still. */
  deadZone: number;
  /** Pulled this far past the ring (as a share of it), the walk becomes a run. */
  runPast: number;
}

/** Turn a thumb `dx`, `dy` pixels from where it landed into a push on the stick. */
export function readStick(dx: number, dy: number, tuning: StickTuning, into: WalkStick = walkStick): WalkStick {
  const reach = Math.hypot(dx, dy) / tuning.radiusPx;
  const clamp = reach > 1 ? 1 / reach : 1;
  into.knobX = dx * clamp;
  into.knobY = dy * clamp;
  const push = reach <= tuning.deadZone ? 0 : Math.min(1, (reach - tuning.deadZone) / (1 - tuning.deadZone));
  const ux = reach > 0 ? dx / tuning.radiusPx / reach : 0;
  const uy = reach > 0 ? dy / tuning.radiusPx / reach : 0;
  into.forward = -uy * push || 0;
  // Turning is eased so a thumb going mostly up walks nearly straight.
  const side = -ux * push;
  into.turn = Math.sign(side) * side * side || 0;
  into.run = reach >= tuning.runPast && into.forward > 0.5;
  return into;
}

export interface StickZone {
  /** Size of the corner box, from the lower right of the view. */
  widthPx: number;
  heightPx: number;
  /** Largest share of the view's width and height the box may take. */
  maxWidth: number;
  maxHeight: number;
}

/** Whether a finger landing `x`, `y` pixels into a `width` by `height` view is on the stick's corner. */
export function inStickZone(x: number, y: number, width: number, height: number, zone: StickZone): boolean {
  const across = Math.min(zone.widthPx, width * zone.maxWidth);
  const tall = Math.min(zone.heightPx, height * zone.maxHeight);
  return x >= width - across && y >= height - tall;
}

export function releaseStick(into: WalkStick = walkStick): void {
  into.held = false;
  into.knobX = 0; into.knobY = 0;
  into.forward = 0; into.turn = 0; into.run = false;
}
