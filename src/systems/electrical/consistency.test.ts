import { buildingRooms } from "@hearth/engine/src/core/building-rooms";
import { importHouse } from "@hearth/model/adapter";
import { supplyRegistersForRoom } from "@/systems/hvac/auto";
import { isHvacRegister } from "@/systems/hvac/elements";
import { reduceCore } from "@/core/commands/reducer";
import { roomCentroid } from "@/systems/electrical/geometry";
import { beforeAll, describe, expect, it } from "vitest";
import { pointInPolygon } from "@/core/geometry/polygons";
import { parseHouseModel } from "@/core/model/schema";
import type { HouseModel } from "@/core/model/types";
import { isRoom, isWall, isDoor, isWindow } from "@/core/model/guards";
import { buildSampleHouse, buildDefaultHouse } from "@/systems/sample";
import { applyCommands } from "@/systems/commands";
import { wallMountPose } from "@/systems/wall-mount";
import { LIGHTING_TYPES, RECEPTACLE_TYPES, SWITCH_TYPES } from "@/systems/electrical/catalog";
import { isElectricalDevice, isElectricalCircuit, isElectricalWireRun, type ElectricalDeviceElement } from "@/systems/electrical/elements";
import { controlledLights, deviceRoom } from "@/systems/electrical/relationships";
import { autoCircuit, autoPlaceReceptacles, autoWireAll } from "@/systems/electrical/auto";
import { electricalFindings as validateElectrical } from "@hearth/checks";
import { wireRunSegments3D } from "@/systems/electrical/geometry";
import { ExploreInteractions } from "@/explore/render/interactions";
import type { ExploreLight } from "@/explore/contracts";

let sample: HouseModel;
beforeAll(() => { sample = buildSampleHouse(); });
const switches = (model: HouseModel) => Object.values(model.elements).filter(isElectricalDevice).filter(d => SWITCH_TYPES.has(d.deviceType));
const codes = (model: HouseModel) => validateElectrical(model).map(issue => issue.code);

