import { describe, expect, it } from "vitest";
import { FRAME_GPU_BUDGET_MS, FRAME_GPU_ROOM_MS, MAX_TIER_CHANGES, nextFinishTier } from "./scene-look";

describe("nextFinishTier", () => {
  it("steps down when frames run over budget, and stops at the plain tier", () => {
    expect(nextFinishTier(0, FRAME_GPU_BUDGET_MS + 1, 0)).toBe(1);
    expect(nextFinishTier(1, FRAME_GPU_BUDGET_MS + 1, 1)).toBe(2);
    expect(nextFinishTier(2, FRAME_GPU_BUDGET_MS + 1, 2)).toBe(2);
  });

  it("goes straight to the plain finish when a frame is far over budget", () => {
    expect(nextFinishTier(0, FRAME_GPU_BUDGET_MS * 2, 0)).toBe(2);
    expect(nextFinishTier(1, FRAME_GPU_BUDGET_MS * 2, 1)).toBe(2);
  });

  it("steps back up only with clear room, and holds in between", () => {
    expect(nextFinishTier(2, FRAME_GPU_ROOM_MS - 0.5, 1)).toBe(1);
    expect(nextFinishTier(1, (FRAME_GPU_ROOM_MS + FRAME_GPU_BUDGET_MS) / 2, 1)).toBe(1);
    expect(nextFinishTier(0, FRAME_GPU_ROOM_MS - 0.5, 0)).toBe(0);
  });

  it("settles for good after enough changes, so it cannot seesaw", () => {
    expect(nextFinishTier(1, FRAME_GPU_BUDGET_MS + 5, MAX_TIER_CHANGES)).toBe(1);
    expect(nextFinishTier(1, 0.1, MAX_TIER_CHANGES)).toBe(1);
  });
});
