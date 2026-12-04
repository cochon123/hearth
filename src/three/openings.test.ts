import { describe, expect, it } from "vitest";
import { doorLeaves, doorSwingYaw } from "./openings";

describe("doorLeaves", () => {
  it("hinges a single leaf at the start of the opening and yaws toward the swing", () => {
    const [leaf] = doorLeaves({
      widthMm: 910,
      heightMm: 2100,
      swing: "left",
      doorType: "single",
    });
    expect(leaf).toBeDefined();
    expect(leaf!.hingeX).toBeCloseTo(-0.455, 3);
    expect(leaf!.leafCenterX).toBeGreaterThan(0);
    expect(leaf!.yaw).toBe(doorSwingYaw("left"));
    expect(leaf!.yaw).toBeLessThan(0);
  });

  it("opens a right-swing leaf the other way", () => {
    const [leaf] = doorLeaves({
      widthMm: 910,
      heightMm: 2100,
      swing: "right",
      doorType: "single",
    });
    expect(leaf!.yaw).toBeGreaterThan(0);
    expect(leaf!.hingeX).toBeCloseTo(-0.455, 3);
  });

  it("splits a double door into two leaves hinged at each jamb", () => {
    const leaves = doorLeaves({
      widthMm: 1600,
      heightMm: 2100,
      swing: "left",
      doorType: "double",
    });
    expect(leaves).toHaveLength(2);
    expect(leaves[0]!.hingeX).toBeCloseTo(-0.8, 3);
    expect(leaves[1]!.hingeX).toBeCloseTo(0.8, 3);
    expect(leaves[0]!.yaw).toBeLessThan(0);
    expect(leaves[1]!.yaw).toBeGreaterThan(0);
  });

  it("does not emit a leaf for a cased opening", () => {
    expect(
      doorLeaves({
        widthMm: 1600,
        heightMm: 2100,
        swing: "left",
        doorType: "opening",
      }),
    ).toEqual([]);
  });

  it("slides the leaf along the wall instead of rotating", () => {
    const [leaf] = doorLeaves({
      widthMm: 910,
      heightMm: 2100,
      swing: "left",
      doorType: "sliding",
    });
    expect(leaf!.yaw).toBe(0);
    expect(leaf!.slideX).toBeGreaterThan(0);
  });
});
