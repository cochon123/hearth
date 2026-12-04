import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import { validateArchitecture, validateCirculation } from "./helpers";
import { createEmptyHouse } from "@/core/samples/empty";
import { buildDefaultHouse, buildSampleHouse } from "@/systems/sample";
import { compile } from "@hearth/compiler";
import { importHouse } from "@hearth/model/adapter";
import { validateCirculation as checkCirculation } from "../architecture";
import { CheckContext } from "../context";
import type { HouseModel } from "@/core/model/types";

function without(model: HouseModel, id: string): HouseModel {
  const next: HouseModel = { ...model, elements: { ...model.elements } };
  delete next.elements[id];
  return next;
}

function movedStair(model: HouseModel): HouseModel {
  const next: HouseModel = {
    ...model,
    elements: {
      ...model.elements,
      l1_room_stair: {
        ...model.elements["l1_room_stair"]!,
        polygon: [
          { x: 15200, y: 6600 },
          { x: 17900, y: 6600 },
          { x: 17900, y: 8300 },
          { x: 15200, y: 8300 },
        ],
      } as (typeof model.elements)[string],
    },
  };
  return next;
}

function withUpperSideDoor(model: HouseModel): HouseModel {
  return createReduce(architectureCommands)(model, {
    type: "architecture.addDoor",
    payload: { id: "upper_side_door", levelId: "lvl_level1", wallId: "l1_ext_s", offsetMm: 1300, widthMm: 900, doorType: "single" },
  });
}

function basementHouse(): HouseModel {
  const model = buildSampleHouse();
  return {
    ...model,
    levels: model.levels.map((level, i) => ({ ...level, elevationMm: i === 0 ? -2700 : 0, name: i === 0 ? "Basement" : "Ground" })),
  };
}

function withoutStair(model: HouseModel): HouseModel {
  const elements = { ...model.elements };
  for (const id of ["gf_room_stair", "l1_room_stair"]) {
    const stair = elements[id]!;
    if (stair.kind !== "room") throw new Error("Sample stair missing");
    elements[id] = { ...stair, roomType: "hall" };
  }
  return { ...model, elements };
}

const accessIssues = (model: HouseModel) => validateArchitecture(model).filter((issue) =>
  issue.code?.startsWith("arch.circulation.") || issue.code === "arch.life.entry.missing");

