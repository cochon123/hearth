import { describe, expect, it } from "vitest";
import { createSampleHouse } from "@/core/samples/two-storey";
import { Box3, Vector3 } from "three";
import { CAMERA_MAX_DISTANCE_M, CAMERA_MAX_POLAR, CAMERA_MIN_DISTANCE_M, houseWorldBox, viewLimits } from "./view-nav";

describe("houseWorldBox", () => {
  it("covers the sample house in metres", () => {
    const box = houseWorldBox(createSampleHouse());
    expect(box).toBeTruthy();
    if (!box) return;
    expect(box.max.x - box.min.x).toBeGreaterThan(5);
    expect(box.max.z - box.min.z).toBeGreaterThan(5);
    expect(box.max.y - box.min.y).toBeGreaterThan(2);
    expect(box.min.y).toBeLessThanOrEqual(0.05);
  });
});

describe("viewLimits", () => {
  const house = new Box3(new Vector3(-6, -3, -5), new Vector3(6, 7, 5));

  it("leaves Architect free", () => {
    const limits = viewLimits(house, 30, "free", false);
    expect(limits.aim).toBeNull();
    expect(limits.maxDistance).toBe(CAMERA_MAX_DISTANCE_M);
    expect(limits.maxPolar).toBe(CAMERA_MAX_POLAR);
  });

  it("keeps Simple above the lawn and near the house", () => {
    const limits = viewLimits(house, 30, "bounded", false);
    expect(limits.maxPolar).toBeLessThan(Math.PI / 2);
    expect(limits.maxDistance).toBe(90);
    expect(limits.minDistance).toBeGreaterThan(CAMERA_MIN_DISTANCE_M);
    expect(limits.aim?.min.y).toBe(0);
    expect(limits.aim?.max.x).toBe(8);
  });

  it("lets Simple aim into a basement shown on its own", () => {
    expect(viewLimits(house, 30, "bounded", true).aim?.min.y).toBe(-5);
  });

  it("still pulls back from a tiny house", () => {
    expect(viewLimits(house, 2, "bounded", false).maxDistance).toBe(20);
  });
});
