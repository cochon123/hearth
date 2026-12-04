import { describe, expect, it } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { readVisit } from "@hearth/scene";
import { compiledFor } from "../build/compiled-sync";
import { buildMinimapPlan, clientToPlan, poseToPlan, yawToSvgDegrees } from "./minimap-geometry";

const house = buildSampleHouse();
const visit = readVisit(compiledFor(house));

describe("buildMinimapPlan", () => {
  it("draws the walls and rooms of one storey and frames them", () => {
    const level = house.levels[0]!;
    const plan = buildMinimapPlan(visit, level.id);
    expect(plan.walls.length).toBeGreaterThan(0);
    expect(plan.rooms.length).toBeGreaterThan(0);
    expect(plan.viewBox).not.toBeNull();
    const [, , width, height] = plan.viewBox!;
    expect(width).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(0);
  });

  it("has nothing to frame on a storey with nothing drawn", () => {
    expect(buildMinimapPlan(visit, "no-such-level").viewBox).toBeNull();
  });
});

describe("pose on the plan", () => {
  it("turns world metres into plan millimetres", () => {
    expect(poseToPlan({ position: [2.5, 1.6, -4] })).toEqual({ x: 2500, y: -4000 });
  });

  it("turns left counter-clockwise", () => {
    expect(yawToSvgDegrees(0)).toBeCloseTo(0);
    expect(yawToSvgDegrees(Math.PI / 2)).toBeCloseTo(-90);
  });
});

describe("clientToPlan", () => {
  it("maps a click back to the plan, allowing for letterboxing", () => {
    const rect = { left: 10, top: 20, width: 200, height: 100 };
    const box: [number, number, number, number] = [0, 0, 1000, 1000];
    // The plan is square, so it is 100px wide, centred in the 200px box.
    expect(clientToPlan(rect, box, 10 + 100, 20 + 50)).toEqual({ x: 500, y: 500 });
    expect(clientToPlan(rect, box, 10 + 50, 20)).toEqual({ x: 0, y: 0 });
  });
});
