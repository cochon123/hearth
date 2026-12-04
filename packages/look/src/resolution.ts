
/**
 * Drawing resolution is decided once, before the person starts to walk, from
 * how long a frame of this house really takes on this machine. It is never
 * changed afterwards: each change reallocates every buffer of the picture and
 * on some GPUs stalls the next frame for several hundred milliseconds, which
 * is worse than a lower resolution held steady.
 */

/** Pixel ratios the picture may be drawn at, coarsest first. Steps keep texels sharp. */
const LADDER = [0.3, 0.4, 0.5, 0.6, 0.75, 0.9, 1, 1.25, 1.5, 2] as const;

export interface EntryTarget {
  /** Frame time the picture should come in under, ms. */
  targetMs: number;
  /** Never drawn coarser than this. */
  floor: number;
}

/**
 * What each kind of machine is asked to keep up. A GPU is asked for a frame
 * under 8 ms, which leaves room for a 100 Hz screen; software drawing for 16 ms,
 * which leaves moving frames inside 30.
 */
export const ENTRY_TARGETS = {
  gpu: { targetMs: 8, floor: 0.75 },
  software: { targetMs: 16, floor: 0.3 },
} as const satisfies Record<string, EntryTarget>;

export function entryTarget(software: boolean): EntryTarget {
  return software ? ENTRY_TARGETS.software : ENTRY_TARGETS.gpu;
}

/**
 * The pixel ratio to walk at. Frame cost follows the pixel count, so the ratio
 * that meets the target is `current × √(target ÷ measured)`, rounded down to a
 * step. Only ever coarser than `top`, never coarser than the floor.
 */
export function entryResolution(medianMs: number, current: number, top: number, target: EntryTarget): number {
  const ceiling = Math.min(top, current);
  if (!(medianMs > 0) || medianMs <= target.targetMs) return ceiling;
  const wanted = current * Math.sqrt(target.targetMs / medianMs);
  const step = [...LADDER].reverse().find((value) => value <= wanted + 1e-6) ?? LADDER[0];
  return Math.max(Math.min(target.floor, ceiling), Math.min(ceiling, step));
}

/**
 * With frames timed at two resolutions, the cost splits into what is spent per
 * frame whatever the size (geometry, draws) and what follows the pixel count.
 * The ratio that meets the target is then the one whose pixel share fits in what
 * the fixed part leaves; where the fixed part alone is over, the floor.
 */
export function fitResolution(first: { ratio: number; ms: number }, second: { ratio: number; ms: number }, top: number, target: EntryTarget): number {
  const pixels = first.ratio ** 2 - second.ratio ** 2;
  const perPixel = pixels === 0 ? 0 : (first.ms - second.ms) / pixels;
  if (!(perPixel > 0) || !(first.ms > 0)) return entryResolution(first.ms, first.ratio, top, target);
  const fixed = first.ms - perPixel * first.ratio ** 2;
  const room = target.targetMs - fixed;
  const wanted = room > 0 ? Math.sqrt(room / perPixel) : 0;
  const step = [...LADDER].reverse().find((value) => value <= wanted + 1e-6) ?? LADDER[0];
  return Math.max(Math.min(target.floor, top), Math.min(top, step, first.ratio));
}

/** Median of a few frame times, ms. */
export function medianMs(times: readonly number[]): number {
  if (times.length === 0) return 0;
  const sorted = [...times].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}
