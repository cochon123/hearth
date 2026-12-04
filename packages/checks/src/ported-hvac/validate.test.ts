import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import { createEmptyHouse } from "@/core/samples/empty";
import { hvacCommands } from "@/systems/hvac/commands";
import { validateHvac } from "./helpers";
import { isHvacDuct } from "@/systems/hvac/elements";
import { ductDepthMm } from "@/systems/hvac/reroute";
import { twoStorey } from "@/systems/services/fixtures";
import "@/systems/hvac/elements";

const reduce = createReduce({ ...architectureCommands, ...hvacCommands });

function roomsHouse() {
  const empty = createEmptyHouse();
  const levelId = empty.levels[0]!.id;
  let m = empty;
  m = reduce(m, {
    type: "architecture.addRoom",
    payload: {
      id: "liv",
      levelId,
      name: "Living",
      roomType: "living",
      polygon: [
        { x: 0, y: 0 },
        { x: 6000, y: 0 },
        { x: 6000, y: 5000 },
        { x: 0, y: 5000 },
      ],
    },
  });
  m = reduce(m, {
    type: "architecture.addRoom",
    payload: {
      id: "bath",
      levelId,
      name: "Bath",
      roomType: "bathroom",
      polygon: [
        { x: 6000, y: 0 },
        { x: 9000, y: 0 },
        { x: 9000, y: 2500 },
        { x: 6000, y: 2500 },
      ],
    },
  });
  m = reduce(m, {
    type: "architecture.addRoom",
    payload: {
      id: "kit",
      levelId,
      name: "Kitchen",
      roomType: "kitchen",
      polygon: [
        { x: 6000, y: 2500 },
        { x: 9000, y: 2500 },
        { x: 9000, y: 5000 },
        { x: 6000, y: 5000 },
      ],
    },
  });
  // The old drawing had rooms and one wall; a building has the walls that close them.
  for (const [id, a, b, wallRole] of [
    ["ext_n", { x: 0, y: 0 }, { x: 9000, y: 0 }, "external"],
    ["ext_e", { x: 9000, y: 0 }, { x: 9000, y: 5000 }, "external"],
    ["ext_s", { x: 9000, y: 5000 }, { x: 0, y: 5000 }, "external"],
    ["ext_w", { x: 0, y: 5000 }, { x: 0, y: 0 }, "external"],
    ["div_v", { x: 6000, y: 0 }, { x: 6000, y: 5000 }, "internal"],
    ["div_h", { x: 6000, y: 2500 }, { x: 9000, y: 2500 }, "internal"],
  ] as const) {
    m = reduce(m, { type: "architecture.addWall", payload: { id, levelId, a, b, wallRole } });
  }
  return { model: m, levelId };
}

