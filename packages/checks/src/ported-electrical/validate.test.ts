import { compile } from "@hearth/compiler";
import { checkElectrical, sourceOf } from "../index";
import { withWalls } from "../ported-helpers";
import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import { electricalCommands } from "@/systems/electrical/commands";
import { validateElectrical } from "./helpers";
import { isElectricalDevice } from "@/systems/electrical/elements";

const reduce = createReduce({ ...architectureCommands, ...electricalCommands });

function livingWithPanel() {
  const empty = createEmptyHouse();
  const levelId = empty.levels[0]!.id;
  let model = empty;
  model = reduce(model, {
    type: "architecture.addWall",
    payload: { id: "w_n", levelId, a: { x: 0, y: 0 }, b: { x: 8000, y: 0 } },
  });
  model = reduce(model, {
    type: "architecture.addWall",
    payload: { id: "w_e", levelId, a: { x: 8000, y: 0 }, b: { x: 8000, y: 4000 } },
  });
  model = reduce(model, {
    type: "architecture.addWall",
    payload: { id: "w_s", levelId, a: { x: 0, y: 4000 }, b: { x: 8000, y: 4000 } },
  });
  model = reduce(model, {
    type: "architecture.addWall",
    payload: { id: "w_w", levelId, a: { x: 0, y: 4000 }, b: { x: 0, y: 0 } },
  });
  model = reduce(model, {
    type: "architecture.addRoom",
    payload: {
      id: "living",
      levelId,
      name: "Living",
      roomType: "living",
      polygon: [
        { x: 0, y: 0 },
        { x: 8000, y: 0 },
        { x: 8000, y: 4000 },
        { x: 0, y: 4000 },
      ],
    },
  });
  model = reduce(model, {
    type: "architecture.addDoor",
    payload: { id: "door_1", levelId, wallId: "w_s", offsetMm: 400, widthMm: 900 },
  });
  return { model, levelId };
}

