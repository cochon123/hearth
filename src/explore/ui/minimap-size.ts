/** A size in pixels: the map's plan drawing, or the view it floats over. */
export interface MinimapSize {
  width: number;
  height: number;
}

/** The plan on a wide view, as the map first opens. */
export const MINIMAP_SIZE: MinimapSize = { width: 204, height: 152 };
/** Smallest a person can make the plan: it still reads. */
export const MINIMAP_MIN: MinimapSize = { width: 150, height: 110 };
/** The card around the plan: padding, border, the storey row and the line under the plan. */
export const MINIMAP_CHROME: MinimapSize = { width: 14, height: 64 };
/** Across, the whole map may reach the view's edges, short of the overlay's margins on both sides. */
const VIEW_MARGINS_PX = 32;
/** Largest share of the view's height the whole map may take. */
const MAX_HEIGHT_SHARE = 0.55;
/** On a phone the map opens to this share of the view's width, leaving the walking corner free... */
const PHONE_OPEN_SHARE = 0.6;
/** ...and no wider than this plan. */
const PHONE_WIDTH_PX = 300;

/** The largest plan that keeps the whole map within the view; no limit before the view has a size. */
function largest(view: MinimapSize): MinimapSize {
  return {
    width: view.width > 0 ? Math.max(MINIMAP_MIN.width, view.width - VIEW_MARGINS_PX - MINIMAP_CHROME.width) : Infinity,
    height: view.height > 0 ? Math.max(MINIMAP_MIN.height, Math.floor(view.height * MAX_HEIGHT_SHARE) - MINIMAP_CHROME.height) : Infinity,
  };
}

/** A plan size between the smallest readable map and what the view has room for, in whole pixels. */
export function clampMinimapSize(size: MinimapSize, view: MinimapSize): MinimapSize {
  const most = largest(view);
  return {
    width: Math.round(Math.min(most.width, Math.max(MINIMAP_MIN.width, size.width))),
    height: Math.round(Math.min(most.height, Math.max(MINIMAP_MIN.height, size.height))),
  };
}

/**
 * Where nothing is remembered: on an upright phone the map is opened to be read, so it opens larger.
 * A phone on its side is short, so its map stays the usual size and leaves the view room.
 */
export function defaultMinimapSize(view: MinimapSize, narrow: boolean): MinimapSize {
  if (!narrow || view.width <= 0 || view.width > view.height) return MINIMAP_SIZE;
  const width = Math.min(Math.floor(view.width * PHONE_OPEN_SHARE) - MINIMAP_CHROME.width, PHONE_WIDTH_PX);
  return { width, height: (width * MINIMAP_SIZE.height) / MINIMAP_SIZE.width };
}

/** The plan's size on this view: as the person left it, or the default, always within reach of the view. */
export function minimapSize(remembered: MinimapSize | null, view: MinimapSize, narrow: boolean): MinimapSize {
  return clampMinimapSize(remembered ?? defaultMinimapSize(view, narrow), view);
}