describe("validateHvac (the building's)", () => {
  it("blocks a conditioned room without supply", () => {
    const { model } = roomsHouse();
    const issues = validateHvac(model);
    expect(issues.some((i) => i.id.includes("hvac.room.no-supply.liv") && i.severity === "error")).toBe(true);
  });

  it("does not require a supply register in an open-sky patio", () => {
    const { model } = roomsHouse();
    const living = model.elements.liv;
    if (!living || living.kind !== "room") throw new Error("living room fixture missing");
    model.elements.patio = { ...living, id: "patio", name: "Private Patio", roomType: "other", tags: ["envelope:open-to-sky"] };
    expect(validateHvac(model).some((issue) => issue.id.includes("hvac.room.no-supply.patio"))).toBe(false);
  });

  it("blocks when a conditioned level has no return", () => {
    const { model, levelId } = roomsHouse();
    const withSupply = reduce(model, {
      type: "hvac.addRegister",
      payload: {
        id: "sup1",
        levelId,
        registerType: "supply-floor",
        position: { x: 2000, y: 2000 },
        roomId: "liv",
        cfmDesign: 200,
      },
    });
    const issues = validateHvac(withSupply);
    expect(issues.some((i) => i.id.includes("hvac.level.no-return") && i.severity === "error")).toBe(true);
  });

  it("notes when room CFM is under 80% of design", () => {
    const { model, levelId } = roomsHouse();
    let m = reduce(model, {
      type: "hvac.addRegister",
      payload: {
        id: "sup1",
        levelId,
        registerType: "supply-floor",
        position: { x: 2000, y: 2000 },
        roomId: "liv",
        cfmDesign: 10,
      },
    });
    m = reduce(m, {
      type: "hvac.addRegister",
      payload: {
        id: "ret1",
        levelId,
        registerType: "return-wall",
        position: { x: 1000, y: 4000 },
        roomId: "liv",
        cfmDesign: 200,
      },
    });
    const issues = validateHvac(m);
    expect(issues.some((i) => i.id.includes("hvac.room.low-cfm.liv"))).toBe(true);
  });

  it("errors when plant is undersized and warns when oversized", () => {
    const { model, levelId } = roomsHouse();
    const small = reduce(model, {
      type: "hvac.addEquipment",
      payload: {
        id: "tiny",
        levelId,
        equipmentType: "air-handler",
        position: { x: 100, y: 100 },
        capacityKw: 0.2,
      },
    });
    expect(validateHvac(small).some((i) => i.id === "hvac.equipment.undersized")).toBe(true);

    const huge = reduce(model, {
      type: "hvac.addEquipment",
      payload: {
        id: "huge",
        levelId,
        equipmentType: "air-handler",
        position: { x: 100, y: 100 },
        capacityKw: 80,
      },
    });
    expect(validateHvac(huge).some((i) => i.id === "hvac.equipment.oversized")).toBe(true);
  });

  it("warns when a zone has no thermostat", () => {
    const { model, levelId } = roomsHouse();
    const zoned = reduce(model, {
      type: "hvac.addZone",
      payload: { id: "z1", levelId, name: "Main", roomIds: ["liv"] },
    });
    expect(validateHvac(zoned).some((i) => i.id.includes("hvac.zone.no-stat"))).toBe(true);
  });

  it("notes a thermostat on an exterior wall or near a supply", () => {
    const { model, levelId } = roomsHouse();
    let m = reduce(model, {
      type: "hvac.addRegister",
      payload: {
        id: "sup1",
        levelId,
        registerType: "supply-floor",
        position: { x: 2500, y: 400 },
        cfmDesign: 150,
      },
    });
    m = reduce(m, {
      type: "hvac.addThermostat",
      payload: {
        id: "t1",
        levelId,
        position: { x: 2500, y: 500 },
        wallId: "ext_n",
        offsetMm: 2500,
      },
    });
    const issues = validateHvac(m);
    expect(issues.some((i) => i.id.includes("hvac.stat.exterior"))).toBe(true);
    expect(issues.some((i) => i.id.includes("hvac.stat.near-supply"))).toBe(true);
  });

  it("blocks bathrooms without exhaust and notes kitchens without a hood", () => {
    const { model } = roomsHouse();
    const issues = validateHvac(model);
    expect(issues.some((i) => i.id.includes("hvac.bath.no-fan") && i.severity === "error")).toBe(true);
    expect(issues.some((i) => i.id.includes("hvac.kitchen.no-hood"))).toBe(true);
  });

  it("does not let a fan on another storey serve a bathroom below it", () => {
    const { model } = roomsHouse();
    let m = reduce(model, {
      type: "level.add",
      payload: { level: { id: "lvl_up", name: "Upper", order: 1, elevationMm: 3000, heightMm: 2700 } },
    });
    m = reduce(m, {
      type: "hvac.addEquipment",
      payload: { id: "fan_up", levelId: "lvl_up", equipmentType: "exhaust-fan", position: { x: 7500, y: 1200 } },
    });
    const issues = validateHvac(m);
    expect(issues.some((i) => i.id.includes("hvac.bath.no-fan") && i.elementIds.includes("bath"))).toBe(true);
  });

  it("errors when a mini-split head has no outdoor unit", () => {
    const { model, levelId } = roomsHouse();
    const m = reduce(model, {
      type: "hvac.addEquipment",
      payload: {
        id: "head",
        levelId,
        equipmentType: "mini-split-indoor",
        position: { x: 2000, y: 2000 },
        capacityKw: 3.5,
      },
    });
    expect(validateHvac(m).some((i) => i.id === "hvac.minisplit.no-outdoor")).toBe(true);
  });

  it("accepts a ductless mini-split head as room supply without a return duct", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = reduce(empty, {
      type: "architecture.addRoom",
      payload: {
        id: "liv", levelId, name: "Living", roomType: "living",
        polygon: [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 5000 }, { x: 0, y: 5000 }],
      },
    });
    model = reduce(model, {
      type: "hvac.addEquipment",
      payload: { id: "head", levelId, equipmentType: "mini-split-indoor", position: { x: 3000, y: 2500 }, capacityKw: 3.5 },
    });
    model = reduce(model, {
      type: "hvac.addEquipment",
      payload: { id: "outdoor", levelId, equipmentType: "mini-split-outdoor", position: { x: 8000, y: 2500 }, capacityKw: 3.5 },
    });

    const issues = validateHvac(model);
    expect(issues.some((issue) => issue.id === "hvac.room.no-supply.liv")).toBe(false);
    expect(issues.some((issue) => issue.id === `hvac.level.no-return.${levelId}`)).toBe(false);
  });

  it("counts a register for the room it is drawn in, whatever room it says it serves", () => {
    // The building has no label of the room a register serves: it serves the room it stands in. The old findings that the label and the drawing disagree cannot arise.
    const { model, levelId } = roomsHouse();
    const m = reduce(model, {
      type: "hvac.addRegister",
      payload: { id: "sup1", levelId, registerType: "supply-floor", position: { x: 7000, y: 1000 }, roomId: "liv", cfmDesign: 200 },
    });
    const issues = validateHvac(m);
    expect(issues.some((i) => i.id.includes("hvac.register.room"))).toBe(false);
    // position (bath) governs airflow: living still has no supply
    expect(issues.some((i) => i.id.includes("hvac.room.no-supply.liv"))).toBe(true);
    expect(issues.some((i) => i.id.includes("hvac.room.no-supply.bath"))).toBe(false);
  });

  it("counts a register hung on a wall face for the room that face is in", () => {
    const { model, levelId } = roomsHouse();
    const m = reduce(model, {
      type: "hvac.addRegister",
      payload: { id: "sup1", levelId, registerType: "supply-wall", position: { x: 100, y: 2000 }, roomId: "liv", cfmDesign: 200 },
    });
    const issues = validateHvac(m);
    expect(issues.some((i) => i.id.includes("hvac.room.no-supply.liv"))).toBe(false);
    expect(issues.some((i) => i.id.includes("hvac.register.room"))).toBe(false);
  });

  it("flags long runs and long flex branches", () => {
    const { model, levelId } = roomsHouse();
    let m = reduce(model, {
      type: "hvac.addDuct",
      payload: {
        id: "long",
        levelId,
        points: [
          { x: 0, y: 0 },
          { x: 30000, y: 0 },
        ],
        ductType: "supply-trunk",
        diameterMm: 200,
      },
    });
    m = reduce(m, {
      type: "hvac.addDuct",
      payload: {
        id: "flex",
        levelId,
        points: [
          { x: 0, y: 1000 },
          { x: 9000, y: 1000 },
        ],
        ductType: "supply-branch",
        material: "flex",
        diameterMm: 150,
      },
    });
    const issues = validateHvac(m);
    expect(issues.some((i) => i.id.includes("hvac.duct.long.long"))).toBe(true);
    expect(issues.some((i) => i.id.includes("hvac.duct.flex-long.flex"))).toBe(true);
    expect(Object.values(m.elements).some(isHvacDuct)).toBe(true);
  });

  it("warns when a duct is undersized for downstream CFM", () => {
    const { model, levelId } = roomsHouse();
    let m = reduce(model, {
      type: "hvac.addRegister",
      payload: {
        id: "sup1",
        levelId,
        registerType: "supply-ceiling",
        position: { x: 4000, y: 2000 },
        cfmDesign: 900,
      },
    });
    m = reduce(m, {
      type: "hvac.addDuct",
      payload: {
        id: "tiny-duct",
        levelId,
        points: [
          { x: 0, y: 2000 },
          { x: 4000, y: 2000 },
        ],
        ductType: "supply-branch",
        diameterMm: 100,
        toId: "sup1",
      },
    });
    expect(validateHvac(m).some((i) => i.id.includes("hvac.duct.undersized"))).toBe(true);
  });
});

