import { describe, expect, it } from "vitest";
import { clampMinimapSize, defaultMinimapSize, MINIMAP_CHROME, MINIMAP_MIN, MINIMAP_SIZE, minimapSize } from "./minimap-size";

/** The whole map, plan and card, on the view. */
const card = (size: { width: number; height: number }) => ({ width: size.width + MINIMAP_CHROME.width, height: size.height + MINIMAP_CHROME.height });

describe("map size", () => {
  it("opens at its usual size on a wide view", () => {
    expect(defaultMinimapSize({ width: 1440, height: 900 }, false)).toEqual(MINIMAP_SIZE);
    expect(minimapSize(null, { width: 1440, height: 900 }, false)).toEqual(MINIMAP_SIZE);
  });

  it("opens larger on a phone, to about three fifths of its width, in the same proportions", () => {
    const phone = { width: 390, height: 844 };
    const size = minimapSize(null, phone, true);
    expect(card(size).width).toBeLessThanOrEqual(phone.width * 0.6);
    expect(card(size).width).toBeGreaterThan(phone.width * 0.55);
    expect(size.width / size.height).toBeCloseTo(MINIMAP_SIZE.width / MINIMAP_SIZE.height, 1);
    // A larger narrow view stops at 300 pixels of plan.
    expect(minimapSize(null, { width: 600, height: 900 }, true)).toEqual({ width: 300, height: 224 });
  });

  it("keeps the usual size on a phone on its side, clear of most of the view's height", () => {
    const side = { width: 844, height: 390 };
    const size = minimapSize(null, side, true);
    expect(card(size).height).toBeLessThanOrEqual(side.height * 0.55);
    expect(size.width).toBe(MINIMAP_SIZE.width);
  });

  it("never goes below a readable plan, nor past the view's side margins and about half its height", () => {
    const view = { width: 1200, height: 800 };
    expect(clampMinimapSize({ width: 20, height: -5 }, view)).toEqual(MINIMAP_MIN);
    const most = clampMinimapSize({ width: 5000, height: 5000 }, view);
    // Across, it may be pulled out to the view's margins.
    expect(card(most).width).toBe(view.width - 32);
    expect(card(most).height).toBeLessThanOrEqual(view.height * 0.55);
    // A view too small for both keeps the readable plan.
    expect(clampMinimapSize({ width: 400, height: 400 }, { width: 180, height: 200 })).toEqual(MINIMAP_MIN);
    // Before the view has a size, only the smallest plan holds.
    expect(clampMinimapSize({ width: 900, height: 700.4 }, { width: 0, height: 0 })).toEqual({ width: 900, height: 700 });
  });

  it("keeps a remembered size, within reach of a view that has since shrunk", () => {
    expect(minimapSize({ width: 260, height: 190 }, { width: 1440, height: 900 }, false)).toEqual({ width: 260, height: 190 });
    const turned = minimapSize({ width: 500, height: 400 }, { width: 390, height: 844 }, true);
    expect(card(turned).width).toBe(390 - 32);
    expect(turned.height).toBe(400);
  });
});
