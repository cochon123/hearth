import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import { createEmptyHouse } from "@/core/samples/empty";
import { createSampleHouse } from "@/core/samples/two-storey";
import { hvacCommands } from "./commands";
import {
  CLIMATE_COEFFS,
  coolingWToCfm,
  houseLoad,
  roomLoad,
  roundDuctDiameterMm,
  type ClimatePreset,
} from "./loads";
import "./elements";

const reduce = createReduce({ ...architectureCommands, ...hvacCommands });

function boxHouse() {
  const empty = createEmptyHouse();
  const levelId = empty.levels[0]!.id;
  let m = empty;
  m = reduce(m, {
    type: "architecture.addWall",
    payload: { id: "w_n", levelId, a: { x: 0, y: 0 }, b: { x: 8000, y: 0 }, wallRole: "external" },
  });
  m = reduce(m, {
    type: "architecture.addWall",
    payload: { id: "w_e", levelId, a: { x: 8000, y: 0 }, b: { x: 8000, y: 5000 }, wallRole: "external" },
  });
  m = reduce(m, {
    type: "architecture.addWall",
    payload: { id: "w_s", levelId, a: { x: 0, y: 5000 }, b: { x: 8000, y: 5000 }, wallRole: "external" },
  });
  m = reduce(m, {
    type: "architecture.addWall",
    payload: { id: "w_w", levelId, a: { x: 0, y: 5000 }, b: { x: 0, y: 0 }, wallRole: "external" },
  });
  m = reduce(m, {
    type: "architecture.addWall",
    payload: { id: "w_mid", levelId, a: { x: 5000, y: 0 }, b: { x: 5000, y: 5000 }, wallRole: "internal" },
  });
  m = reduce(m, {
    type: "architecture.addRoom",
    payload: {
      id: "room_a",
      levelId,
      name: "Living",
      roomType: "living",
      polygon: [
        { x: 200, y: 200 },
        { x: 4800, y: 200 },
        { x: 4800, y: 4800 },
        { x: 200, y: 4800 },
      ],
    },
  });
  m = reduce(m, {
    type: "architecture.addRoom",
    payload: {
      id: "room_b",
      levelId,
      name: "Kitchen",
      roomType: "kitchen",
      polygon: [
        { x: 5200, y: 200 },
        { x: 7800, y: 200 },
        { x: 7800, y: 4800 },
        { x: 5200, y: 4800 },
      ],
    },
  });
  m = reduce(m, {
    type: "architecture.addWindow",
    payload: { id: "win_n", levelId, wallId: "w_n", offsetMm: 800, widthMm: 1800, heightMm: 1200 },
  });
  return { model: m, levelId };
}

describe("roomLoad", () => {
  it("returns heating, cooling, and design CFM for a conditioned room", () => {
    const { model } = boxHouse();
    const load = roomLoad(model, "room_a", "mixed");
    expect(load).not.toBeNull();
    expect(load!.conditioned).toBe(true);
    expect(load!.areaM2).toBeGreaterThan(18);
    expect(load!.areaM2).toBeLessThan(24);
    expect(load!.heatingW).toBeGreaterThan(400);
    expect(load!.coolingW).toBeGreaterThan(400);
    expect(load!.cfm).toBeCloseTo(coolingWToCfm(load!.coolingW), 5);
    expect(load!.exteriorWallM).toBeGreaterThan(5);
  });

  it("treats garage as unconditioned (zero load)", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const m = reduce(empty, {
      type: "architecture.addRoom",
      payload: {
        id: "gar",
        levelId,
        name: "Garage",
        roomType: "garage",
        polygon: [
          { x: 0, y: 0 },
          { x: 6000, y: 0 },
          { x: 6000, y: 6000 },
          { x: 0, y: 6000 },
        ],
      },
    });
    const load = roomLoad(m, "gar", "cold");
    expect(load?.heatingW).toBe(0);
    expect(load?.coolingW).toBe(0);
    expect(load?.cfm).toBe(0);
    expect(load?.conditioned).toBe(false);
  });

  it("increases cooling in hot-humid versus cold", () => {
    const { model } = boxHouse();
    const cold = roomLoad(model, "room_a", "cold")!;
    const hot = roomLoad(model, "room_a", "hot-humid")!;
    expect(hot.coolingW).toBeGreaterThan(cold.coolingW);
    expect(cold.heatingW).toBeGreaterThan(hot.heatingW);
  });

  it("does not count a shared party wall as fully exterior", () => {
    const { model } = boxHouse();
    const a = roomLoad(model, "room_a", "mixed")!;
    const solo = createEmptyHouse();
    const levelId = solo.levels[0]!.id;
    const one = reduce(solo, {
      type: "architecture.addRoom",
      payload: {
        id: "only",
        levelId,
        name: "Only",
        roomType: "living",
        polygon: [
          { x: 200, y: 200 },
          { x: 4800, y: 200 },
          { x: 4800, y: 4800 },
          { x: 200, y: 4800 },
        ],
      },
    });
    const isolated = roomLoad(one, "only", "mixed")!;
    expect(a.exteriorWallM).toBeLessThan(isolated.exteriorWallM);
  });

  it("adds window load on exterior glazing", () => {
    const { model } = boxHouse();
    const withWin = roomLoad(model, "room_a", "mixed")!;
    expect(withWin.windowM2).toBeGreaterThan(1);
    expect(CLIMATE_COEFFS.mixed.windowCoolingWm2).toBeGreaterThan(0);
  });
});

