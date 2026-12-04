import { describe, expect, it } from "vitest";
import { rectangleFootprint, scanSpatialRules, type SpatialBody } from "@/core/spatial";
import { isFurnishing } from "./furnishings/elements";
import { buildDefaultHouse } from "./sample";
import { wallSurfaceFor } from "./placement-surfaces";
import { isElectricalDevice } from "./electrical/elements";
import { roomEdges } from "./electrical/geometry";

const house = buildDefaultHouse("2026-10-23T00:00:00Z");
const copy = () => structuredClone(house);

describe("physical placement checks", () => {
  it("keeps the default house's stair light a wall sconce", () => {
    const stairLight = Object.values(house.elements).find(el => isElectricalDevice(el) && el.name === "Stair light" && el.levelId === "lvl_ground");
    expect(stairLight).toMatchObject({ deviceType: "wall-sconce" });
  });

  it("leaves room to open and use every wardrobe in the default house", () => {
    const furniture = Object.values(house.elements).filter(isFurnishing).filter(el => el.objectType !== "rug");
    const bodies: SpatialBody[] = furniture.map(el => ({ id: el.id, elementId: el.id, levelId: el.levelId, label: el.name!, category: "furniture", footprint: rectangleFootprint(el.position, el.widthMm, el.depthMm, el.rotation), zMinMm: house.levels.find(level => level.id === el.levelId)!.elevationMm + el.elevationMm, zMaxMm: house.levels.find(level => level.id === el.levelId)!.elevationMm + el.elevationMm + el.heightMm }));
    for (const el of furniture.filter(el => el.objectType === "wardrobe")) {
      const angle = el.rotation * Math.PI / 180, distance = el.depthMm / 2 + 300;
      const position = { x: el.position.x - Math.sin(angle) * distance, y: el.position.y + Math.cos(angle) * distance };
      bodies.push({ id: `${el.id}:access`, elementId: el.id, levelId: el.levelId, label: el.name!, category: "wardrobe-access", footprint: rectangleFootprint(position, el.widthMm, 600, el.rotation), zMinMm: house.levels.find(level => level.id === el.levelId)!.elevationMm, zMaxMm: house.levels.find(level => level.id === el.levelId)!.elevationMm + 2100 });
    }
    const hits = scanSpatialRules(bodies, [{ id: "wardrobe-access", categoriesA: ["wardrobe-access"], categoriesB: ["furniture"], mode: "collision", severity: "warning", toleranceMm: 10 }]).hits;
    expect(hits.map(hit => `${hit.a.label}: ${hit.b.label}`)).toEqual([]);
  });


  it("checks the whole back of a plate at openings, wall ends and the correct storey", () => {
    const model = copy(), window = model.elements.up_win_bath;
    if (window.kind !== "window") throw new Error("Expected bathroom window");
    const wall = model.elements[window.wallId];
    if (wall.kind !== "wall") throw new Error("Expected window host");
    const point = { x: wall.a.x + window.offsetMm + window.widthMm / 2, y: wall.a.y + 150 };
    expect(wallSurfaceFor(model, wall.levelId, { position: point, wallId: wall.id, offsetMm: window.offsetMm + window.widthMm / 2 }, 1700)).toBeUndefined();
    // Below the sill is valid; near the wall's end the full plate no longer fits.
    expect(wallSurfaceFor(model, wall.levelId, { position: point, wallId: wall.id, offsetMm: window.offsetMm + window.widthMm / 2 }, 450)).toBeDefined();
    expect(wallSurfaceFor(model, wall.levelId, { position: point, wallId: wall.id, offsetMm: 20 }, 450)).toBeUndefined();
    expect(wallSurfaceFor(model, "lvl_ground", { position: point, wallId: wall.id, offsetMm: 1000 }, 450)).toBeUndefined();
  });


  it("does not let a short wall host a room's entire open edge", () => {
    const room = house.elements.up_hall;
    if (room.kind !== "room") throw new Error("Expected landing");
    for (const edge of roomEdges(house, room)) {
      if (!edge.wall) continue;
      const wall = edge.wall, length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
      const offset = (p: { x: number; y: number }) => ((p.x - wall.a.x) * (wall.b.x - wall.a.x) + (p.y - wall.a.y) * (wall.b.y - wall.a.y)) / length;
      for (const p of [edge.a, edge.b]) { expect(offset(p)).toBeGreaterThanOrEqual(-.01); expect(offset(p)).toBeLessThanOrEqual(length + .01); }
    }
  });

});
