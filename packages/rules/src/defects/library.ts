import type { Command } from "@hearth/engine/src/core/commands/types";
import type { BeamElement, DoorElement, WallElement, WindowElement } from "@hearth/engine/src/core/model/elements";
import { isBeam, isDoor, isPost, isRoom, isRoof, isWall, isWindow } from "@hearth/engine/src/core/model/guards";
import { sortedLevels } from "@hearth/engine/src/core/model/types";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { distanceToPolygonBoundary, pointInPolygon } from "@hearth/engine/src/core/geometry/polygons";
import { stairLocalToPlan } from "@hearth/engine/src/core/geometry/stairs";
import { stairPlanBetween } from "@hearth/engine/src/core/model/queries";
import { distanceToSegment } from "@hearth/engine/src/core/geometry/segments";
import { carryingWallIds, ledgerBuildingOf } from "../context";
import { LINTEL_REQUIRED_OVER_MM } from "@hearth/engine/src/core/structure/lintel";
import { deviceRoom } from "@hearth/engine/src/systems/electrical/relationships";
import { devicePosition } from "@hearth/engine/src/systems/hvac/helpers";
import { isElectricalCircuit, isElectricalDevice, isElectricalPanel } from "@hearth/engine/src/systems/electrical/elements";
import { downstreamCfmMap } from "@hearth/engine/src/systems/hvac/flow";
import { isHvacDuct, isHvacEquipment, isHvacRegister, isHvacThermostat } from "@hearth/engine/src/systems/hvac/elements";
import { isPlumbingFixture, isPlumbingRun, isPlumbingStack } from "@hearth/engine/src/systems/plumbing/elements";
import { supportedBy } from "./supports";
import type { Defect } from "./types";

const HOLDING_KINDS = ["structure.floor-span", "structure.load-path", "structure.roof-span", "structure.beam-support", "structure.beam-span", "structure.beam-size", "structure.stair-opening-support", "structure.roof-edge-support", "house.element-kept"] as const;

const remove = (id: string): Command => ({ type: "element.remove", payload: { id } });
const update = (id: string, patch: Record<string, unknown>): Command => ({ type: "element.update", payload: { id, patch } });

const first = <T>(items: readonly T[]): T | undefined => items[0];
const els = (house: HouseModel) => Object.values(house.elements);
const levelsFrom = (house: HouseModel, levelId: string): string[] => {
  const sorted = sortedLevels(house);
  const i = sorted.findIndex((l) => l.id === levelId);
  return sorted.slice(Math.max(i, 0)).map((l) => l.id);
};
/** The walls that carry load, by what the building says rests on them (never by a mark). */
const bearingIds = (house: HouseModel) => carryingWallIds(house);

/** A bearing wall with a lintel over an opening that is wide enough to need one. */
function headerCandidates(house: HouseModel): { wall: WallElement; opening: DoorElement | WindowElement }[] {
  const bearing = bearingIds(house);
  const out: { wall: WallElement; opening: DoorElement | WindowElement }[] = [];
  for (const el of els(house)) {
    if (!(isDoor(el) || isWindow(el)) || !el.lintel || el.widthMm <= LINTEL_REQUIRED_OVER_MM) continue;
    const wall = house.elements[el.wallId];
    if (wall && isWall(wall) && bearing.has(wall.id)) out.push({ wall, opening: el });
  }
  return out;
}

/** Interior walls that carry load and have something above them. */
function bearingInterior(house: HouseModel): WallElement[] {
  const bearing = bearingIds(house);
  const sorted = sortedLevels(house);
  return els(house).filter(
    (el): el is WallElement => isWall(el) && bearing.has(el.id) && el.wallRole !== "external" && sorted.some((l) => l.elevationMm > (sorted.find((s) => s.id === el.levelId)?.elevationMm ?? Infinity)),
  );
}

function beamPosts(house: HouseModel): { beam: BeamElement; postId: string }[] {
  const out: { beam: BeamElement; postId: string }[] = [];
  for (const beam of els(house).filter(isBeam)) {
    for (const post of els(house).filter(isPost)) {
      if (post.levelId === beam.levelId && distanceToSegment(post.position, beam.a, beam.b) <= 200) out.push({ beam, postId: post.id });
    }
  }
  return out;
}

const fixture = (house: HouseModel, type: string) => els(house).filter(isPlumbingFixture).filter((f) => f.fixtureType === type);
const runs = (house: HouseModel, type: string) => els(house).filter(isPlumbingRun).filter((r) => r.runType === type);
const rooms = (house: HouseModel, type: string) => els(house).filter(isRoom).filter((r) => r.roomType === type);

