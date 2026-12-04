import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { architectureCommands } from "@/systems/architecture/commands";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import type { HouseElement } from "@/core/model/elements";
import { electricalCommands } from "./commands";
import { autoCircuit, autoPlaceReceptacles, autoWire } from "./auto";
import { isElectricalCircuit, isElectricalDevice, isElectricalPanel, isElectricalWireRun } from "./elements";
import { spacingOffsets } from "./geometry";
import { RECEPTACLE_TYPES } from "./catalog";
import { receptacleSpacingGaps } from "./spacing";
import { electricalFindings as validateElectrical } from "@hearth/checks";
import { inspectServiceRun } from "@/systems/services";
import { twoStorey } from "@/systems/services/fixtures";
import { levelsBetween, riserPoint, serviceSpace } from "@/systems/services";

const reduce = createReduce({ ...architectureCommands, ...electricalCommands });

function applyAll(model: HouseModel, commands: { type: string; payload: unknown }[]): HouseModel {
  let next = model;
  for (const c of commands) next = reduce(next, c as Parameters<typeof reduce>[1]);
  return next;
}

function rectHouse(opts?: { roomType?: "living" | "kitchen" | "bathroom" | "bedroom" | "laundry"; w?: number; h?: number; door?: boolean }) {
  const empty = createEmptyHouse();
  const levelId = empty.levels[0]!.id;
  const w = opts?.w ?? 4000;
  const h = opts?.h ?? 4000;
  const roomType = opts?.roomType ?? "living";
  let model = empty;
  model = reduce(model, {
    type: "architecture.addWall",
    payload: { id: "w_n", levelId, a: { x: 0, y: 0 }, b: { x: w, y: 0 } },
  });
  model = reduce(model, {
    type: "architecture.addWall",
    payload: { id: "w_e", levelId, a: { x: w, y: 0 }, b: { x: w, y: h } },
  });
  model = reduce(model, {
    type: "architecture.addWall",
    payload: { id: "w_s", levelId, a: { x: 0, y: h }, b: { x: w, y: h } },
  });
  model = reduce(model, {
    type: "architecture.addWall",
    payload: { id: "w_w", levelId, a: { x: 0, y: h }, b: { x: 0, y: 0 } },
  });
  model = reduce(model, {
    type: "architecture.addRoom",
    payload: {
      id: "room_1",
      levelId,
      name: roomType,
      roomType,
      polygon: [
        { x: 0, y: 0 },
        { x: w, y: 0 },
        { x: w, y: h },
        { x: 0, y: h },
      ],
    },
  });
  if (opts?.door) {
    model = reduce(model, {
      type: "architecture.addDoor",
      payload: { id: "door_1", levelId, wallId: "w_s", offsetMm: 400, widthMm: 900 },
    });
  }
  return { model, levelId, w, h };
}

function devicesOf(model: HouseModel) {
  return Object.values(model.elements).filter(isElectricalDevice);
}

describe("spacingOffsets", () => {
  it("skips walls shorter than the minimum", () => {
    expect(spacingOffsets(500, { maxFromEndMm: 1800, minLengthMm: 600 })).toEqual([]);
  });

  it("places one fitting at the centre of a short wall space", () => {
    expect(spacingOffsets(2000, { maxFromEndMm: 1800, minLengthMm: 600 })).toEqual([1000]);
  });

  it("covers both ends of a 4 m wall", () => {
    const pts = spacingOffsets(4000, { maxFromEndMm: 1800, minLengthMm: 600, cornerMm: 300 });
    expect(pts[0]).toBeLessThanOrEqual(1800);
    expect(4000 - pts[pts.length - 1]!).toBeLessThanOrEqual(1800);
    expect(pts.length).toBeGreaterThanOrEqual(2);
  });
});