describe("validateElectrical", () => {
  it("warns when no panel is present", () => {
    const empty = createEmptyHouse();
    const issues = validateElectrical(empty);
    expect(issues.some((i) => i.id === "electrical.panel.absent")).toBe(true);
  });

  it("does not accept a room id as an electrical circuit assignment", () => {
    const { model, levelId } = livingWithPanel();
    let withDevice = reduce(model, {
      type: "electrical.addDevice",
      payload: { id: "light_wrong_circuit", levelId, deviceType: "ceiling-light", position: { x: 4000, y: 2000 } },
    });
    const device = withDevice.elements.light_wrong_circuit;
    if (!device || !isElectricalDevice(device)) throw new Error("electrical test device missing");
    withDevice = {
      ...withDevice,
      elements: { ...withDevice.elements, light_wrong_circuit: { ...device, circuitId: "living" } },
    };
    expect(validateElectrical(withDevice).some((issue) => issue.id === "electrical.device.uncircuited.light_wrong_circuit")).toBe(true);
  });

  it("blocks receptacle spacing violations in a habitable room", () => {
    const { model, levelId } = livingWithPanel();
    const withOne = reduce(model, {
      type: "electrical.addDevice",
      payload: {
        id: "rec_1",
        levelId,
        deviceType: "receptacle",
        position: { x: 200, y: 0 },
        wallId: "w_n",
        offsetMm: 200,
      },
    });
    const issues = validateElectrical(withOne);
    expect(issues.some((i) => i.id.includes("electrical.receptacle.spacing"))).toBe(true);
    const spacing = issues.find((i) => i.id.includes("electrical.receptacle.spacing"));
    expect(spacing?.severity).toBe("error");
    expect(spacing?.fix?.type).toBe("electrical.autoPlace");
    expect(spacing?.fix?.payload).toMatchObject({ levelId, roomId: "living" });
  });

  it("does not apply indoor receptacle spacing to a space open to the sky", () => {
    const { model } = livingWithPanel();
    const room = model.elements.living;
    if (!room || room.kind !== "room") throw new Error("living room fixture missing");
    const patio: HouseModel = {
      ...model,
      elements: {
        ...model.elements,
        living: { ...room, roomType: "other", tags: ["envelope:open-to-sky"] },
      },
    };

    const source = sourceOf(withWalls(patio))!;
    const doc = structuredClone(source.doc);
    doc.spaces[source.ids.rooms.get("living")!]!.intent = "open-to-sky";
    expect(checkElectrical(compile(doc)).some((i) => i.id === "electrical.receptacle.spacing.living")).toBe(false);
  });

  it("errors when a kitchen receptacle is not GFCI", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = reduce(empty, {
      type: "architecture.addRoom",
      payload: {
        id: "kit",
        levelId,
        name: "Kitchen",
        roomType: "kitchen",
        polygon: [
          { x: 0, y: 0 },
          { x: 4000, y: 0 },
          { x: 4000, y: 4000 },
          { x: 0, y: 4000 },
        ],
      },
    });
    model = reduce(model, {
      type: "electrical.addDevice",
      payload: {
        id: "rec_k",
        levelId,
        deviceType: "receptacle",
        position: { x: 2000, y: 2000 },
      },
    });
    const issues = validateElectrical(model);
    expect(issues.some((i) => i.id === "electrical.gfci.missing.rec_k")).toBe(true);
  });

  it("errors when continuous load exceeds 80 % of the breaker", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = reduce(empty, {
      type: "electrical.addPanel",
      payload: { id: "p1", levelId, position: { x: 0, y: 0 }, name: "Main" },
    });
    model = reduce(model, {
      type: "electrical.addCircuit",
      payload: { id: "c1", panelId: "p1", breakerAmps: 15, poles: 1, label: "Lights", slot: 1 },
    });
    model = reduce(model, {
      type: "electrical.addDevice",
      payload: {
        id: "d1",
        levelId,
        deviceType: "ceiling-light",
        position: { x: 100, y: 100 },
        circuitId: "c1",
        wattsOrVa: 2000,
      },
    });
    const issues = validateElectrical(model);
    expect(issues.some((i) => i.id === "electrical.circuit.overload.c1")).toBe(true);
  });

  it("errors on a 20 A breaker with 14 AWG", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = reduce(empty, {
      type: "electrical.addPanel",
      payload: { id: "p1", levelId, position: { x: 0, y: 0 }, name: "Main" },
    });
    model = reduce(model, {
      type: "electrical.addCircuit",
      payload: {
        id: "c1",
        panelId: "p1",
        breakerAmps: 20,
        poles: 1,
        wireGauge: 14,
        label: "SA",
        slot: 1,
      },
    });
    const issues = validateElectrical(model);
    expect(issues.some((i) => i.id === "electrical.circuit.gauge.c1")).toBe(true);
  });

  it("blocks a device without an assigned circuit", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const model = reduce(empty, {
      type: "electrical.addDevice",
      payload: {
        id: "sw1",
        levelId,
        deviceType: "switch",
        position: { x: 100, y: 100 },
      },
    });
    const issues = validateElectrical(model);
    expect(issues.find((i) => i.id === "electrical.device.uncircuited.sw1")?.severity).toBe("error");
  });

  it("warns when a room has no lighting outlet", () => {
    const { model } = livingWithPanel();
    const issues = validateElectrical(model);
    expect(issues.some((i) => i.id === "electrical.room.nolight.living")).toBe(true);
  });

  it("notes a room without a switch near the door", () => {
    const { model, levelId } = livingWithPanel();
    const withLight = reduce(model, {
      type: "electrical.addDevice",
      payload: {
        id: "lt1",
        levelId,
        deviceType: "ceiling-light",
        position: { x: 4000, y: 2000 },
      },
    });
    const issues = validateElectrical(withLight);
    expect(issues.some((i) => i.id === "electrical.room.noswitch.living")).toBe(true);
  });

  it("errors when a bedroom has no smoke detector", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const model = reduce(empty, {
      type: "architecture.addRoom",
      payload: {
        id: "bed",
        levelId,
        name: "Bedroom",
        roomType: "bedroom",
        polygon: [
          { x: 0, y: 0 },
          { x: 4000, y: 0 },
          { x: 4000, y: 4000 },
          { x: 0, y: 4000 },
        ],
      },
    });
    const issues = validateElectrical(model);
    expect(issues.some((i) => i.id === "electrical.smoke.bedroom.bed")).toBe(true);
    expect(issues.some((i) => i.id.startsWith("electrical.co.level."))).toBe(true);
  });

  it("blocks a kitchen that lacks the two required 20 A small-appliance circuits", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = reduce(empty, {
      type: "architecture.addRoom",
      payload: {
        id: "kit",
        levelId,
        name: "Kitchen",
        roomType: "kitchen",
        polygon: [
          { x: 0, y: 0 },
          { x: 4000, y: 0 },
          { x: 4000, y: 4000 },
          { x: 0, y: 4000 },
        ],
      },
    });
    model = reduce(model, {
      type: "electrical.addPanel",
      payload: { id: "p1", levelId, position: { x: 0, y: 0 }, name: "Main" },
    });
    const issues = validateElectrical(model);
    expect(issues.find((i) => i.id === "electrical.kitchen.sa.kit")?.severity).toBe("error");
  });

  it("errors when panel spaces are exceeded", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = reduce(empty, {
      type: "electrical.addPanel",
      payload: { id: "p1", levelId, position: { x: 0, y: 0 }, name: "Main", spaces: 2 },
    });
    model = reduce(model, {
      type: "electrical.addCircuit",
      payload: { id: "c1", panelId: "p1", breakerAmps: 20, poles: 1, label: "A", slot: 1 },
    });
    model = reduce(model, {
      type: "electrical.addCircuit",
      payload: { id: "c2", panelId: "p1", breakerAmps: 20, poles: 1, label: "B", slot: 2 },
    });
    model = reduce(model, {
      type: "electrical.addCircuit",
      payload: { id: "c3", panelId: "p1", breakerAmps: 20, poles: 2, label: "C", slot: 3 },
    });
    const issues = validateElectrical(model);
    expect(issues.some((i) => i.id === "electrical.panel.spaces.p1")).toBe(true);
  });

  it("errors when a receptacle near a sink is not GFCI", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model: HouseModel = reduce(empty, {
      type: "electrical.addDevice",
      payload: {
        id: "rec_sink",
        levelId,
        deviceType: "receptacle",
        position: { x: 100, y: 100 },
      },
    });
    model = {
      ...model,
      elements: {
        ...model.elements,
        sink_1: {
          id: "sink_1",
          kind: "plumbing.fixture",
          systemId: "plumbing",
          levelId,
          fixtureType: "lavatory",
          rotation: 0,
          position: { x: 200, y: 100 },
        } as unknown as HouseElement,
      },
    };
    const rec = model.elements["rec_sink"];
    expect(rec && isElectricalDevice(rec)).toBe(true);
    const issues = validateElectrical(model);
    expect(issues.some((i) => i.id === "electrical.gfci.wet.rec_sink")).toBe(true);
  });
});