describe("circulation", () => {
  it("finds nothing to complain about in the sample", () => {
    expect(validateCirculation(buildSampleHouse())).toEqual([]);
  });

  it("flags a room cut off by a removed door", () => {
    const issues = validateCirculation(without(buildSampleHouse(), "gf_door_study"));
    const bad = issues.filter((i) => i.code === "arch.circulation.unreachable");
    expect(bad.map((i) => i.roomId)).toEqual(["gf_room_study"]);
  });

  it("reports the missing stair, not five symptoms", () => {
    const issues = validateCirculation(movedStair(buildSampleHouse()));
    const stair = issues.filter((i) => i.code === "arch.circulation.level.stair");
    const unreachable = issues.filter((i) => i.code === "arch.circulation.unreachable");
    expect(stair).toHaveLength(1);
    expect(unreachable.filter((i) => i.levelId === "lvl_level1")).toEqual([]);
  });

  it("does not accept an upper stair placed over a living room", () => {
    const sample = buildSampleHouse();
    const lowerStair = sample.elements.gf_room_stair;
    if (!lowerStair || lowerStair.kind !== "room") throw new Error("sample lower stair missing");
    sample.elements.gf_room_stair = { ...lowerStair, roomType: "living" };
    expect(validateCirculation(sample).some((issue) => issue.code === "arch.circulation.level.stair")).toBe(true);
  });

  it("flags a bedroom with no door of its own", () => {
    const issues = validateCirculation(without(buildSampleHouse(), "l1_door_bed3"));
    expect(issues.some((i) => i.id === "arch.circulation.bedroom.door.l1_room_bed3")).toBe(true);
  });

  it("reaches a basement that has no exterior door by the stair from Ground", () => {
    expect(accessIssues(withUpperSideDoor(without(basementHouse(), "gf_door_front")))).toEqual([]);
  });

  it("reports an upstairs room when the stair's lower landing is cut off from the entry", () => {
    const sealedStair = without(without(buildSampleHouse(), "gf_door_stair"), "gf_door_front");
    const model = createReduce(architectureCommands)(sealedStair, {
      type: "architecture.addDoor",
      payload: { id: "living_entry", levelId: "lvl_ground", wallId: "gf_ext_n", offsetMm: 2250, widthMm: 1000, doorType: "single" },
    });
    const issues = validateCirculation(model);
    expect(issues.map((issue) => issue.id)).toContain("arch.circulation.unreachable.l1_room_hall");
    expect(issues.map((issue) => issue.id)).not.toContain("arch.circulation.unreachable.gf_room_living");
    expect(issues.some((issue) => issue.code === "arch.circulation.level.stair")).toBe(false);
  });

  it("reports the missing stair up from a basement with no walk-out", () => {
    const issues = accessIssues(withoutStair(withUpperSideDoor(without(basementHouse(), "gf_door_front"))));
    expect(issues.map(({ code, title }) => [code, title])).toEqual([
      ["arch.circulation.level.stair", "Basement has no stair up"],
    ]);
  });

  it("accepts a walk-out basement and a separate Ground entrance without requiring an interior stair", () => {
    expect(accessIssues(withoutStair(withUpperSideDoor(basementHouse())))).toEqual([]);
  });

  it("accepts the basement walk-out as the only entry when an interior stair reaches Ground", () => {
    expect(accessIssues(basementHouse())).toEqual([]);
    const issues = accessIssues(withoutStair(basementHouse()));
    expect(issues.map(({ code, title }) => [code, title])).toEqual([
      ["arch.circulation.level.stair", "Ground has no stair down"],
    ]);
  });

  it("does not count an upstairs exterior door as an entry", () => {
    const issues = accessIssues(without(withUpperSideDoor(buildSampleHouse()), "gf_door_front"));
    expect(issues.map((issue) => issue.id)).toEqual(expect.arrayContaining([
      "arch.life.entry.missing", "arch.circulation.unreachable.l1_room_hall",
    ]));
  });

  it("checks a tall house for a second basement stair when its entry is on Ground", () => {
    const model = withUpperSideDoor(without(basementHouse(), "gf_door_front"));
    const lift = model.elements.l1_room_bath!;
    if (lift.kind !== "room") throw new Error("Sample bathroom missing");
    model.elements[lift.id] = { ...lift, roomType: "elevator" };
    for (let i = 1; i <= 5; i += 1) {
      model.levels.push({ id: `upper_${i}`, name: `Upper ${i}`, elevationMm: i * 2700, heightMm: 2700, order: i + 1 });
    }
    expect(validateCirculation(model).find((issue) => issue.code === "arch.circulation.second.stair")?.levelId).toBe("lvl_ground");
  });

  it("keeps a narrow outside door in the walk while reporting the entry width separately", () => {
    const model = buildSampleHouse();
    const front = model.elements.gf_door_front!;
    if (front.kind !== "door") throw new Error("Sample front door missing");
    model.elements[front.id] = { ...front, widthMm: 750 };
    expect(accessIssues(model).map((issue) => issue.id)).toEqual(["arch.life.entry.missing"]);
  });

  /** The sample with the doors named taken out and the walls named drawn as open boundaries, compiled, with the building's names for the rooms. */
  function opened(removed: string[], openWalls: string[]) {
    const imported = importHouse(removed.reduce(without, buildSampleHouse()));
    if (!imported.ok) throw new Error("Sample house could not be read");
    const doc = imported.history.head;
    const walls = { ...doc.walls };
    for (const drawn of openWalls) for (const id of imported.ids.walls.get(drawn) ?? []) walls[id] = { ...walls[id]!, role: { kind: "soft" as const } };
    const issues = checkCirculation(new CheckContext(compile({ ...doc, walls })));
    const room = (drawn: string) => imported.ids.rooms.get(drawn)!;
    return { issues, room, unreachable: (drawn: string) => issues.some((i) => i.code === "arch.circulation.unreachable" && i.roomId === room(drawn)) };
  }

  it("walks through a boundary with no wall between rooms made to be open (living and kitchen)", () => {
    expect(opened(["gf_door_kitchen"], []).unreachable("gf_room_kitchen")).toBe(true);
    expect(opened(["gf_door_kitchen"], ["gf_int_v7100"]).unreachable("gf_room_kitchen")).toBe(false);
  });

  it("does not walk through a side with no wall of a bathroom, bedroom or powder room, and says the room is open", () => {
    // the study's door is gone and its only other way is the powder room, which is open to it
    const house = opened(["gf_door_study"], ["gf_int_v4900"]);
    expect(house.unreachable("gf_room_study")).toBe(true);
    expect(house.issues.map((i) => i.id)).toContain(`arch.circulation.shut.open.${house.room("gf_room_powder")}`);
  });

  it("starts the walk only from an entry door a person can use: a terrace slider does not", () => {
    // In "Not a Square" Living is reached from the dining room; with that opening gone, only the 2.4 m slider onto the terrace is left outside it.
    const issues = accessIssues(without(buildDefaultHouse(), "gf_door_dining_living"));
    expect(issues.map((issue) => issue.id)).toContain("arch.circulation.unreachable.gf_living");
    expect(accessIssues(buildDefaultHouse())).toEqual([]);
  });

  it("starts from a narrow hinged outside door when the house has no entry of the right width: one finding, not every room", () => {
    const model = buildDefaultHouse();
    const front = model.elements.gf_door_front!;
    if (front.kind !== "door") throw new Error("front door missing");
    const kitchen = model.elements.gf_door_kitchen_terrace!;
    if (kitchen.kind !== "door") throw new Error("kitchen door missing");
    model.elements[front.id] = { ...front, widthMm: 700 };
    model.elements[kitchen.id] = { ...kitchen, widthMm: 700 };
    expect(accessIssues(model).map((issue) => issue.id)).toEqual(["arch.life.entry.missing"]);
  });

  it("takes the lowest floor as the entry floor when every floor is below the datum, whatever order they are stored in", () => {
    const model = buildSampleHouse();
    const levels = model.levels.map((level, i) => ({ ...level, elevationMm: i === 0 ? -5400 : -2700 }));
    const lowFront = accessIssues({ ...model, levels });
    const reordered = accessIssues({ ...model, levels: [...levels].reverse() });
    expect(reordered.map((issue) => issue.id)).toEqual(lowFront.map((issue) => issue.id));
    // the front door is on the lowest floor, which is the entry floor
    expect(lowFront.map((issue) => issue.code)).not.toContain("arch.life.entry.missing");
  });
});