/** An exterior window that belongs to a room, found by distance as the engine does. */
function windowOfRoom(house: HouseModel, roomType: string) {
  for (const room of rooms(house, roomType)) {
    const xs = room.polygon.map((p) => p.x), ys = room.polygon.map((p) => p.y);
    const near = els(house).filter(isWindow).filter((w) => {
      if (w.levelId !== room.levelId) return false;
      const wall = house.elements[w.wallId];
      if (!wall || !isWall(wall) || wall.wallRole !== "external") return false;
      const mx = (wall.a.x + wall.b.x) / 2, my = (wall.a.y + wall.b.y) / 2;
      return mx >= Math.min(...xs) - 6000 && mx <= Math.max(...xs) + 6000 && my >= Math.min(...ys) - 6000 && my <= Math.max(...ys) + 6000 &&
        distanceToSegment({ x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }, wall.a, wall.b) < 4500;
    });
    if (near.length > 0) return { room, windows: near };
  }
  return null;
}

export const DEFECTS: readonly Defect[] = [
  // ---- Structure ----
  {
    id: "remove-lintel", area: "structure", text: "Take the header out from over a wide opening in a carrying wall",
    plan(house) {
      const c = first(headerCandidates(house)); if (!c) return null;
      return { what: `header over ${c.opening.id}`, commands: [update(c.opening.id, { lintel: undefined })], expect: { kinds: ["structure.lintel", "structure.lintel-size", "structure.lintel-bearing"], elementIds: [c.opening.id] } };
    },
  },
  {
    id: "shallow-lintel", area: "structure", text: "Make a header far too shallow for its opening",
    plan(house) {
      const c = first(headerCandidates(house)); if (!c) return null;
      return { what: `header over ${c.opening.id}`, commands: [update(c.opening.id, { lintel: { ...c.opening.lintel!, depthMm: 40 } })], expect: { kinds: ["structure.lintel-size"], elementIds: [c.opening.id] } };
    },
  },
  {
    id: "short-lintel-bearing", area: "structure", text: "Let a header rest only 10 mm on the wall",
    plan(house) {
      const c = first(headerCandidates(house)); if (!c) return null;
      return { what: `header over ${c.opening.id}`, commands: [update(c.opening.id, { lintel: { ...c.opening.lintel!, bearingMm: 10 } })], expect: { kinds: ["structure.lintel-bearing"], elementIds: [c.opening.id] } };
    },
  },
  {
    id: "wide-window-no-header", area: "structure", text: "Cut a 2.4 m window into a carrying wall with no header",
    plan(house) {
      const bearing = bearingIds(house);
      // a carrying wall with room for the window at 1.0 m from its start: long enough, and no door or window already across the 2.4 m it takes
      const wall = els(house).filter(isWall).find((w) => bearing.has(w.id) && Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) > 4000 && !els(house).some((e) => (isDoor(e) || isWindow(e)) && e.wallId === w.id && e.offsetMm < 3400 && e.offsetMm + e.widthMm > 1000));
      if (!wall) return null;
      const id = "defect_wide_window";
      return { what: `a wide window in ${wall.id}`, commands: [{ type: "architecture.addWindow", payload: { id, levelId: wall.levelId, wallId: wall.id, offsetMm: 1000, widthMm: 2400, heightMm: 1200 } }], expect: { kinds: ["structure.lintel", "structure.lintel-size", "structure.lintel-bearing"], elementIds: [id] } };
    },
  },
  {
    id: "undersize-beam", area: "structure", text: "Make a beam 60 mm deep",
    plan(house) {
      const beam = first(els(house).filter(isBeam)); if (!beam) return null;
      return { what: beam.id, commands: [update(beam.id, { depthMm: 60 })], expect: { kinds: ["structure.beam-size"], elementIds: [beam.id] } };
    },
  },
  {
    id: "thin-beam", area: "structure", text: "Make a beam 10 mm wide",
    plan(house) {
      const beam = first(els(house).filter(isBeam)); if (!beam) return null;
      return { what: beam.id, commands: [update(beam.id, { widthMm: 10 })], expect: { kinds: ["structure.beam-size"], elementIds: [beam.id] } };
    },
  },
  {
    id: "remove-post-under-beam", area: "structure", text: "Take away a post that holds up a beam",
    plan(house) {
      const c = first(beamPosts(house)); if (!c) return null;
      return { what: `${c.postId} under ${c.beam.id}`, commands: [remove(c.postId)], expect: { kinds: ["structure.beam-span", "structure.beam-support", "structure.beam-size"], elementIds: [c.beam.id] } };
    },
  },
  {
    id: "slim-post", area: "structure", text: "Make a post 20 mm thick",
    plan(house) {
      const post = first(els(house).filter(isPost)); if (!post) return null;
      return { what: post.id, commands: [update(post.id, { sizeMm: 20 })], expect: { kinds: ["structure.post-size"], elementIds: [post.id] } };
    },
  },
  {
    id: "short-post", area: "structure", text: "Cut a post to half the storey height",
    plan(house) {
      const post = first(els(house).filter(isPost)); if (!post) return null;
      return { what: post.id, commands: [update(post.id, { heightMm: Math.round(post.heightMm / 2) })], expect: { kinds: ["structure.post-height"], elementIds: [post.id] } };
    },
  },
  {
    id: "remove-bearing-wall", area: "structure", text: "Knock out an inner wall that carries the floor above",
    plan(house) {
      // Only a wall that something measurably rests on is a fair test; what rests on it is what must notice.
      for (const wall of bearingInterior(house)) {
        const commands = [remove(wall.id)];
        const holds = supportedBy(house, commands, wall.id);
        if (holds.length === 0) continue;
        return { what: wall.id, commands, expect: { kinds: HOLDING_KINDS, elementIds: holds } };
      }
      return null;
    },
  },
  {
    id: "float-upper-wall", area: "structure", text: "Slide a carrying wall on an upper storey 2 m sideways so nothing is under it",
    plan(house) {
      const sorted = sortedLevels(house);
      const upper = sorted.slice(1).map((l) => l.id);
      const bearing = bearingIds(house);
      const wall = els(house).filter(isWall).find((w) => upper.includes(w.levelId) && bearing.has(w.id));
      if (!wall) return null;
      return { what: wall.id, commands: [{ type: "element.move", payload: { id: wall.id, dx: 2000, dy: 2000, detach: true } }], expect: { kinds: ["structure.load-path"], elementIds: [wall.id] } };
    },
  },
  {
    id: "slide-beam-off-supports", area: "structure", text: "Slide a beam 2 m so its ends rest on nothing",
    plan(house) {
      const beam = first(els(house).filter(isBeam)); if (!beam) return null;
      return { what: beam.id, commands: [{ type: "element.move", payload: { id: beam.id, dx: 1500, dy: 1500, detach: true } }], expect: { kinds: ["structure.beam-support", "structure.beam-span"], elementIds: [beam.id] } };
    },
  },
  // ---- Plumbing ----
  {
    id: "flatten-drain", area: "plumbing", text: "Lay a drain dead level",
    plan(house) {
      const run = first(runs(house, "drain").filter((r) => r.slopePercent != null)); if (!run) return null;
      return { what: run.id, commands: [update(run.id, { slopePercent: 0 })], expect: { kinds: ["plumbing.drain-fall"], elementIds: [run.id] } };
    },
  },
  {
    id: "drain-no-fall-given", area: "plumbing", text: "Leave the fall of a drain unstated",
    plan(house) {
      const run = first(runs(house, "drain").filter((r) => r.slopePercent != null)); if (!run) return null;
      return { what: run.id, commands: [update(run.id, { slopePercent: undefined })], expect: { kinds: ["plumbing.drain-fall"], elementIds: [run.id] } };
    },
  },
  {
    id: "flat-75mm-drain",
    area: "plumbing",
    text: "Lay a 75 mm drain at 1.5 percent: it passes the US rule (1 percent from 75 mm) and fails the National Plumbing Code (1 in 50 up to NPS 3)",
    plan(house) {
      const run = first(runs(house, "drain").filter((r) => r.diameterMm === 75 && r.slopePercent != null && r.slopePercent >= 2));
      if (!run) return null;
      return { what: run.id, commands: [update(run.id, { slopePercent: 1.5 })], expect: { kinds: ["plumbing.drain-fall"], elementIds: [run.id] } };
    },
  },
  {
    id: "steep-drain", area: "plumbing", text: "Make a drain fall 9 percent",
    plan(house) {
      const run = first(runs(house, "drain").filter((r) => r.slopePercent != null)); if (!run) return null;
      return { what: run.id, commands: [update(run.id, { slopePercent: 9 })], expect: { kinds: ["plumbing.drain-fall-limit"], elementIds: [run.id] } };
    },
  },
  {
    id: "cut-vent", area: "plumbing", text: "Remove a vent pipe",
    plan(house) {
      const run = first(runs(house, "vent")); if (!run) return null;
      return { what: run.id, commands: [remove(run.id)], expect: { kinds: ["plumbing.vent", "plumbing.vent-path", "plumbing.stack-roof"], levelIds: [run.levelId] } };
    },
  },
  {
    id: "disconnect-cold-supply", area: "plumbing", text: "Remove a cold-water pipe",
    plan(house) {
      const run = first(runs(house, "supply-cold")); if (!run) return null;
      return { what: run.id, commands: [remove(run.id)], expect: { kinds: ["plumbing.supply-cold", "plumbing.supply-source", "plumbing.water-heater"], levelIds: sortedLevels(house).map((l) => l.id) } };
    },
  },
  {
    id: "disconnect-hot-supply", area: "plumbing", text: "Remove a hot-water pipe",
    plan(house) {
      const run = first(runs(house, "supply-hot")); if (!run) return null;
      return { what: run.id, commands: [remove(run.id)], expect: { kinds: ["plumbing.supply-hot", "plumbing.supply-source", "plumbing.hot-water-wait"], levelIds: sortedLevels(house).map((l) => l.id) } };
    },
  },
  {
    id: "remove-drain", area: "plumbing", text: "Remove a drain pipe",
    plan(house) {
      const run = first(runs(house, "drain")); if (!run) return null;
      return { what: run.id, commands: [remove(run.id)], expect: { kinds: ["plumbing.drain-path", "plumbing.drain-outlet", "plumbing.stack-base"], levelIds: sortedLevels(house).map((l) => l.id) } };
    },
  },
  {
    id: "undersize-drain", area: "plumbing", text: "Make a drain 20 mm wide",
    plan(house) {
      const run = first(runs(house, "drain")); if (!run) return null;
      return { what: run.id, commands: [update(run.id, { diameterMm: 20 })], expect: { kinds: ["plumbing.drain-size"], elementIds: [run.id] } };
    },
  },
  {
    id: "remove-stack", area: "plumbing", text: "Remove a drain stack",
    plan(house) {
      const stack = first(els(house).filter(isPlumbingStack)); if (!stack) return null;
      // A stack is one thing that crosses the storeys (the building joins the drawn stacks of one vertical line into one): to take it away is to take away every drawn piece of it, on every storey.
      // The importer joins pieces within 400 mm.
      const line = els(house).filter(isPlumbingStack).filter((k) => Math.hypot(k.position.x - stack.position.x, k.position.y - stack.position.y) <= 400);
      return { what: stack.id, commands: line.map((k) => remove(k.id)), expect: { kinds: ["plumbing.drain-path", "plumbing.drain-outlet", "plumbing.stack-base", "plumbing.vent"], levelIds: [...new Set(line.map((k) => k.levelId))] } };
    },
  },
  {
    id: "remove-water-heater", area: "plumbing", text: "Take the water heater away",
    plan(house) {
      const heater = first(fixture(house, "water-heater")); if (!heater) return null;
      return { what: heater.id, commands: [remove(heater.id)], expect: { kinds: ["plumbing.water-heater", "plumbing.supply-hot", "plumbing.hot-water-wait"], levelIds: [heater.levelId] } };
    },
  },
  {
    id: "remove-sewer-connection", area: "plumbing", text: "Remove the sewer connection",
    plan(house) {
      const sewer = first(fixture(house, "sewer-connection")); if (!sewer) return null;
      return { what: sewer.id, commands: [remove(sewer.id)], expect: { kinds: ["plumbing.sewer", "plumbing.stack-base"], levelIds: [sewer.levelId] } };
    },
  },
  {
    id: "remove-toilet-from-bathroom", area: "plumbing", text: "Take the toilet out of a bathroom",
    plan(house) {
      const wc = first(fixture(house, "toilet")); if (!wc) return null;
      return { what: wc.id, commands: [remove(wc.id)], expect: { kinds: ["plumbing.room-fixtures"], levelIds: [wc.levelId] } };
    },
  },
  // ---- Electrical ----
  {
    id: "overload-circuit", area: "electrical", text: "Hang every fitting on one floor on a single circuit",
    plan(house) {
      const circuits = els(house).filter(isElectricalCircuit);
      const target = first(circuits); if (!target) return null;
      const ids = els(house).filter(isElectricalDevice).filter((d) => d.levelId === target.levelId).map((d) => d.id);
      return { what: target.id, commands: [{ type: "electrical.assignDevices", payload: { circuitId: target.id, deviceIds: ids } } as Command], expect: { kinds: ["electrical.circuit-load"], elementIds: [target.id] } };
    },
  },
  {
    id: "undersize-breaker-wire", area: "electrical", text: "Put a 30-amp breaker on thin 14-gauge wire",
    plan(house) {
      const c = first(els(house).filter(isElectricalCircuit)); if (!c) return null;
      return { what: c.id, commands: [update(c.id, { wireGauge: 14, breakerAmps: 30 })], expect: { kinds: ["electrical.circuit-wire"], elementIds: [c.id] } };
    },
  },
  {
    id: "remove-smoke-alarm", area: "electrical", text: "Take the smoke alarm out of a bedroom",
    plan(house) {
      const inBedroom = (d: { id: string }) => {
        const room = deviceRoom(house, d as never);
        return room && room.roomType === "bedroom" ? room : null;
      };
      const alarm = first(els(house).filter(isElectricalDevice).filter((d) => d.deviceType === "smoke-detector" && inBedroom(d)));
      if (!alarm) return null;
      const bedroom = inBedroom(alarm)!;
      const others = els(house).filter(isElectricalDevice).filter((d) => d.deviceType === "smoke-detector" && d.id !== alarm.id && inBedroom(d)?.id === bedroom.id);
      return { what: alarm.id, commands: [remove(alarm.id), ...others.map((o) => remove(o.id))], expect: { kinds: ["electrical.smoke-alarm"], elementIds: [bedroom.id] } };
    },
  },
  {
    id: "remove-co-alarm", area: "electrical", text: "Take one carbon monoxide alarm off a floor",
    plan(house) {
      const alarms = els(house).filter(isElectricalDevice).filter((d) => d.deviceType === "co-detector");
      if (alarms.length === 0) return null;
      const alone = alarms.find((alarm) => alarms.filter((other) => other.levelId === alarm.levelId).length === 1);
      const alarm = alone ?? alarms[0]!;
      return { what: alarm.id, commands: [remove(alarm.id)], expect: { kinds: ["electrical.co-alarm"], levelIds: [alarm.levelId] } };
    },
  },
  {
    id: "remove-electrical-panel", area: "electrical", text: "Remove the electrical panel",
    plan(house) {
      const panel = first(els(house).filter(isElectricalPanel)); if (!panel) return null;
      return { what: panel.id, commands: [remove(panel.id)], expect: { kinds: ["electrical.panel", "electrical.circuit-protection", "electrical.circuit-connected"], levelIds: sortedLevels(house).map((l) => l.id) } };
    },
  },
  {
    id: "unplug-fitting-from-circuit", area: "electrical", text: "Take a light off its circuit",
    plan(house) {
      const d = first(els(house).filter(isElectricalDevice).filter((x) => x.circuitId && x.deviceType !== "smoke-detector")); if (!d) return null;
      return { what: d.id, commands: [update(d.id, { circuitId: undefined })], expect: { kinds: ["electrical.circuit-connected"], elementIds: [d.id] } };
    },
  },
  {
    id: "plain-outlet-by-water", area: "electrical", text: "Swap a shock-protected outlet for a plain one",
    plan(house) {
      const built = ledgerBuildingOf(house);
      const device = built?.facts.electrical.devices.find((d) => d.kind === "gfci-receptacle" && d.gfciWhere !== null);
      if (!built || !device) return null;
      const id = built.back(device.id);
      const circuit = device.circuit ? built.building.electrical.circuits.find((c) => c.circuit === device.circuit) : undefined;
      const commands = [update(id, { deviceType: "receptacle" })];
      if (circuit?.protection === "gfci" || circuit?.protection === "dual") {
        commands.push(update(built.back(circuit.circuit), { protection: circuit.protection === "dual" ? "afci" : "none" }));
      }
      return { what: id, commands, expect: { kinds: ["electrical.gfci"], elementIds: [device.id] } };
    },
  },
  {
    id: "remove-room-lights", area: "electrical", text: "Take every light out of one room",
    plan(house) {
      const room = els(house).filter(isRoom).find((r) => ["living", "bedroom", "kitchen"].includes(r.roomType) && els(house).some((d) => isElectricalDevice(d) && d.roomId === r.id)); if (!room) return null;
      const lights = els(house).filter(isElectricalDevice).filter((d) => d.roomId === room.id && /light|lamp|fixture|downlight|ceiling/.test(d.deviceType));
      if (lights.length === 0) return null;
      return { what: room.id, commands: lights.map((l) => remove(l.id)), expect: { kinds: ["electrical.lighting"], elementIds: [room.id] } };
    },
  },
  // ---- Heating ----
  {
    id: "remove-bathroom-fan", area: "heating", text: "Take one exhaust fan out of a bathroom",
    plan(house) {
      const fans = els(house).filter(isHvacEquipment).filter((e) => e.equipmentType === "exhaust-fan");
      const baths = rooms(house, "bathroom").concat(rooms(house, "powder"));
      const serves = (fan: (typeof fans)[number], room: (typeof baths)[number]) => {
        if (fan.levelId !== room.levelId) return false;
        const at = devicePosition(fan, house);
        return pointInPolygon(at, room.polygon) || distanceToPolygonBoundary(at, room.polygon) <= 150;
      };
      for (const room of baths) {
        const here = fans.filter((fan) => serves(fan, room));
        if (here.length !== 1) continue;
        return { what: here[0]!.id, commands: [remove(here[0]!.id)], expect: { kinds: ["hvac.exhaust"], elementIds: [room.id] } };
      }
      return null;
    },
  },
  {
    id: "remove-room-register", area: "heating", text: "Take the warm-air outlet out of a room",
    plan(house) {
      const supplies = els(house).filter(isHvacRegister).filter((r) => r.roomId && r.registerType.startsWith("supply"));
      // A room with a second outlet would not lose its air, so break one that is the room's only one.
      const reg = first(supplies.filter((r) => supplies.filter((o) => o.roomId === r.roomId).length === 1)); if (!reg) return null;
      return { what: reg.id, commands: [remove(reg.id)], expect: { kinds: ["hvac.room-supply"], elementIds: [reg.roomId!] } };
    },
  },
  {
    id: "undersize-duct", area: "heating", text: "Squeeze a duct that carries real air down to 40 mm",
    plan(house) {
      const demand = downstreamCfmMap(house);
      const duct = first(els(house).filter(isHvacDuct).filter((d) => (d.diameterMm || d.sizeMm) && (demand.get(d.id) ?? 0) > 100)); if (!duct) return null;
      return { what: duct.id, commands: [update(duct.id, duct.shape === "rectangular" ? { sizeMm: [50, 50] } : { diameterMm: 40 })], expect: { kinds: ["hvac.duct-size"], elementIds: [duct.id] } };
    },
  },
  {
    id: "remove-heating-plant", area: "heating", text: "Take the heating and cooling unit away",
    plan(house) {
      const plant = els(house).filter(isHvacEquipment).filter((e) => ["air-handler", "furnace", "heat-pump-outdoor", "mini-split-outdoor"].includes(e.equipmentType));
      if (plant.length === 0) return null;
      return { what: plant.map((p) => p.id).join(","), commands: plant.map((p) => remove(p.id)), expect: { kinds: ["hvac.plant-capacity", "hvac.duct-path", "hvac.zone-control", "hvac.mini-split"], levelIds: sortedLevels(house).map((l) => l.id) } };
    },
  },
  {
    id: "remove-thermostat", area: "heating", text: "Take the thermostat off a heating zone",
    plan(house) {
      const t = first(els(house).filter(isHvacThermostat)); if (!t) return null;
      return { what: t.id, commands: [remove(t.id)], expect: { kinds: ["hvac.zone-control"], levelIds: [t.levelId] } };
    },
  },
  // ---- Rooms and openings ----
  {
    id: "remove-bedroom-window", area: "rooms", text: "Take the window out of a bedroom",
    plan(house) {
      const c = windowOfRoom(house, "bedroom"); if (!c) return null;
      return { what: `${c.windows.map((w) => w.id).join(",")} for ${c.room.id}`, commands: c.windows.map((w) => remove(w.id)), expect: { kinds: ["room.egress", "room.daylight"], elementIds: [c.room.id] } };
    },
  },
  {
    id: "dark-living-room", area: "rooms", text: "Take the windows out of the living room",
    plan(house) {
      const c = windowOfRoom(house, "living"); if (!c) return null;
      return { what: `${c.windows.map((w) => w.id).join(",")} for ${c.room.id}`, commands: c.windows.map((w) => remove(w.id)), expect: { kinds: ["room.daylight"], elementIds: [c.room.id] } };
    },
  },
  {
    id: "lower-ceiling", area: "rooms", text: "Make the ground storey 2.0 m floor to floor",
    plan(house) {
      const level = sortedLevels(house)[0]; if (!level) return null;
      return { what: level.id, commands: [{ type: "level.update", payload: { id: level.id, patch: { heightMm: 2000 } } }], expect: { kinds: ["room.ceiling-height"], levelIds: [level.id] } };
    },
  },
  {
    id: "wall-in-a-room", area: "rooms", text: "Take away the only door of a bedroom",
    plan(house) {
      const room = first(rooms(house, "bedroom")); if (!room) return null;
      const xs = room.polygon.map((p) => p.x), ys = room.polygon.map((p) => p.y);
      const doors = els(house).filter(isDoor).filter((d) => {
        if (d.levelId !== room.levelId) return false;
        const w = house.elements[d.wallId];
        if (!w || !isWall(w)) return false;
        const cx = (w.a.x + w.b.x) / 2, cy = (w.a.y + w.b.y) / 2;
        return cx >= Math.min(...xs) - 600 && cx <= Math.max(...xs) + 600 && cy >= Math.min(...ys) - 600 && cy <= Math.max(...ys) + 600;
      });
      if (doors.length === 0) return null;
      return { what: `${doors.map((d) => d.id).join(",")} of ${room.id}`, commands: doors.map((d) => remove(d.id)), expect: { kinds: ["room.way-in"], elementIds: [room.id] } };
    },
  },
  {
    id: "remove-front-door", area: "rooms", text: "Remove every outside door",
    plan(house) {
      const doors = els(house).filter(isDoor).filter((d) => { const w = house.elements[d.wallId]; return w && isWall(w) && w.wallRole === "external"; });
      if (doors.length === 0) return null;
      return { what: doors.map((d) => d.id).join(","), commands: doors.map((d) => remove(d.id)), expect: { kinds: ["house.entry"], elementIds: [], levelIds: sortedLevels(house).map((l) => l.id) } };
    },
  },
  // ---- Stairs ----
  {
    id: "narrow-stair", area: "stairs", text: "Squeeze a stair room to 0.9 m wide",
    plan(house) {
      const room = first(rooms(house, "stair")); if (!room) return null;
      const xs = room.polygon.map((p) => p.x), ys = room.polygon.map((p) => p.y);
      const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
      const alongX = x1 - x0 >= y1 - y0;
      const polygon = alongX ? [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y0 + 900 }, { x: x0, y: y0 + 900 }] : [{ x: x0, y: y0 }, { x: x0 + 900, y: y0 }, { x: x0 + 900, y: y1 }, { x: x0, y: y1 }];
      return { what: room.id, commands: [update(room.id, { polygon })], expect: { kinds: ["stair.width", "stair.landing", "stair.rise", "stair.run"], elementIds: [room.id] } };
    },
  },
  {
    id: "steepen-stair", area: "stairs", text: "Make the storey 4.5 m tall with the same stair",
    plan(house) {
      const room = first(rooms(house, "stair")); if (!room) return null;
      return { what: room.id, commands: [{ type: "level.update", payload: { id: room.levelId, patch: { heightMm: 4500 } } }], expect: { kinds: ["stair.rise", "stair.run", "stair.landing", "stair.width"], elementIds: [room.id] } };
    },
  },
  {
    id: "shorten-stair-room", area: "stairs", text: "Cut a stair room to 1.6 m long",
    plan(house) {
      const room = first(rooms(house, "stair")); if (!room) return null;
      const xs = room.polygon.map((p) => p.x), ys = room.polygon.map((p) => p.y);
      const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
      const alongX = x1 - x0 >= y1 - y0;
      const polygon = alongX ? [{ x: x0, y: y0 }, { x: x0 + 1600, y: y0 }, { x: x0 + 1600, y: y1 }, { x: x0, y: y1 }] : [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y0 + 1600 }, { x: x0, y: y0 + 1600 }];
      return { what: room.id, commands: [update(room.id, { polygon })], expect: { kinds: ["stair.rise", "stair.run", "stair.landing", "stair.width"], elementIds: [room.id] } };
    },
  },
  {
    id: "low-headroom", area: "stairs", text: "Hang a beam across the stair opening",
    plan(house) {
      const levels = sortedLevels(house);
      const room = rooms(house, "stair").find((r) => levels.some((l) => l.elevationMm > (levels.find((s) => s.id === r.levelId)?.elevationMm ?? Infinity)));
      if (!room) return null;
      const lower = levels.find((l) => l.id === room.levelId);
      const above = lower ? levels[levels.indexOf(lower) + 1] : undefined;
      if (!lower || !above) return null;
      const plan = stairPlanBetween(house, room.polygon, lower, above);
      if (!plan || plan.goingMm <= 0) return null;
      const risePerMm = plan.riserMm / plan.goingMm;
      const targetZ = lower.heightMm - 250;
      const landU = plan.kind === "straight" ? Math.min(plan.arrivalMm, plan.runLenMm) : plan.footMm + Math.max(0, plan.n1 - 1) * plan.goingMm;
      let u = plan.footMm + (targetZ - plan.riserMm) / risePerMm;
      let vLo = 0;
      let vHi = plan.flightWidthMm;
      if (u < plan.footMm || u > landU) {
        if (plan.kind !== "switchback") return null;
        u = landU - (targetZ - (plan.n1 + 1) * plan.riserMm) / risePerMm;
        vLo = plan.widthMm - plan.flightWidthMm;
        vHi = plan.widthMm;
        if (u < Math.min(plan.arrivalMm, landU) || u > Math.max(plan.arrivalMm, landU)) return null;
      }
      return {
        what: "low-headroom",
        commands: [{
          type: "structure.addBeam",
          payload: {
            id: "defect_low_headroom",
            levelId: room.levelId,
            a: stairLocalToPlan(plan, u, vLo),
            b: stairLocalToPlan(plan, u, vHi),
            widthMm: 200,
            depthMm: 600,
          },
        }],
        expect: { kinds: ["stair.headroom"], elementIds: [room.id] },
      };
    },
  },
  {
    id: "remove-stair", area: "stairs", text: "Take a stair room away",
    plan(house) {
      const room = first(rooms(house, "stair")); if (!room) return null;
      return { what: room.id, commands: [remove(room.id)], expect: { kinds: ["stair.connection"], levelIds: sortedLevels(house).map((l) => l.id) } };
    },
  },
  // ---- Things passing through things ----
  {
    id: "beam-through-duct", area: "clearance", text: "Run a beam straight across a duct",
    plan(house) {
      const duct = first(els(house).filter(isHvacDuct).filter((d) => d.points.length >= 2)); if (!duct) return null;
      const p = duct.points[0]!, q = duct.points[Math.min(1, duct.points.length - 1)]!;
      const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      const id = "defect_beam_through_duct";
      const a = { x: mid.x - 400, y: mid.y - 400 }, b = { x: mid.x + 400, y: mid.y + 400 };
      // A beam rests on something (the model holds none that does not): two posts carry this one.
      return { what: duct.id, commands: [
        { type: "structure.addPost", payload: { id: "defect_post_under_beam_a", levelId: duct.levelId, position: a } },
        { type: "structure.addPost", payload: { id: "defect_post_under_beam_b", levelId: duct.levelId, position: b } },
        { type: "structure.addBeam", payload: { id, levelId: duct.levelId, a, b } },
      ], expect: { kinds: ["clearance.service-structure"], findingMentions: [id] } };
    },
  },
  {
    id: "post-through-pipe", area: "clearance", text: "Stand a post in the middle of a pipe",
    plan(house) {
      const run = first(els(house).filter(isPlumbingRun).filter((r) => r.points.length >= 2)); if (!run) return null;
      const p = run.points[0]!, q = run.points[1]!;
      const id = "defect_post_in_pipe";
      return { what: "post-through-pipe", commands: [{ type: "structure.addPost", payload: { id, levelId: run.levelId, position: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } } }], expect: { kinds: ["clearance.service-structure", "clearance.service-run", "clearance.solid"], elementIds: [run.id], findingMentions: [id] } };
    },
  },
  // ---- Shell ----
  {
    id: "remove-roof", area: "shell", text: "Take the roof off",
    plan(house) {
      const roof = first(els(house).filter(isRoof)); if (!roof) return null;
      return { what: roof.id, commands: els(house).filter(isRoof).map((r) => remove(r.id)), expect: { kinds: ["roof.coverage", "roof.drainage", "plumbing.stack-roof"], levelIds: sortedLevels(house).map((l) => l.id) } };
    },
  },
  {
    id: "remove-a-wall-from-the-shell", area: "shell", text: "Remove an outside wall",
    plan(house) {
      const wall = first(els(house).filter(isWall).filter((w) => w.wallRole === "external")); if (!wall) return null;
      return { what: wall.id, commands: [remove(wall.id)], expect: { kinds: ["structure.roof-edge-support", "structure.lateral-bracing", "structure.load-path", "structure.floor-span", "structure.roof-span"], levelIds: levelsFrom(house, wall.levelId) } };
    },
  },
];
