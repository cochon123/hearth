import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import { createEmptyHouse } from "@/core/samples/empty";
import { electricalCommands } from "./commands";
import { receptacleSpacingGaps } from "./spacing";

const reduce = createReduce({ ...architectureCommands, ...electricalCommands });

describe("receptacleSpacingGaps", () => {
  it("flags an empty habitable wall run and clears after a covering receptacle", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = empty;
    model = reduce(model, {
      type: "architecture.addWall",
      payload: { id: "w_n", levelId, a: { x: 0, y: 0 }, b: { x: 3600, y: 0 } },
    });
    model = reduce(model, {
      type: "architecture.addWall",
      payload: { id: "w_e", levelId, a: { x: 3600, y: 0 }, b: { x: 3600, y: 2000 } },
    });
    model = reduce(model, {
      type: "architecture.addWall",
      payload: { id: "w_s", levelId, a: { x: 0, y: 2000 }, b: { x: 3600, y: 2000 } },
    });
    model = reduce(model, {
      type: "architecture.addWall",
      payload: { id: "w_w", levelId, a: { x: 0, y: 2000 }, b: { x: 0, y: 0 } },
    });
    model = reduce(model, {
      type: "architecture.addRoom",
      payload: {
        id: "r1",
        levelId,
        name: "Study",
        roomType: "study",
        polygon: [
          { x: 0, y: 0 },
          { x: 3600, y: 0 },
          { x: 3600, y: 2000 },
          { x: 0, y: 2000 },
        ],
      },
    });
    expect(receptacleSpacingGaps(model, "r1").length).toBeGreaterThan(0);

    model = reduce(model, {
      type: "electrical.addDevice",
      payload: {
        id: "rec_n",
        levelId,
        deviceType: "receptacle",
        position: { x: 1800, y: 0 },
        wallId: "w_n",
        offsetMm: 1800,
      },
    });
    model = reduce(model, {
      type: "electrical.addDevice",
      payload: {
        id: "rec_s",
        levelId,
        deviceType: "receptacle",
        position: { x: 1800, y: 2000 },
        wallId: "w_s",
        offsetMm: 1800,
      },
    });
    model = reduce(model, {
      type: "electrical.addDevice",
      payload: {
        id: "rec_e",
        levelId,
        deviceType: "receptacle",
        position: { x: 3600, y: 1000 },
        wallId: "w_e",
        offsetMm: 1000,
      },
    });
    model = reduce(model, {
      type: "electrical.addDevice",
      payload: {
        id: "rec_w",
        levelId,
        deviceType: "receptacle",
        position: { x: 0, y: 1000 },
        wallId: "w_w",
        offsetMm: 1000,
      },
    });
    expect(receptacleSpacingGaps(model, "r1")).toEqual([]);
  });

  it("does not treat a door narrower than 900 mm as a wall break", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = empty;
    model = reduce(model, {
      type: "architecture.addWall",
      payload: { id: "w_n", levelId, a: { x: 0, y: 0 }, b: { x: 4000, y: 0 } },
    });
    model = reduce(model, {
      type: "architecture.addWall",
      payload: { id: "w_e", levelId, a: { x: 4000, y: 0 }, b: { x: 4000, y: 1000 } },
    });
    model = reduce(model, {
      type: "architecture.addWall",
      payload: { id: "w_s", levelId, a: { x: 0, y: 1000 }, b: { x: 4000, y: 1000 } },
    });
    model = reduce(model, {
      type: "architecture.addWall",
      payload: { id: "w_w", levelId, a: { x: 0, y: 1000 }, b: { x: 0, y: 0 } },
    });
    model = reduce(model, {
      type: "architecture.addRoom",
      payload: {
        id: "r1",
        levelId,
        name: "Hallish",
        roomType: "living",
        polygon: [
          { x: 0, y: 0 },
          { x: 4000, y: 0 },
          { x: 4000, y: 1000 },
          { x: 0, y: 1000 },
        ],
      },
    });
    model = reduce(model, {
      type: "architecture.addDoor",
      payload: { id: "d_small", levelId, wallId: "w_n", offsetMm: 1600, widthMm: 800 },
    });
    const gaps = receptacleSpacingGaps(model, "r1");
    const north = gaps.filter((g) => Math.abs(g.position.y) < 1);
    expect(north.length).toBe(1);
    expect(north[0]!.endMm - north[0]!.startMm).toBeGreaterThan(3500);
  });
});