describe("coverage for the review fixes", () => {
  it("warns about a dark living room (daylight is not bedroom-only)", () => {
    const reduce = createReduce(architectureCommands);
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const corners = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 5200 }, { x: 0, y: 5200 }];
    let walled = empty;
    corners.forEach((a, i) => {
      walled = reduce(walled, {
        type: "architecture.addWall",
        payload: { id: `ext_${i}`, levelId, a, b: corners[(i + 1) % 4]!, thicknessMm: 200, wallRole: "external" },
      });
    });
    const lived = reduce(walled, {
      type: "architecture.addRoom",
      payload: {
        id: "living_1",
        levelId,
        name: "Living",
        roomType: "living",
        polygon: [
          { x: 100, y: 100 },
          { x: 5900, y: 100 },
          { x: 5900, y: 5100 },
          { x: 100, y: 5100 },
        ],
      },
    });
    const issues = validateArchitecture(lived);
    expect(issues.some((i) => i.id === "arch.life.daylight.living_1")).toBe(true);
  });

  it("stays quiet on entry when a proper door exists", () => {
    const issues = validateArchitecture(buildSampleHouse());
    expect(issues.some((i) => i.id === "arch.life.entry.missing")).toBe(false);
  });
});

describe("stair fit", () => {
  it("says the sample stair room (3.2 m by 1.7 m) cannot hold a stair the Code allows", () => {
    // It used to pass as a switchback of two 750 mm flights with 250 mm goings. The National Building Code – 2023 Alberta Edition asks a flight at
    // least 860 mm wide (9.8.2.1.(4)) and a going of at least 255 mm (Table 9.8.4.2.): a 15-riser climb needs about 5.4 m straight, or a room at
    // least 1.8 m wide for a switchback. The room is the sample's own design and is left as drawn.
    const issues = validateArchitecture(buildSampleHouse());
    expect(issues.some((i) => i.id === "arch.stair.fit.l1_room_stair")).toBe(true);
    expect(issues.some((i) => i.id === "arch.stair.fit.gf_room_stair")).toBe(true);
    expect(issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  it("says how wide a room must be for a turn from the Code's own width, not a round number: two 860 mm flights, a gap and the clearances", () => {
    const issue = validateArchitecture(buildSampleHouse()).find((i) => i.id === "arch.stair.fit.gf_room_stair")!;
    expect(issue.message).toContain("1.9 m wide");
    expect(issue.message).not.toContain("1.6 m wide");
  });

  it("warns when even a switchback cannot fit the climb", () => {
    const model = buildSampleHouse();
    const tiny: HouseModel = {
      ...model,
      elements: {
        ...model.elements,
        l1_room_stair: {
          ...model.elements["l1_room_stair"]!,
          polygon: [
            { x: 200, y: 6600 },
            { x: 1400, y: 6600 },
            { x: 1400, y: 7700 },
            { x: 200, y: 7700 },
          ],
        } as (typeof model.elements)[string],
      },
    };
    expect(validateArchitecture(tiny).some((i) => i.id === "arch.stair.fit.l1_room_stair")).toBe(true);
  });

  it("stays quiet when the stair room is long enough", () => {
    // A stair room the walls enclose, 2.9 m by 5.4 m, on both storeys: a straight 15-riser climb fits.
    const reduce = createReduce(architectureCommands);
    let model = reduce(createEmptyHouse(), { type: "level.add", payload: { level: { id: "up", name: "Upper", elevationMm: 2700, heightMm: 2700, order: 1 } } });
    const corners = [{ x: 0, y: 0 }, { x: 2900, y: 0 }, { x: 2900, y: 5400 }, { x: 0, y: 5400 }];
    for (const levelId of [model.levels[0]!.id, "up"]) {
      corners.forEach((a, i) => {
        model = reduce(model, { type: "architecture.addWall", payload: { id: `${levelId}_w${i}`, levelId, a, b: corners[(i + 1) % 4]!, thicknessMm: 100, wallRole: "internal" } });
      });
      model = reduce(model, {
        type: "architecture.addRoom",
        payload: { id: `${levelId}_stair`, levelId, name: "Stair", roomType: "stair", polygon: [{ x: 50, y: 50 }, { x: 2850, y: 50 }, { x: 2850, y: 5350 }, { x: 50, y: 5350 }] },
      });
    }
    expect(validateArchitecture(model).some((i) => i.id.startsWith("arch.stair.fit."))).toBe(false);
  });
});
