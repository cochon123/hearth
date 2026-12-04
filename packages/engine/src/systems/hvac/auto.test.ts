import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import { createEmptyHouse } from "@/core/samples/empty";
import { createSampleHouse } from "@/core/samples/two-storey";
import { hvacCommands } from "./commands";
import { autoDuct, autoRegisters, autoZone, planDucts, planZones } from "./auto";
import { isHvacDuct, isHvacRegister, isHvacZone, isReturnRegister, isSupplyRegister } from "./elements";
import { seedHvac } from "./seed";
import "./elements";

const reduce = createReduce({ ...architectureCommands, ...hvacCommands });

function applyAll(model: Parameters<typeof reduce>[0], cmds: ReturnType<typeof autoRegisters>) {
  return cmds.reduce((m, c) => reduce(m, c), model);
}

function smallHouse() {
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
        { x: 8000, y: 0 },
        { x: 8000, y: 5000 },
        { x: 0, y: 5000 },
      ],
    },
  });
  m = reduce(m, {
    type: "architecture.addRoom",
    payload: {
      id: "hall",
      levelId,
      name: "Hall",
      roomType: "hall",
      polygon: [
        { x: 0, y: 5000 },
        { x: 8000, y: 5000 },
        { x: 8000, y: 6200 },
        { x: 0, y: 6200 },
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
        { x: 0, y: 6200 },
        { x: 3000, y: 6200 },
        { x: 3000, y: 8000 },
        { x: 0, y: 8000 },
      ],
    },
  });
  m = reduce(m, {
    type: "hvac.addEquipment",
    payload: {
      id: "ah1",
      levelId,
      equipmentType: "air-handler",
      position: { x: 7000, y: 7000 },
      capacityKw: 10.5,
      cfm: 1600,
    },
  });
  return { model: m, levelId };
}

describe("autoRegisters", () => {
  it("places supplies in conditioned rooms and at least one return", () => {
    const { model, levelId } = smallHouse();
    const next = applyAll(model, autoRegisters(model, levelId, "mixed"));
    const regs = Object.values(next.elements).filter(isHvacRegister);
    const supplies = regs.filter(isSupplyRegister);
    const returns = regs.filter(isReturnRegister);
    expect(supplies.length).toBeGreaterThanOrEqual(3);
    expect(returns.length).toBeGreaterThanOrEqual(1);
    expect(supplies.some((r) => r.roomId === "liv")).toBe(true);
    expect(supplies.some((r) => r.roomId === "bath")).toBe(true);
  });

  it("does not duplicate supplies on a second run", () => {
    const { model, levelId } = smallHouse();
    const once = applyAll(model, autoRegisters(model, levelId, "mixed"));
    const twice = applyAll(once, autoRegisters(once, levelId, "mixed"));
    const n1 = Object.values(once.elements).filter(isHvacRegister).length;
    const n2 = Object.values(twice.elements).filter(isHvacRegister).length;
    expect(n2).toBe(n1);
  });
});

describe("autoDuct", () => {
  it("routes a trunk and branches to each supply", () => {
    const { model, levelId } = smallHouse();
    const withRegs = applyAll(model, autoRegisters(model, levelId, "mixed"));
    const ducts = planDucts(withRegs, levelId, "ah1");
    expect(ducts.some((d) => d.ductType === "supply-trunk")).toBe(true);
    expect(ducts.filter((d) => d.ductType === "supply-branch").length).toBeGreaterThanOrEqual(1);
    expect(ducts.every((d) => d.points.length >= 2)).toBe(true);
    const next = applyAll(withRegs, autoDuct(withRegs, levelId, "ah1"));
    expect(Object.values(next.elements).filter(isHvacDuct).length).toBe(ducts.length);
  });
});

describe("autoZone", () => {
  it("creates at least one zone covering conditioned rooms", () => {
    const { model } = smallHouse();
    const zones = planZones(model);
    expect(zones.length).toBeGreaterThanOrEqual(1);
    const ids = zones.flatMap((z) => z.roomIds);
    expect(ids).toContain("liv");
    const next = applyAll(model, autoZone(model));
    expect(Object.values(next.elements).filter(isHvacZone).length).toBe(zones.length);
  });

  it("splits a large primary suite on the sample house", () => {
    const sample = createSampleHouse();
    const zones = planZones(sample);
    expect(zones.some((z) => z.name === "Primary suite")).toBe(true);
    expect(zones.length).toBeGreaterThanOrEqual(3);
  });
});

describe("seedHvac", () => {
  it("overlays plant, registers, ducts, zones, and exhaust on the sample house", () => {
    const sample = createSampleHouse();
    const cmds = seedHvac(sample);
    expect(cmds.length).toBeGreaterThan(0);
    const next = cmds.reduce((m, c) => reduce(m, c), sample);
    const kinds = Object.values(next.elements).map((e) => e.kind);
    expect(kinds).toContain("hvac.equipment");
    expect(kinds).toContain("hvac.register");
    expect(kinds).toContain("hvac.duct");
    expect(kinds).toContain("hvac.zone");
    expect(kinds).toContain("hvac.thermostat");
    const eq = Object.values(next.elements).filter((e) => e.kind === "hvac.equipment");
    expect(eq.some((e) => "equipmentType" in e && e.equipmentType === "air-handler")).toBe(true);
    expect(eq.some((e) => "equipmentType" in e && e.equipmentType === "exhaust-fan")).toBe(true);
    expect(eq.some((e) => "equipmentType" in e && e.equipmentType === "range-hood")).toBe(true);
  });
});