describe("houseLoad", () => {
  it("sums rooms and suggests plant with a 15% oversize cap", () => {
    const { model } = boxHouse();
    const house = houseLoad(model, "mixed");
    expect(house.coolingW).toBeGreaterThan(house.rooms[0]!.coolingW);
    expect(house.suggestedCoolingW).toBeCloseTo(house.coolingW * 1.15, 5);
    expect(house.suggestedTons).toBeGreaterThan(0);
    expect(house.suggestedKw).toBeCloseTo(house.suggestedCoolingW / 1000, 5);
    expect(house.trunkDiameterMm).toBeGreaterThanOrEqual(100);
    expect(house.trunkDiameterMm).toBeLessThanOrEqual(400);
  });

  it("sizes round trunks from the friction-rate table", () => {
    expect(roundDuctDiameterMm(50)).toBe(100);
    expect(roundDuctDiameterMm(160)).toBe(150);
    expect(roundDuctDiameterMm(2000)).toBe(400);
  });

  it("runs on the Willow Street sample", () => {
    const sample = createSampleHouse();
    const house = houseLoad(sample, "mixed" satisfies ClimatePreset);
    expect(house.rooms.length).toBeGreaterThan(8);
    expect(house.cfm).toBeGreaterThan(400);
    expect(house.suggestedTons).toBeGreaterThan(1);
    expect(house.suggestedTons).toBeLessThan(8);
  });
});

describe("loads follow the envelope and the site", () => {
  it("lose less heat through better-insulated walls and glazing", () => {
    const { model } = boxHouse();
    const base = houseLoad(model, "mixed").heatingW;
    const better = {
      ...model,
      settings: {
        ...model.settings,
        envelope: {
          wall: { layers: [{ material: "stud-insulated" as const, thicknessMm: 140 }, { material: "pir" as const, thicknessMm: 120 }] },
          glazing: "triple" as const,
        },
      },
    };
    const worse = {
      ...model,
      settings: { ...model.settings, envelope: { wall: { layers: [{ material: "concrete-block" as const, thicknessMm: 190 }] }, glazing: "single" as const } },
    };
    expect(houseLoad(better, "mixed").heatingW).toBeLessThan(base);
    expect(houseLoad(worse, "mixed").heatingW).toBeGreaterThan(base);
  });

  it("turns window sun with true north", () => {
    const { model } = boxHouse();
    const upIsNorth = roomLoad(model, "room_a", "mixed")!.coolingW;
    const upIsSouth = roomLoad({ ...model, settings: { ...model.settings, site: { northDeg: 180 } } }, "room_a", "mixed")!.coolingW;
    expect(upIsSouth).toBeGreaterThan(upIsNorth);
  });
});
