import { describe, expect, it } from "vitest";
import {
  earth2dLeftDrag,
  earth3dLeftDrag,
  earthCameraMouseButtons,
  isEarthPanModifier,
  isMiddlePointerButton,
  isViewDoubleClick,
  VIEW_DOUBLE_CLICK_MS,
} from "./view-nav";

const ACTION = { NONE: 0, ROTATE: 1, TRUCK: 2, DOLLY: 16 } as const;

describe("Google Earth view navigation", () => {
  it("treats button 1 as the wheel button", () => {
    expect(isMiddlePointerButton(1)).toBe(true);
    expect(isMiddlePointerButton(0)).toBe(false);
    expect(isMiddlePointerButton(2)).toBe(false);
  });

  it("orbits in 3D on left-drag, and pans with Ctrl/Cmd", () => {
    expect(isEarthPanModifier({ ctrlKey: true, metaKey: false })).toBe(true);
    expect(isEarthPanModifier({ ctrlKey: false, metaKey: true })).toBe(true);
    expect(isEarthPanModifier({ ctrlKey: false, metaKey: false })).toBe(false);
    expect(earth3dLeftDrag({ ctrlKey: false, metaKey: false })).toBe("orbit");
    expect(earth3dLeftDrag({ ctrlKey: true, metaKey: false })).toBe("pan");
  });

  it("pans the plan on left-drag, except when drawing or moving a selection", () => {
    expect(
      earth2dLeftDrag({
        spaceDown: false,
        shiftKey: false,
        hittingElement: true,
        drawing: false,
        movingSelection: false,
      }),
    ).toBe("pan");
    expect(
      earth2dLeftDrag({
        spaceDown: true,
        shiftKey: false,
        hittingElement: true,
        drawing: true,
        movingSelection: true,
      }),
    ).toBe("pan");
    expect(
      earth2dLeftDrag({
        spaceDown: false,
        shiftKey: false,
        hittingElement: true,
        drawing: false,
        movingSelection: true,
      }),
    ).toBe("none");
    expect(
      earth2dLeftDrag({
        spaceDown: false,
        shiftKey: false,
        hittingElement: false,
        drawing: true,
        movingSelection: false,
      }),
    ).toBe("none");
    expect(
      earth2dLeftDrag({
        spaceDown: false,
        shiftKey: true,
        hittingElement: false,
        drawing: false,
        movingSelection: false,
      }),
    ).toBe("none");
  });

  it("maps 3D buttons with orbit first: rotate, pan, zoom", () => {
    expect(earthCameraMouseButtons(ACTION)).toEqual({
      left: ACTION.ROTATE,
      middle: ACTION.TRUCK,
      right: ACTION.TRUCK,
      wheel: ACTION.DOLLY,
    });
    expect(earthCameraMouseButtons(ACTION, { ctrlKey: true }).left).toBe(ACTION.TRUCK);
    expect(earthCameraMouseButtons(ACTION, { metaKey: true }).left).toBe(ACTION.TRUCK);
  });

  it("detects a wheel-button double click within the time and distance window", () => {
    const first = { t: 1000, x: 40, y: 20 };
    expect(isViewDoubleClick(first, { t: 1000 + VIEW_DOUBLE_CLICK_MS - 10, x: 42, y: 22 })).toBe(true);
    expect(isViewDoubleClick(first, { t: 1000 + VIEW_DOUBLE_CLICK_MS + 20, x: 40, y: 20 })).toBe(false);
    expect(isViewDoubleClick(first, { t: 1100, x: 80, y: 20 })).toBe(false);
    expect(isViewDoubleClick(null, first)).toBe(false);
  });
});
