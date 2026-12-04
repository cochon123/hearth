import { describe, expect, it } from "vitest";
import { createSampleHouse } from "@/core/samples/two-storey";
import { modelBounds } from "@/core/model/queries";
import { createEmptyHouse } from "@/core/samples/empty";
import { room } from "@/core/structure/test-fixtures";
import type { HouseModel } from "@/core/model/types";
import { FIT_FILL, fitOptionsForCanvas, fitViewport, splitStacksPlan } from "./fit-viewport";

function houseOf(w: number, h: number): HouseModel {
  const base = createEmptyHouse();
  const levelId = base.levels[0]!.id;
  const r = room("r", levelId, "living", 0, 0, w, h);
  return { ...base, elements: { [r.id]: r } };
}

describe("fitViewport", () => {
  it("does not reserve space for the onboarding card", () => {
    const opts = fitOptionsForCanvas();
    expect(opts.rightReservePx).toBe(0);
    expect(opts.leftReservePx).toBe(0);
    expect(opts.topReservePx).toBeGreaterThan(0);
    expect(opts.bottomReservePx).toBeGreaterThan(0);
  });

  it("centers the house bbox in the usable canvas and fills ~80%", () => {
    const model = createSampleHouse();
    const b = modelBounds(model)!;
    const width = 1100;
    const height = 800;
    const vp = fitViewport(model, width, height, fitOptionsForCanvas());
    const usableW = width;
    const top = 56;
    const bottom = 32;
    const usableH = height - top - bottom;
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    const screenCx = vp.panX + cx * vp.scale;
    const screenCy = vp.panY + cy * vp.scale;
    expect(screenCx).toBeCloseTo(usableW / 2, 4);
    expect(screenCy).toBeCloseTo(top + usableH / 2, 4);

    const worldW = b.maxX - b.minX + 1000;
    const worldH = b.maxY - b.minY + 1000;
    const fitScale = Math.min(usableW / worldW, usableH / worldH) * FIT_FILL;
    expect(vp.scale).toBeCloseTo(fitScale, 3);
    expect(vp.scale).toBeGreaterThan(0.04);
  });

  it("fits a single level when levelId is given", () => {
    const model = createSampleHouse();
    const ground = model.levels[0]!.id;
    const vpAll = fitViewport(model, 900, 700);
    const vpLevel = fitViewport(model, 900, 700, { levelId: ground });
    expect(vpLevel.scale).toBeGreaterThan(0);
    expect(Number.isFinite(vpLevel.panX)).toBe(true);
    expect(vpAll.scale).toBeGreaterThan(0);
  });

  describe("split layout", () => {
    it("sets a tall plan beside the 3D even in a square pane", () => {
      expect(splitStacksPlan(houseOf(8000, 16000), 920, 900)).toBe(false);
    });

    it("stacks a long, shallow plan above the 3D in the same pane", () => {
      expect(splitStacksPlan(houseOf(24000, 6000), 920, 900)).toBe(true);
    });

    it("keeps a square house side by side when the pane is wide", () => {
      expect(splitStacksPlan(houseOf(12000, 12000), 1400, 700)).toBe(false);
    });

    it("judges an empty house by the pane alone", () => {
      expect(splitStacksPlan(createEmptyHouse(), 600, 1000)).toBe(true);
      expect(splitStacksPlan(createEmptyHouse(), 1000, 600)).toBe(false);
    });
  });
});
