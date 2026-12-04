import { modelBounds } from "@/core/model/queries";
import type { HouseModel } from "@/core/model/types";
import type { Viewport } from "@/systems/contract";

/** Fraction of the usable canvas the house bbox should occupy on the limiting axis. */
export const FIT_FILL = 0.8;
/** A half pane is small already; the 500 mm world margin is air enough there. */
const FIT_FILL_SMALL = 0.9;
const FIT_SMALL_PANE_PX = 560;
/** Floating toolbar. */
const FIT_TOP_RESERVE_PX = 56;
/** Breathing room above the plan check strip and hidden-items bar. */
const FIT_BOTTOM_RESERVE_PX = 32;
const FIT_MIN_PAD_PX = 36;
const FIT_WORLD_PAD_MM = 500;
const FIT_MAX_SCALE = 0.25;
const FIT_MIN_SCALE = 0.001;

interface FitViewportOptions {
  topReservePx?: number;
  bottomReservePx?: number;
  rightReservePx?: number;
  leftReservePx?: number;
  fill?: number;
  minPadPx?: number;
  worldPadMm?: number;
  levelId?: string;
}

/** Visible plan area: below the toolbar, above the level switcher. No onboarding reserve. */
export function fitOptionsForCanvas(): {
  topReservePx: number;
  bottomReservePx: number;
  rightReservePx: number;
  leftReservePx: number;
} {
  return {
    topReservePx: FIT_TOP_RESERVE_PX,
    bottomReservePx: FIT_BOTTOM_RESERVE_PX,
    rightReservePx: 0,
    leftReservePx: 0,
  };
}

export function fitViewport(
  model: HouseModel,
  width: number,
  height: number,
  options?: FitViewportOptions,
): Viewport {
  const topReserve = options?.topReservePx ?? FIT_TOP_RESERVE_PX;
  const bottomReserve = options?.bottomReservePx ?? FIT_BOTTOM_RESERVE_PX;
  const rightReserve = options?.rightReservePx ?? 0;
  const leftReserve = options?.leftReservePx ?? 0;
  const minPad = options?.minPadPx ?? FIT_MIN_PAD_PX;
  const worldPad = options?.worldPadMm ?? FIT_WORLD_PAD_MM;
  const usableW = Math.max(40, width - rightReserve - leftReserve);
  const usableH = Math.max(40, height - topReserve - bottomReserve);
  const fill = options?.fill ?? (Math.min(usableW, usableH) < FIT_SMALL_PANE_PX ? FIT_FILL_SMALL : FIT_FILL);
  const b = modelBounds(model, options?.levelId);
  if (!b || width < 40 || height < 40) {
    return { panX: 48 + leftReserve, panY: 48 + topReserve, scale: 0.05 };
  }
  const worldW = Math.max(1, b.maxX - b.minX + worldPad * 2);
  const worldH = Math.max(1, b.maxY - b.minY + worldPad * 2);
  const paddedScale = Math.min((usableW - minPad * 2) / worldW, (usableH - minPad * 2) / worldH);
  const fillScale = Math.min(usableW / worldW, usableH / worldH) * fill;
  const scale = Math.min(Math.max(Math.min(fillScale, paddedScale), FIT_MIN_SCALE), FIT_MAX_SCALE);
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  return {
    scale,
    panX: leftReserve + usableW / 2 - cx * scale,
    panY: topReserve + usableH / 2 - cy * scale,
  };
}

/** Stacking must draw the plan clearly larger before it wins; side by side otherwise. */
const SPLIT_STACK_MARGIN = 1.08;

/**
 * Split view: stack plan over 3D, or set them side by side? Whichever draws
 * the plan larger, judged from the house's own shape as well as the pane's,
 * so a tall plan goes side by side. The 3D frames a sphere, so it fares
 * about the same either way.
 */
export function splitStacksPlan(
  model: HouseModel,
  width: number,
  height: number,
  levelId?: string,
): boolean {
  if (width < 80 || height < 80) return false;
  if (!modelBounds(model, levelId)) return width < height;
  const opts = { ...fitOptionsForCanvas(), levelId };
  const side = fitViewport(model, width / 2, height, opts).scale;
  const stacked = fitViewport(model, width, height / 2, opts).scale;
  return stacked > side * SPLIT_STACK_MARGIN;
}

/** The dimension strings stand 31 paper millimetres outside the walls (the compiler's `DIM_MARGIN`; a test holds the two equal): at the ratio the writing is drawn at, that much house. */
export const NEW_PLAN_DIM_MARGIN_PAPER_MM = 31;

/**
 * The fit for the compiler's plan: its dimension strings stand outside the walls by a number of paper millimetres, so the pad round the house is that many at the ratio the writing will be
 * drawn at (which follows the scale the fit gives: found in two steps, the second with the pad of the first).
 */
export function fitViewportForNewPlan(
  model: HouseModel,
  width: number,
  height: number,
  options: FitViewportOptions | undefined,
  ratioFor: (scale: number) => number,
): Viewport {
  const first = fitViewport(model, width, height, options);
  const pad = NEW_PLAN_DIM_MARGIN_PAPER_MM * ratioFor(first.scale);
  return fitViewport(model, width, height, { ...options, worldPadMm: Math.max(pad, options?.worldPadMm ?? FIT_WORLD_PAD_MM) });
}
