import { describe, expect, it } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { readVisit } from "@hearth/scene";
import { compiledFor } from "../build/compiled-sync";
import { buildOpeningDrawing, drawingLevelId, openingsReveal, penTip, roomsReveal, wallReveal, WALLS_DONE } from "./plan-drawing";

const house = buildSampleHouse();
const visit = readVisit(compiledFor(house));
const site = house.settings?.site;

describe("opening drawing", () => {
  it("draws the active storey, or the ground floor when there is none", () => {
    expect(drawingLevelId(visit, site, house.levels[1]!.id)).toBe(house.levels[1]!.id);
    expect(drawingLevelId(visit, site, null)).toBe(house.levels[0]!.id);
    expect(drawingLevelId(visit, site, "nowhere")).toBe(house.levels[0]!.id);
  });

  it("defaults to the main floor when a basement sorts first", () => {
    const main = house.levels[0]!;
    const lowest = visit.levels[0]!;
    const withBasement = { ...visit, levels: [{ ...lowest, id: "basement", name: "Basement", order: -1, elevationMm: -3000 }, ...visit.levels] };
    expect(drawingLevelId(withBasement, site, null)).toBe(main.id);
    expect(drawingLevelId(withBasement, site, "basement")).toBe("basement");
  });

  it("sweeps from one corner to the other and starts every wall inside the wall phase", () => {
    const { walls, plan } = buildOpeningDrawing(visit, house.levels[0]!.id);
    expect(walls.length).toBe(plan.walls.length);
    expect(walls.length).toBeGreaterThan(4);
    for (let i = 1; i < walls.length; i += 1) expect(walls[i]!.start).toBeGreaterThanOrEqual(walls[i - 1]!.start);
    expect(walls[0]!.start).toBe(0);
    expect(walls.at(-1)!.start).toBeLessThan(1);
  });

  it("inks nothing at the start and every wall by the time the walls are done", () => {
    const { walls } = buildOpeningDrawing(visit, house.levels[0]!.id);
    for (const wall of walls) {
      expect(wallReveal(wall, 0)).toBe(0);
      expect(wallReveal(wall, WALLS_DONE)).toBe(1);
      expect(wallReveal(wall, 1)).toBe(1);
    }
  });

  it("draws walls in order: a later wall is never ahead of an earlier one", () => {
    const { walls } = buildOpeningDrawing(visit, house.levels[0]!.id);
    for (const progress of [0.1, 0.3, 0.5, 0.7]) {
      for (let i = 1; i < walls.length; i += 1) expect(wallReveal(walls[i]!, progress)).toBeLessThanOrEqual(wallReveal(walls[i - 1]!, progress));
    }
  });

  it("marks doors, windows and room tints in only once the walls are up", () => {
    expect(openingsReveal(0.3)).toBe(0);
    expect(openingsReveal(1)).toBe(1);
    expect(roomsReveal(0.5)).toBe(0);
    expect(roomsReveal(1)).toBe(1);
    expect(openingsReveal(0.8)).toBeGreaterThan(openingsReveal(0.7));
  });

  it("puts the pen on the wall being drawn, and lifts it when nothing is mid-stroke", () => {
    const { walls } = buildOpeningDrawing(visit, house.levels[0]!.id);
    expect(penTip(walls, 0)).toBeNull();
    expect(penTip(walls, 1)).toBeNull();
    const tip = penTip(walls, 0.4);
    expect(tip).not.toBeNull();
    expect(Number.isFinite(tip!.x) && Number.isFinite(tip!.y)).toBe(true);
  });
});
