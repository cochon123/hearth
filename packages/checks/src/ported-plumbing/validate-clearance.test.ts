import { describe, expect, it } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import { importHouse } from "@hearth/model/adapter";
import { validateClearances, validatePlumbing } from "./helpers";
import type { PlumbingFixtureElement } from "@/systems/plumbing/elements";
import type { HouseModel } from "@/core/model/types";
import { buildSampleHouse } from "@/systems/sample";

function fixture(
  id: string,
  levelId: string,
  fixtureType: PlumbingFixtureElement["fixtureType"],
  position: { x: number; y: number },
  rotation = 0,
): PlumbingFixtureElement {
  return {
    id,
    kind: "plumbing.fixture",
    systemId: "plumbing",
    levelId,
    name: id,
    fixtureType,
    position,
    rotation,
    dfu: 1,
    sfu: 1,
    hot: true,
    cold: true,
    heightMm: 800,
    elevationMm: 0,
  };
}

function houseWith(
  mutate: (model: HouseModel, levelId: string) => void,
): HouseModel {
  const model = createEmptyHouse();
  const levelId = model.levels[0]!.id;
  mutate(model, levelId);
  return model;
}

/** A bathroom the walls enclose: the check reads the building the walls make, so the room is the space four walls round it. */
function addRoom(model: HouseModel, levelId: string) {
  const corners = [{ x: 0, y: 0 }, { x: 2400, y: 0 }, { x: 2400, y: 2400 }, { x: 0, y: 2400 }];
  corners.forEach((a, i) => {
    const id = `bath_w${i}`;
    model.elements[id] = { id, kind: "wall", systemId: "architecture", levelId, a, b: corners[(i + 1) % 4]!, thicknessMm: 100, heightMm: 2700, isLoadBearing: false, wallRole: "internal" } as HouseModel["elements"][string];
  });
  model.elements["bath_1"] = {
    id: "bath_1",
    kind: "room",
    systemId: "architecture",
    levelId,
    name: "Bathroom",
    roomType: "bathroom",
    polygon: [{ x: 50, y: 50 }, { x: 2350, y: 50 }, { x: 2350, y: 2350 }, { x: 50, y: 2350 }],
  } as HouseModel["elements"][string];
}

describe("fixture clearances", () => {
  it("flags two fixtures drawn on top of each other", () => {
    const model = houseWith((m, levelId) => {
      addRoom(m, levelId);
      m.elements["wc"] = fixture("wc", levelId, "toilet", { x: 500, y: 500 });
      m.elements["lav"] = fixture("lav", levelId, "lavatory", { x: 600, y: 550 });
    });
    const issues = validateClearances(model);
    expect(issues.some((i) => i.severity === "error" && i.code === "plumbing.fixture.overlap")).toBe(true);
  });

  it("warns when a toilet has no elbow room", () => {
    const model = houseWith((m, levelId) => {
      addRoom(m, levelId);
      m.elements["wc"] = fixture("wc", levelId, "toilet", { x: 500, y: 500 });
      m.elements["lav"] = fixture("lav", levelId, "lavatory", { x: 1100, y: 500 });
    });
    const issues = validateClearances(model);
    expect(issues.some((i) => i.code === "plumbing.fixture.crowded")).toBe(true);
  });

  it("warns when a fixture spills outside its room", () => {
    const model = houseWith((m, levelId) => {
      addRoom(m, levelId);
      m.elements["tub"] = fixture("tub", levelId, "bathtub", { x: 2200, y: 1200 });
    });
    const issues = validateClearances(model);
    expect(issues.some((i) => i.code === "plumbing.fixture.fit")).toBe(true);
  });

  it("does not hold a fixture that sits outside every room: the importer leaves it out and says why", () => {
    // The old check's `plumbing.fixture.outside`: a fixture stands in a space, or it is not in the building at all.
    const model = houseWith((m, levelId) => {
      addRoom(m, levelId);
      m.elements["wc"] = fixture("wc", levelId, "toilet", { x: 9000, y: 9000 });
    });
    const imported = importHouse({ ...model, elements: { ...model.elements } });
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.history.losses.some((l) => l.at === "elements/wc" && l.code === "fixture.outside-space")).toBe(true);
    expect(validateClearances(model).some((i) => i.code === "plumbing.fixture.outside")).toBe(false);
  });

  it("ignores floor drains tucked under washers", () => {
    const model = houseWith((m, levelId) => {
      addRoom(m, levelId);
      m.elements["wm"] = fixture("wm", levelId, "washing-machine", { x: 800, y: 800 });
      m.elements["fd"] = fixture("fd", levelId, "floor-drain", { x: 800, y: 800 });
    });
    expect(validateClearances(model)).toEqual([]);
  });

  it("finds no collisions in the shipped sample", () => {
    const issues = validatePlumbing(buildSampleHouse());
    expect(issues.filter((i) => i.code === "plumbing.fixture.overlap")).toEqual([]);
  });
});