describe("autoPlaceReceptacles", () => {
  it("places receptacles on habitable walls and a ceiling light", () => {
    const { model, levelId } = rectHouse({ roomType: "living", door: true });
    const next = applyAll(model, autoPlaceReceptacles(model, levelId));
    const devices = devicesOf(next);
    const receptacles = devices.filter((d) => RECEPTACLE_TYPES.has(d.deviceType));
    const lights = devices.filter((d) => d.deviceType === "ceiling-light");
    const switches = devices.filter((d) => d.deviceType === "switch" || d.deviceType === "three-way-switch");
    expect(receptacles.length).toBeGreaterThanOrEqual(4);
    expect(lights.length).toBe(1);
    expect(switches.length).toBeGreaterThanOrEqual(1);
    expect(lights[0]!.controlledByIds ?? switches[0]!.controlledByIds).toBeTruthy();
  });

  it("uses GFCI receptacles in a kitchen at counter spacing", () => {
    const { model, levelId } = rectHouse({ roomType: "kitchen", w: 4800, h: 3600 });
    const next = applyAll(model, autoPlaceReceptacles(model, levelId));
    const gfci = devicesOf(next).filter((d) => d.deviceType === "gfci-receptacle");
    expect(gfci.length).toBeGreaterThanOrEqual(4);
  });

  it("places a bathroom GFCI next to a lavatory fixture", () => {
    const { model, levelId } = rectHouse({ roomType: "bathroom", w: 2400, h: 2400 });
    const withLav: HouseModel = {
      ...model,
      elements: {
        ...model.elements,
        lav_1: {
          id: "lav_1",
          kind: "plumbing.fixture",
          systemId: "plumbing",
          levelId,
          fixtureType: "lavatory",
          position: { x: 400, y: 400 },
        } as unknown as HouseElement,
      },
    };
    const next = applyAll(withLav, autoPlaceReceptacles(withLav, levelId));
    const gfci = devicesOf(next).filter((d) => d.deviceType === "gfci-receptacle");
    expect(gfci.length).toBeGreaterThanOrEqual(1);
  });

  it("places smoke in a bedroom and a CO detector on the level", () => {
    const { model, levelId } = rectHouse({ roomType: "bedroom", door: true });
    const next = applyAll(model, autoPlaceReceptacles(model, levelId));
    const devices = devicesOf(next);
    expect(devices.some((d) => d.deviceType === "smoke-detector")).toBe(true);
    expect(devices.some((d) => d.deviceType === "co-detector")).toBe(true);
  });

  it("is quiet when run twice on the same level", () => {
    const { model, levelId } = rectHouse({ roomType: "living", door: true });
    const once = applyAll(model, autoPlaceReceptacles(model, levelId));
    const twice = applyAll(once, autoPlaceReceptacles(once, levelId));
    expect(devicesOf(twice).length).toBe(devicesOf(once).length);
  });

  it("gap-fills until the spacing validator is silent", () => {
    const { model, levelId } = rectHouse({ roomType: "living", w: 8000, h: 5000, door: true });
    const next = applyAll(model, autoPlaceReceptacles(model, levelId));
    expect(receptacleSpacingGaps(next, "room_1")).toEqual([]);
    expect(validateElectrical(next).some((i) => i.id.includes("electrical.receptacle.spacing"))).toBe(false);
  });
});

describe("autoCircuit", () => {
  it("creates two 20 A kitchen small-appliance circuits", () => {
    const { model, levelId } = rectHouse({ roomType: "kitchen", w: 4800, h: 3600 });
    let next = applyAll(model, autoPlaceReceptacles(model, levelId));
    next = reduce(next, {
      type: "electrical.addPanel",
      payload: { id: "panel_1", levelId, position: { x: 200, y: 200 }, mainAmps: 200, spaces: 40, name: "Main" },
    });
    next = applyAll(next, autoCircuit(next, "panel_1"));
    const circuits = Object.values(next.elements).filter(isElectricalCircuit);
    const sa = circuits.filter((c) => c.breakerAmps === 20 && /small appliance/i.test(c.label));
    expect(sa).toHaveLength(2);
    const kitchenReceps = devicesOf(next).filter((d) => RECEPTACLE_TYPES.has(d.deviceType));
    expect(kitchenReceps.every((d) => d.circuitId)).toBe(true);
  });

  it("assigns 14 AWG to 15 A general circuits and 12 AWG to 20 A", () => {
    const { model, levelId } = rectHouse({ roomType: "living", door: true });
    let next = applyAll(model, autoPlaceReceptacles(model, levelId));
    next = reduce(next, {
      type: "electrical.addPanel",
      payload: { id: "panel_1", levelId, position: { x: 100, y: 100 }, mainAmps: 200, spaces: 40, name: "Main" },
    });
    next = applyAll(next, autoCircuit(next, "panel_1"));
    const circuits = Object.values(next.elements).filter(isElectricalCircuit);
    for (const c of circuits) {
      if (c.breakerAmps === 15) expect(c.wireGauge).toBe(14);
      if (c.breakerAmps === 20) expect(c.wireGauge).toBe(12);
    }
  });

  it("puts a range on a 2-pole 50 A breaker", () => {
    const { model, levelId } = rectHouse({ roomType: "kitchen" });
    let next = reduce(model, {
      type: "electrical.addPanel",
      payload: { id: "panel_1", levelId, position: { x: 100, y: 100 }, mainAmps: 200, spaces: 40, name: "Main" },
    });
    next = reduce(next, {
      type: "electrical.addDevice",
      payload: {
        id: "range_1",
        levelId,
        deviceType: "range-outlet",
        position: { x: 2000, y: 200 },
      },
    });
    next = applyAll(next, autoCircuit(next, "panel_1"));
    const circuits = Object.values(next.elements).filter(isElectricalCircuit);
    const range = circuits.find((c) => c.breakerAmps === 50 && c.poles === 2);
    expect(range).toBeTruthy();
    const device = next.elements["range_1"];
    expect(device && isElectricalDevice(device) && device.circuitId).toBe(range!.id);
  });
});

