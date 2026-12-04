import { describe, expect, it } from "vitest";
import type { OpeningFact, WallFact } from "./context";
import { openingOnRun, wallRuns } from "./runs";

const wall = (id: string, a: [number, number], b: [number, number]): WallFact => ({
  id, levelId: "ground", a: { x: a[0], y: a[1] }, b: { x: b[0], y: b[1] }, thicknessMm: 140, heightMm: 2700, wallRole: "external",
});
const windowAt = (id: string, wallId: string, offsetMm: number, widthMm: number): OpeningFact => ({
  id, kind: "window", levelId: "ground", wallId, offsetMm, widthMm, heightMm: 1200, sillHeightMm: 800, doorType: "window", swing: "left",
});

describe("wall runs", () => {
  it("joins the pieces of one straight wall and keeps the unsuffixed id", () => {
    const runs = wallRuns([
      wall("w_south", [0, 0], [3500, 0]),
      wall("w_south.2", [3500, 0], [7000, 0]),
      wall("w_south.3", [7000, 0], [9500, 0]),
      wall("w_east", [9500, 0], [9500, 4000]),
    ]);
    const south = runs.find((r) => r.id === "w_south");
    expect(south?.lengthMm).toBe(9500);
    expect(south?.walls.map((w) => w.id).sort()).toEqual(["w_south", "w_south.2", "w_south.3"]);
    expect(runs.find((r) => r.id === "w_east")?.lengthMm).toBe(4000);
  });

  it("puts openings on a reversed piece in line with the piece it meets", () => {
    const runs = wallRuns([
      wall("w_south", [0, 0], [3500, 0]),
      wall("w_south.2", [7000, 0], [3500, 0]),
    ]);
    const run = runs[0]!;
    const nearJoint = openingOnRun(run, windowAt("a", "w_south", 3400, 100))!;
    const otherSide = openingOnRun(run, windowAt("b", "w_south.2", 3400, 100))!;
    const gap = Math.min(Math.abs(nearJoint.end - otherSide.start), Math.abs(otherSide.end - nearJoint.start));
    expect(gap).toBe(0);
  });

  it("does not call a window a corner window when it only sits near the joint of a split wall", () => {
    const runs = wallRuns([
      wall("w_south", [9500, 9000], [6000, 9000]),
      wall("w_south.3", [6000, 9000], [3500, 9000]),
      wall("w_south.2", [3500, 9000], [0, 9000]),
    ]);
    const run = runs[0]!;
    expect(run.lengthMm).toBe(9500);
    const span = openingOnRun(run, windowAt("win_bed1_s", "w_south.2", 200, 1200))!;
    expect(span.start).toBeGreaterThanOrEqual(300);
    expect(span.end).toBeLessThanOrEqual(run.lengthMm - 300);
  });
});
