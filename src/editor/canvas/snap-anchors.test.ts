import { describe, expect, it } from "vitest";
import { createSampleHouse } from "@/core/samples/two-storey";
import { collectWallAnchors, snapToAnchors, screenPxToMm } from "./snap-anchors";

describe("snapToAnchors", () => {
  it("snaps to a wall endpoint within the threshold", () => {
    const anchors = [
      { point: { x: 0, y: 0 }, kind: "endpoint" as const, wallId: "w1" },
      { point: { x: 1000, y: 0 }, kind: "endpoint" as const, wallId: "w1" },
      { point: { x: 500, y: 0 }, kind: "midpoint" as const, wallId: "w1" },
    ];
    const hit = snapToAnchors({ x: 12, y: 8 }, anchors, 30);
    expect(hit?.kind).toBe("endpoint");
    expect(hit?.point).toEqual({ x: 0, y: 0 });
  });

  it("prefers an endpoint over a midpoint at equal distance", () => {
    const anchors = [
      { point: { x: 0, y: 0 }, kind: "midpoint" as const, wallId: "a" },
      { point: { x: 0, y: 0 }, kind: "endpoint" as const, wallId: "b" },
    ];
    const hit = snapToAnchors({ x: 4, y: 0 }, anchors, 20);
    expect(hit?.kind).toBe("endpoint");
    expect(hit?.wallId).toBe("b");
  });

  it("returns null when nothing is within the threshold", () => {
    const hit = snapToAnchors(
      { x: 400, y: 400 },
      [{ point: { x: 0, y: 0 }, kind: "endpoint", wallId: "w" }],
      50,
    );
    expect(hit).toBeNull();
  });

  it("collects endpoints and midpoints from the sample house", () => {
    const model = createSampleHouse();
    const anchors = collectWallAnchors(model, "lvl_ground");
    const northA = anchors.find((a) => a.wallId === "gf_ext_n" && a.kind === "endpoint" && a.point.x === 0);
    const northMid = anchors.find((a) => a.wallId === "gf_ext_n" && a.kind === "midpoint");
    expect(northA).toBeTruthy();
    expect(northMid?.point).toEqual({ x: 6000, y: 0 });
    expect(anchors.length).toBeGreaterThan(8);
  });

  it("converts 8 screen pixels to millimetres at the default scale", () => {
    expect(screenPxToMm(8, 0.055)).toBeCloseTo(8 / 0.055, 5);
  });
});