describe("autoWire", () => {
  it("draws an orthogonal daisy-chain for a circuit", () => {
    const { model, levelId } = rectHouse({ roomType: "living", door: true });
    let next = applyAll(model, autoPlaceReceptacles(model, levelId));
    next = reduce(next, {
      type: "electrical.addPanel",
      payload: { id: "panel_1", levelId, position: { x: 50, y: 50 }, mainAmps: 200, spaces: 40, name: "Main" },
    });
    next = applyAll(next, autoCircuit(next, "panel_1"));
    const circuit = Object.values(next.elements).find(isElectricalCircuit);
    expect(circuit).toBeTruthy();
    next = applyAll(next, autoWire(next, circuit!.id));
    const wires = Object.values(next.elements).filter(isElectricalWireRun);
    expect(wires.length).toBeGreaterThanOrEqual(1);
    expect(wires[0]!.points.length).toBeGreaterThanOrEqual(2);
    expect(wires[0]!.circuitId).toBe(circuit!.id);
  });
});

describe("electrical commands", () => {
  it("adds a panel through the namespaced command", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    const next = reduce(empty, {
      type: "electrical.addPanel",
      payload: { id: "p1", levelId, position: { x: 0, y: 0 }, name: "Main panel" },
    });
    expect(isElectricalPanel(next.elements["p1"]!)).toBe(true);
  });
});

describe("autoWire across storeys", () => {
  it("records the feed even when the panel is directly below its riser", () => {
    let model = twoStorey();
    const riser = riserPoint(model, levelsBetween(model, "g", "u"), "power", { x: 300, y: 3000 });
    expect(riser).toBeTruthy();
    model = reduce(model, { type: "electrical.addPanel", payload: { id: "panel", levelId: "g", position: riser!.point } });
    model = reduce(model, { type: "electrical.addCircuit", payload: { id: "up", panelId: "panel" } });
    model = reduce(model, { type: "electrical.addDevice", payload: { id: "light", levelId: "u", deviceType: "ceiling-light", position: { x: 2000, y: 1500 }, circuitId: "up" } });
    model = applyAll(model, autoWire(model, "up"));
    const wires = Object.values(model.elements).filter(isElectricalWireRun);
    expect(wires.some(wire => wire.levelId === "g")).toBe(true);
    expect(validateElectrical(model).filter(issue => ["electrical.device.unwired", "electrical.wire.disconnected"].includes(issue.code ?? ""))).toEqual([]);
  });

  it("leaves a missing riser unresolved rather than inventing a route upstairs", () => {
    let model = twoStorey();
    model = { ...model, elements: Object.fromEntries(Object.values(model.elements).filter(el => !(el.kind === "wall" && el.levelId === "u")).map(el => [el.id, el])) };
    model = reduce(model, { type: "electrical.addPanel", payload: { id: "panel", levelId: "g", position: { x: 300, y: 3000 } } });
    model = reduce(model, { type: "electrical.addCircuit", payload: { id: "up", panelId: "panel" } });
    model = reduce(model, { type: "electrical.addDevice", payload: { id: "light", levelId: "u", deviceType: "ceiling-light", position: { x: 2000, y: 1500 }, circuitId: "up" } });
    expect(autoWire(model, "up")).toEqual([]);
    expect(validateElectrical(model).some(issue => issue.code === "electrical.device.unwired")).toBe(true);
  });

  it("feeds an upper storey through a riser inside a wall that stands on both", () => {
    let model = twoStorey();
    model = reduce(model, {
      type: "electrical.addPanel",
      payload: { id: "panel_1", levelId: "g", position: { x: 300, y: 3000 }, name: "Main" },
    });
    model = reduce(model, { type: "electrical.addCircuit", payload: { id: "circ_up", panelId: "panel_1", label: "Upstairs" } });
    for (const [id, x, y] of [["dev_a", 2000, 1500], ["dev_b", 6500, 4500]] as const) {
      model = reduce(model, {
        type: "electrical.addDevice",
        payload: { id, levelId: "u", deviceType: "receptacle", position: { x, y }, circuitId: "circ_up" },
      });
    }
    model = applyAll(model, autoWire(model, "circ_up"));
    const wires = Object.values(model.elements).filter(isElectricalWireRun);
    const feed = wires.find((w) => w.levelId === "g")!;
    const upper = wires.find((w) => w.levelId === "u")!;
    expect(feed.points[0]).toEqual({ x: 300, y: 3000 });
    const riser = upper.points[0]!;
    expect(feed.points[feed.points.length - 1]).toEqual(riser);
    for (const levelId of ["g", "u"]) expect(serviceSpace(model, levelId).wallAt(riser)).toBeTruthy();
    expect(wires.flatMap((w) => inspectServiceRun(model, w.levelId, "power", w.points, { depthMm: 0 }))).toEqual([]);
  });
});