describe("duct routes", () => {
  it("flags a duct across the stair opening and reroutes it around", () => {
    const m = reduce(twoStorey(), {
      type: "hvac.addDuct",
      payload: {
        id: "across",
        levelId: "g",
        points: [
          { x: 4600, y: 3500 },
          { x: 4600, y: 1500 },
          { x: 7000, y: 1500 },
        ],
        ductType: "supply-branch",
        diameterMm: 150,
      },
    });
    const issue = validateHvac(m).find((i) => i.id === "hvac.duct.route.opening.across");
    expect(issue?.severity).toBe("error");
    // the fix carries the path the building judged lawful, and lays the run on it
    expect(issue?.fix).toMatchObject({ type: "hvac.rerouteDuct", payload: { id: "across" } });
    expect((issue!.fix!.payload as { points?: unknown[] }).points?.length).toBeGreaterThan(1);
    const fixed = reduce(m, issue!.fix!);
    expect(validateHvac(fixed).filter((i) => i.id.startsWith("hvac.duct.route"))).toEqual([]);
  });

  it("warns that a duct deeper than the floor framing needs a dropped ceiling", () => {
    const m = reduce(twoStorey(), {
      type: "hvac.addDuct",
      payload: {
        id: "deep",
        levelId: "g",
        points: [
          { x: 500, y: 2000 },
          { x: 3500, y: 2000 },
        ],
        ductType: "supply-trunk",
        diameterMm: 350,
      },
    });
    const issue = validateHvac(m).find((i) => i.code === "hvac.duct.bulkhead");
    expect(issue?.severity).toBe("warning");
    expect(issue?.message).toContain("Living");
  });

  it("lays out ducts under an upper floor that fit the framing and stay indoors", () => {
    let m = reduce(twoStorey(), {
      type: "hvac.addEquipment",
      payload: { id: "ahu", levelId: "g", equipmentType: "air-handler", position: { x: 7500, y: 5500 } },
    });
    m = reduce(m, { type: "hvac.autoRegisters", payload: { levelId: "g" } });
    m = reduce(m, { type: "hvac.autoDuct", payload: { levelId: "g", equipmentId: "ahu" } });
    const ducts = Object.values(m.elements).filter(isHvacDuct);
    expect(ducts.length).toBeGreaterThan(1);
    for (const duct of ducts) expect(ductDepthMm(duct)).toBeLessThanOrEqual(275);
    const routeIssues = validateHvac(m).filter((i) => /^hvac\.duct\.(route|envelope|unheated|bulkhead)/.test(i.id));
    expect(routeIssues).toEqual([]);
  });
});