describe("electrical consistency", () => {
  it("operates exactly the assigned lights for every sample switch, regardless of neighbouring rooms", () => {
    const interactions = new ExploreInteractions();
    const lights: ExploreLight[] = Object.values(sample.elements).filter(isElectricalDevice).filter(d => LIGHTING_TYPES.has(d.deviceType))
      .map(d => ({ elementId: d.id, levelId: d.levelId, roomId: deviceRoom(sample, d)?.id, kind: "point", position: [0, 2, 0], color: "white", intensity: 1, distance: 6 }));
    for (const sw of switches(sample)) {
      const expected = controlledLights(sample, sw).map(d => d.id);
      const action = interactions.action(sample, lights, { elementId: sw.id, distanceM: 1 } as Parameters<ExploreInteractions["action"]>[2], 1);
      expect(action?.ids, sw.label).toEqual(expected);
      expect(expected.length, sw.label).toBeGreaterThan(0);
      expect(controlledLights(sample, sw).every(light => light.circuitId === sw.circuitId), sw.label).toBe(true);
    }
  });

  it("places sample switches on their own room face even after reversing the host wall", () => {
    const outlines = new Map(buildingRooms(sample)?.map(r => [r.id, r.polygon]));
    for (const sw of switches(sample)) {
      const room = deviceRoom(sample, sw), wall = sw.wallId ? sample.elements[sw.wallId] : undefined;
      expect(room, sw.label).toBeTruthy();
      if (!room || !wall || !isWall(wall)) continue;
      for (const reversed of [false, true]) {
        // Reverse the whole host, carrying opening intervals and fitting side with it.
        const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
        const model = reversed ? {
          ...sample, elements: Object.fromEntries(Object.values(sample.elements).map(e => [e.id,
          e.id === wall.id ? { ...wall, a: wall.b, b: wall.a } : (isDoor(e) || isWindow(e)) && e.wallId === wall.id ? { ...e, offsetMm: length - e.offsetMm - e.widthMm } : e]))
        } : sample;
        const device = reversed ? { ...sw, wallSide: sw.wallSide === undefined ? undefined : -sw.wallSide as -1 | 1, offsetMm: Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) - sw.offsetMm! } : sw;
        const pose = wallMountPose(model, sw.levelId, device, sw.mountHeightMm);
        const inward = { x: pose.position.x + Math.sin(pose.yaw) * 60, y: pose.position.y + Math.cos(pose.yaw) * 60 };
        expect(pointInPolygon(inward, outlines.get(room.id) ?? room.polygon), `${sw.label}, reversed=${reversed}`).toBe(true);
      }
    }
  });

  it("preserves room and wall face when saving and loading", () => {
    const restored = parseHouseModel(JSON.parse(JSON.stringify(sample)));
    for (const sw of switches(sample)) expect(restored.elements[sw.id]).toEqual(sw);
  });

  it("flags missing controls and circuit mismatches", () => {
    const sw = switches(sample)[0]!;
    const change = (patch: Partial<ElectricalDeviceElement>) => ({ ...sample, elements: { ...sample.elements, [sw.id]: { ...sw, ...patch } } });
    const dangling = importHouse(change({ controlledByIds: ["missing-light"] }));
    expect(dangling.ok && dangling.history.losses.some(loss => loss.code === "service.ref-lost")).toBe(true);
    const outlet = Object.values(sample.elements).filter(isElectricalDevice).find(d => RECEPTACLE_TYPES.has(d.deviceType))!;
    expect(codes(change({ controlledByIds: [outlet.id] }))).toContain("electrical.switch.target");
    expect(codes(change({ controlledByIds: [] }))).toContain("electrical.switch.unconnected");
    const other = Object.values(sample.elements).filter(isElectricalCircuit).find(c => c.id !== sw.circuitId)!;
    expect(codes(change({ circuitId: other.id }))).toContain("electrical.switch.circuit");
  });

  it("repairs existing switches without replacing existing circuits or lights", () => {
    const sw = switches(sample)[0]!;
    const broken = { ...sample, elements: { ...sample.elements, [sw.id]: { ...sw, circuitId: "wrong" } } };
    const circuit = sample.elements[sw.circuitId!];
    if (!circuit || !isElectricalCircuit(circuit)) throw new Error("fixture has no circuit");
    const repaired = applyCommands(broken, autoCircuit(broken, circuit.panelId));
    expect((repaired.elements[sw.id] as ElectricalDeviceElement).circuitId).toBe(sw.circuitId);
    expect(Object.keys(repaired.elements)).toEqual(Object.keys(sample.elements));
  });

  it("adds another light to an existing switch circuit without splitting the group", () => {
    const sw = switches(sample)[0]!, light = controlledLights(sample, sw)[0]!;
    const extra = { ...light, id: "extra-light", circuitId: undefined };
    const model = { ...sample, elements: { ...sample.elements, [extra.id]: extra, [sw.id]: { ...sw, controlledByIds: [light.id, extra.id] } } };
    const circuit = sample.elements[sw.circuitId!];
    if (!circuit || !isElectricalCircuit(circuit)) throw new Error("fixture has no circuit");
    const next = applyCommands(model, autoCircuit(model, circuit.panelId));
    expect((next.elements[extra.id] as ElectricalDeviceElement).circuitId).toBe(sw.circuitId);
    expect((next.elements[sw.id] as ElectricalDeviceElement).circuitId).toBe(sw.circuitId);
  });

  it("flags broken panel references and missing cables", () => {
    const circuit = Object.values(sample.elements).find(isElectricalCircuit)!;
    const dangling = importHouse({ ...sample, elements: { ...sample.elements, [circuit.id]: { ...circuit, panelId: "missing-panel" } } });
    expect(dangling.ok && dangling.history.losses.some(loss => loss.code === "circuit.no-panel")).toBe(true);
    const elements = Object.fromEntries(Object.values(sample.elements).filter(e => !isElectricalWireRun(e)).map(e => [e.id, e]));
    expect(codes({ ...sample, elements })).toContain("electrical.device.unwired");
  });

  it("flags an isolated cable and does not draw a drop to an unreachable fitting", () => {
    const wire = Object.values(sample.elements).find(isElectricalWireRun)!;
    const model = { ...sample, elements: { ...sample.elements, [wire.id]: { ...wire, points: [{ x: -90000, y: -90000 }, { x: -89000, y: -90000 }] } } };
    expect(codes(model)).toContain("electrical.wire.disconnected");
    const segments = wireRunSegments3D(model.elements[wire.id] as typeof wire, model);
    expect(segments.some(s => s.ax < -80000 && s.bx < -80000 && s.az !== s.bz)).toBe(false);
  });

  it("keeps a shared lighting group together across load-pack boundaries", () => {
    const sw = switches(sample)[0]!;
    const light = controlledLights(sample, sw)[0]!;
    const second = { ...light, id: "second-light", circuitId: undefined, wattsOrVa: 400 };
    const devices = Object.values(sample.elements).filter(isElectricalDevice).map(device => ({ ...device, circuitId: undefined }));
    const model = {
      ...sample, elements: {
        ...sample.elements, ...Object.fromEntries(devices.map(d => [d.id, d])), [second.id]: second,
        [sw.id]: { ...sw, circuitId: undefined, controlledByIds: [light.id, second.id] }
      }
    };
    const circuit = sample.elements[sw.circuitId!];
    if (!circuit || !isElectricalCircuit(circuit)) throw new Error("fixture has no circuit");
    const next = applyCommands(model, autoCircuit(model, circuit.panelId));
    const assigned = [sw.id, light.id, second.id].map(id => (next.elements[id] as ElectricalDeviceElement).circuitId);
    expect(assigned[0]).toBeTruthy();
    expect(new Set(assigned).size).toBe(1);
  });

  it("does not duplicate boundary-mounted outlets when loading a legacy house", () => {
    const model = buildDefaultHouse();
    const legacy = {
      ...model, elements: Object.fromEntries(Object.values(model.elements).map(element => {
        if (!isElectricalDevice(element)) return [element.id, element];
        return [element.id, { ...element, roomId: undefined, wallSide: undefined }];
      }))
    };
    const outlets = (house: HouseModel) => Object.values(house.elements).filter(isElectricalDevice).filter(d => RECEPTACLE_TYPES.has(d.deviceType));
    let next = legacy;
    for (const level of legacy.levels) next = applyCommands(next, autoPlaceReceptacles(next, level.id));
    expect(outlets(next)).toEqual(outlets(legacy));
  });

  it("refreshes room ownership when a ceiling fitting is moved or patched", () => {
    const light = Object.values(sample.elements).filter(isElectricalDevice).find(d => d.deviceType === "ceiling-light")!;
    const source = deviceRoom(sample, light)!;
    const target = Object.values(sample.elements).filter(isRoom).find(r => r.levelId === light.levelId && r.id !== source.id && r.roomType === "kitchen")!;
    const position = roomCentroid(target);
    for (const command of [
      { type: "element.move" as const, payload: { id: light.id, dx: position.x - light.position.x, dy: position.y - light.position.y } },
      { type: "element.update" as const, payload: { id: light.id, patch: { position } } },
      { type: "elements.batch" as const, payload: { update: [{ id: light.id, patch: { position } }] } },
    ]) {
      const moved = reduceCore(sample, command);
      const device = moved.elements[light.id] as ElectricalDeviceElement;
      expect(device.roomId).toBeUndefined();
      expect(deviceRoom(moved, device)?.id).toBe(target.id);
      expect(validateElectrical(moved).some(issue => issue.id === `electrical.room.nolight.${source.id}`)).toBe(true);
    }
    const stale = { ...sample, elements: { ...sample.elements, [light.id]: { ...light, position } } };
    expect(deviceRoom(stale, { ...light, position })?.id).toBe(target.id);
    // The building derives ownership from position; it carries no stale room reference.
    expect(codes(stale)).not.toContain("electrical.device.room-position");
    expect(validateElectrical(stale).some(issue => issue.id === `electrical.room.nolight.${source.id}`)).toBe(true);
  });

  it("preserves HVAC ownership when moving or patching a register within its room", () => {
    const supply = Object.values(sample.elements).filter(isHvacRegister).find(register => register.name === "Entry supply")!;
    const room = sample.elements[supply.roomId!];
    if (!room || !isRoom(room)) throw new Error("fixture has no supply room");
    for (const command of [
      { type: "element.move" as const, payload: { id: supply.id, dx: 10, dy: 0 } },
      { type: "element.update" as const, payload: { id: supply.id, patch: { position: { ...supply.position, x: supply.position.x + 10 } } } },
      { type: "elements.batch" as const, payload: { update: [{ id: supply.id, patch: { position: { ...supply.position, x: supply.position.x + 10 } } }] } },
    ]) {
      const moved = reduceCore(sample, command);
      const register = moved.elements[supply.id];
      expect(register && isHvacRegister(register) && register.roomId).toBe(room.id);
      expect(supplyRegistersForRoom(moved, room)).toEqual([]);
    }
  });

  it("moves an anchored control group to a circuit with enough capacity instead of overloading the existing circuit", () => {
    const sw = switches(sample)[0]!, light = controlledLights(sample, sw)[0]!;
    const circuit = sample.elements[sw.circuitId!];
    if (!circuit || !isElectricalCircuit(circuit)) throw new Error("fixture has no circuit");
    const extra = { ...light, id: "extra-load", circuitId: undefined, wattsOrVa: 100 };
    const elements = Object.fromEntries(Object.values(sample.elements).map(element => [element.id,
    isElectricalDevice(element) && element.circuitId === circuit.id ? { ...element, wattsOrVa: 0 } : element]));
    const model = {
      ...sample, elements: {
        ...elements, [circuit.id]: { ...circuit, breakerAmps: 15 as const, wireGauge: 14 as const },
        [light.id]: { ...light, wattsOrVa: 1400 }, [extra.id]: extra, [sw.id]: { ...sw, controlledByIds: [light.id, extra.id] }
      }
    };
    const next = applyCommands(model, autoCircuit(model, circuit.panelId));
    const assigned = [sw.id, light.id, extra.id].map(id => (next.elements[id] as ElectricalDeviceElement).circuitId);
    expect(assigned[0]).toBeTruthy();
    expect(assigned[0]).not.toBe(circuit.id);
    expect(new Set(assigned).size).toBe(1);
    expect(validateElectrical(next).filter(issue => issue.id.startsWith("electrical.circuit.overload"))).toEqual([]);
  });

  it("keeps the default house fully connected, and placing electrical twice adds no duplicate switches", () => {
    const model = buildDefaultHouse();
    expect(codes(model).filter(code => code && /switch\.|device\.unwired|wire\.disconnected|circuit\.panel/.test(code))).toEqual([]);
    let next = model;
    for (const level of model.levels) next = applyCommands(next, autoPlaceReceptacles(next, level.id));
    expect(switches(next)).toHaveLength(switches(model).length);
    next = applyCommands(next, autoWireAll(next));
    expect(codes(next)).not.toContain("electrical.device.unwired");
  });
});
