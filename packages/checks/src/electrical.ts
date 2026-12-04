import type { ElectricalFacts } from "@hearth/rules";
/**
 * What is wrong with the electrical system of a resolved building. Where each fitting hangs, what each circuit carries, which cables run back to their panel and where a room's walls lack a
 * receptacle are the compiler's product (`building.electrical`); this reads that product and the building's walls, rooms and openings. Ids are the building's; the editor maps them back to the shape's.
 *
 * The walk of each run through walls, floors and ceilings, which the trades share, is the routes product (`routeIssues`).
 */
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { distance, type Point2 } from "@hearth/engine/src/core/geometry/points";
import { distanceToPolygonBoundary } from "@hearth/engine/src/core/geometry/polygons";
import {
  BATH_ROOM_TYPES,
  DEVICE_SPECS,
  LIGHTING_TYPES,
  RECEPTACLE_MAX_FROM_POINT_MM,
  RECEPTACLE_TYPES,
  SINK_GFCI_MM,
  SWITCH_NEAR_DOOR_MM,
  SWITCH_TYPES,
  continuousLimitVa,
  gaugeIsAdequate,
  minGaugeForAmps,
} from "@hearth/engine/src/systems/electrical/catalog";
import type { CircuitFact } from "@hearth/compiler";
import { type CheckContext, type RoomFact, formatModelLength, formatModelSize, openingCentre } from "./context";
import { placementIssues } from "./placement";

const SYS = "electrical";
const pt = (p: { x: number; y: number }): Point2 => ({ x: p.x / 10, y: p.y / 10 });

interface Device {
  id: string;
  levelId: string;
  deviceType: string;
  name?: string;
  label?: string;
  /** Where it stands: on its wall where it says how far along, else where it is drawn. */
  position: Point2;
  circuitId?: string;
  controls: string[];
  /** The space it serves, found from where it hangs. */
  room?: string;
  wall?: string;
  wattsOrVa: number;
}
interface Wire { id: string; levelId: string; circuitId?: string; gauge: number; name?: string; ends: { kind: "fitting" | "line"; id: string }[] }

function DEVICE_LABEL(type: string): string {
  if (type === "gfci-receptacle") return "GFCI receptacle";
  if (type === "receptacle-20a") return "20 A receptacle";
  if (type === "usb-receptacle") return "USB receptacle";
  return type.replace(/-/g, " ").replace(/^\w/, (x) => x.toUpperCase());
}

/** The fittings and cables of the building, in the units and shape the findings speak. */
function factsOf(c: CheckContext) {
  const product = c.building.electrical;
  const placement = new Map(c.building.placement.placements.map((p) => [p.fitting, p]));
  const panels = c.building.fittings.filter((f) => f.system === "electrical" && f.kind === "panel").map((f) => ({ id: f.fitting, levelId: f.storey, name: f.label ?? "Panel", spaces: f.numbers["spaces"] ?? 40, position: pt(placement.get(f.fitting)?.at ?? f.at) }));
  const devices: Device[] = c.building.fittings.filter((f) => f.system === "electrical" && f.kind !== "panel" && Object.hasOwn(DEVICE_SPECS, f.kind)).map((f) => {
    const p = placement.get(f.fitting);
    return { id: f.fitting, levelId: f.storey, deviceType: f.kind, name: c.name("fittings", f.fitting), label: f.label ?? undefined, position: pt(p?.at ?? f.at), circuitId: f.circuit ?? undefined, controls: f.controls, room: p?.room ?? undefined, wall: p?.wall ?? undefined, wattsOrVa: f.numbers["watts"] ?? 0 };
  });
  const wires: Wire[] = c.building.lines.filter((l) => l.system === "electrical").map((l) => ({
    id: l.line, levelId: l.storey, circuitId: l.circuit ?? undefined, gauge: l.numbers["gauge"] ?? 14, name: c.name("lines", l.line),
    ends: [l.from, l.to].flatMap((e): { kind: "fitting" | "line"; id: string }[] => (e ? ("fitting" in e ? [{ kind: "fitting" as const, id: e.fitting }] : [{ kind: "line" as const, id: e.line }]) : [])),
  }));
  return { product, panels, devices, wires };
}

/** The doors that open into a room: a door whose middle is within 500 mm of its outline. */
function doorsOfRoom(c: CheckContext, room: RoomFact) {
  return c.doors.filter((d) => d.levelId === room.levelId && (() => {
    const wall = c.wallById.get(d.wallId);
    return !!wall && distanceToPolygonBoundary(openingCentre(wall, d), room.polygon) <= 500;
  })());
}

/** Where a receptacle must be GFCI-protected for the room it stands in, or null. */
function needsGfciLocation(c: CheckContext, d: Pick<Device, "deviceType" | "wall">, room: RoomFact | undefined): string | null {
  if (room && (BATH_ROOM_TYPES.has(room.roomType) || room.roomType === "kitchen" || room.roomType === "garage" || room.roomType === "laundry")) {
    return room.roomType === "kitchen" ? "kitchen-counter" : room.roomType;
  }
  if (d.deviceType === "exterior-light") return null;
  if (RECEPTACLE_TYPES.has(d.deviceType as never) && room?.intent === "open-to-sky") return "exterior";
  if (RECEPTACLE_TYPES.has(d.deviceType as never) && d.wall) {
    const wall = c.wallById.get(d.wall);
    if (wall && wall.wallRole === "external" && !room) return "exterior";
  }
  return null;
}


function controlledLights(device: Device, devices: readonly Device[]): Device[] {
  return devices.filter((light) => LIGHTING_TYPES.has(light.deviceType as never)
    && (device.controls.length > 0 ? device.controls.includes(light.id) : light.controls.includes(device.id)));
}

function gfciProtected(device: Device, circuits: ReadonlyMap<string, CircuitFact>): boolean {
  const breaker = device.circuitId ? circuits.get(device.circuitId)?.protection : undefined;
  return device.deviceType === "gfci-receptacle" || breaker === "gfci" || breaker === "dual";
}

const WET_FIXTURES = new Set(["kitchen-sink", "utility-sink", "shower", "lavatory", "bathtub"]);
function wetFixtureNear(c: CheckContext, device: Device) {
  return c.building.fixtures.find((f) => f.storey === device.levelId && WET_FIXTURES.has(f.kind)
    && distance(device.position, pt(f.at)) <= SINK_GFCI_MM);
}

function wireEndExists(wire: Wire, end: Wire["ends"][number], fittingIds: ReadonlySet<string>, wireById: ReadonlyMap<string, Wire>): boolean {
  if (end.kind === "fitting") return fittingIds.has(end.id);
  const other = wireById.get(end.id);
  return !!other && other.circuitId === wire.circuitId;
}

/** The ledger reads the same circuits, placements and connection tests as the electrical findings. */
export function electricalLedgerFacts(c: CheckContext): ElectricalFacts {
  const { product, panels, devices, wires } = factsOf(c);
  const circuitById = new Map(product.circuits.map((circuit) => [circuit.circuit, circuit]));
  const wireById = new Map(wires.map((wire) => [wire.id, wire]));
  const roomById = new Map(c.rooms.map((room) => [room.id, room]));
  const panelIds = new Set(panels.map((panel) => panel.id));
  const fittingIds = new Set([...panelIds, ...devices.map((device) => device.id)]);
  const wired = new Set(product.circuits.flatMap((circuit) => circuit.wired));
  const connected = new Set(product.circuits.flatMap((circuit) => circuit.connected));
  return {
    panels: panels.map((p) => ({
      id: p.id, storey: p.levelId, spaces: p.spaces,
      usedSpaces: product.circuits.filter((x) => x.panel === p.id).reduce((n, x) => n + x.poles, 0),
    })),
    circuits: product.circuits.map((x) => ({
      id: x.circuit, storey: x.storey, panelExists: panelIds.has(x.panel), amps: x.amps,
      poles: x.poles, gauge: x.highestGauge, label: x.label, loadVa: x.load,
    })),
    devices: devices.map((d) => ({
      id: d.id, kind: d.deviceType, storey: d.levelId, circuit: d.circuitId ?? null,
      circuitExists: !!d.circuitId && circuitById.has(d.circuitId), wired: wired.has(d.id), room: d.room ?? null,
      gfciWhere: RECEPTACLE_TYPES.has(d.deviceType as never)
        ? needsGfciLocation(c, d, d.room ? roomById.get(d.room) : undefined) ?? wetFixtureNear(c, d)?.kind ?? null
        : null,
      gfciProtected: gfciProtected(d, circuitById),
      lights: SWITCH_TYPES.has(d.deviceType as never)
        ? controlledLights(d, devices).map((l) => ({ circuit: l.circuitId ?? null }))
        : [],
    })),
    wires: wires.map((w) => ({
      id: w.id, storey: w.levelId, circuitExists: !!w.circuitId && circuitById.has(w.circuitId),
      joined: connected.has(w.id), endsOk: w.ends.every((end) => wireEndExists(w, end, fittingIds, wireById)),
    })),
    coverage: new Map(product.coverage.map((x) => [x.room, {
      edges: x.edges, walled: x.walled, splitWallSpace: x.splitWallSpace, longestMm: x.longest / 10, gaps: x.gaps,
    }])),
  };
}

export function validateElectrical(c: CheckContext): Issue[] {
  const issues: Issue[] = [...placementIssues(c, "electrical")];
  const { product, panels, devices, wires: rawWires } = factsOf(c);
  const circuits = product.circuits;
  const circuitById = new Map(circuits.map((x) => [x.circuit, x]));
  const roomById = new Map(c.rooms.map((r) => [r.id, r]));
  const deviceById = new Map(devices.map((d) => [d.id, d]));
  const devicesByCircuit = new Map<string, Device[]>();
  const devicesByRoom = new Map<string, Device[]>();
  for (const d of devices) {
    if (d.circuitId) (devicesByCircuit.get(d.circuitId) ?? devicesByCircuit.set(d.circuitId, []).get(d.circuitId)!).push(d);
    if (d.room) (devicesByRoom.get(d.room) ?? devicesByRoom.set(d.room, []).get(d.room)!).push(d);
  }
  const levelOf = (id: string): string | undefined => c.building.fittings.find((f) => f.fitting === id)?.storey ?? c.building.lines.find((l) => l.line === id)?.storey ?? circuits.find((x) => x.circuit === id)?.storey;
  const report = (id: string, suffix: string, message: string, others: string[] = [], levelId?: string) => {
    issues.push({ id: `electrical.${suffix}.${id}`, code: `electrical.${suffix}`, systemId: SYS, severity: "error", message, elementIds: [id, ...others], levelId: levelId ?? levelOf(id) });
  };

  for (const fitting of c.building.fittings) {
    if (fitting.system !== "electrical" || fitting.kind === "panel" || deviceById.has(fitting.fitting)) continue;
    report(fitting.fitting, "fitting.unknown", "This electrical fitting has an unknown type. Choose a fitting with known load and connections.");
  }

  // switches and the lights they control
  for (const device of devices) {
    if (!SWITCH_TYPES.has(device.deviceType as never)) continue;
    const lights = controlledLights(device, devices);
    if (lights.length === 0) report(device.id, "switch.unconnected", "This switch has no connected light.");
    for (const target of device.controls) {
      const light = deviceById.get(target);
      if (!light || !LIGHTING_TYPES.has(light.deviceType as never)) report(device.id, "switch.target", "This switch refers to a light that is missing or cannot be controlled.", [target]);
    }
    if (lights.some((light) => light.circuitId !== device.circuitId)) report(device.id, "switch.circuit", "This switch and its lights are assigned to different circuits.", lights.map((l) => l.id));
  }

  // circuits, their cables and the fittings on them
  const panelIds = new Set(panels.map((p) => p.id));
  for (const circuit of circuits) {
    if (!panelIds.has(circuit.panel)) report(circuit.circuit, "circuit.panel", "This circuit has no connected electrical panel.", [], circuit.storey);
    for (const wire of circuit.disconnected) report(wire, "wire.disconnected", "This cable has no continuous route back to its electrical panel.", [circuit.circuit]);
    for (const id of circuit.unwired) report(id, "device.unwired", "This fitting has no cable connection back to its electrical panel.", [circuit.circuit]);
  }
  const fittingIds = new Set([...panelIds, ...deviceById.keys()]);
  const wireById = new Map(rawWires.map((wire) => [wire.id, wire]));
  for (const wire of rawWires) {
    if (!wire.circuitId || !circuitById.has(wire.circuitId)) report(wire.id, "wire.circuit", "This cable is not assigned to a valid electrical circuit.");
    for (const end of wire.ends) {
      if (wireEndExists(wire, end, fittingIds, wireById)) continue;
      report(wire.id, "wire.endpoint", "This cable refers to a fitting or panel that no longer exists.", [end.id]);
    }
  }

  if (panels.length === 0) {
    issues.push({ id: "electrical.panel.absent", systemId: SYS, severity: "warning", message: "No electrical panel in this house. Place a 100–200 A panel before circuiting devices.", elementIds: [], levelId: c.levels[0]?.id });
  }
  for (const panel of panels) {
    const onPanel = circuits.filter((x) => x.panel === panel.id);
    const used = onPanel.reduce((s, x) => s + x.poles, 0);
    if (used > panel.spaces) {
      issues.push({ id: `electrical.panel.spaces.${panel.id}`, systemId: SYS, severity: "error", message: `Panel “${panel.name}” uses ${used} spaces of ${panel.spaces}.`, elementIds: [panel.id, ...onPanel.map((x) => x.circuit)], levelId: panel.levelId });
    }
  }

  // receptacle spacing, from the product
  const receptaclesIn = (roomId: string) => devices.filter((d) => RECEPTACLE_TYPES.has(d.deviceType as never) && d.room === roomId);
  for (const spacing of product.spacing) {
    const room = roomById.get(spacing.room);
    if (!room) continue;
    issues.push({
      id: `electrical.receptacle.spacing.${room.id}`,
      systemId: SYS,
      severity: "error",
      message: `Room “${room.name}” has wall space more than ${formatModelLength(c, RECEPTACLE_MAX_FROM_POINT_MM)} from a receptacle (NEC 210.52).`,
      suggestion: `Add receptacles so no wall walk is farther than about ${formatModelLength(c, RECEPTACLE_MAX_FROM_POINT_MM, 1)} from one.`,
      elementIds: [room.id, ...receptaclesIn(room.id).map((d) => d.id)],
      levelId: room.levelId,
      fix: { type: "electrical.autoPlace", payload: { levelId: room.levelId, roomId: room.id } },
    });
  }

  // GFCI
  for (const device of devices) {
    if (!RECEPTACLE_TYPES.has(device.deviceType as never) || gfciProtected(device, circuitById)) continue;
    const loc = needsGfciLocation(c, device, device.room ? roomById.get(device.room) : undefined);
    if (!loc) continue;
    const where = loc === "kitchen-counter" ? "a kitchen counter" : loc === "bathroom" || loc === "powder" ? "a bathroom" : loc === "garage" ? "a garage" : loc === "laundry" ? "laundry" : "an exterior location";
    issues.push({
      id: `electrical.gfci.missing.${device.id}`,
      systemId: SYS,
      severity: "error",
      message: `${DEVICE_LABEL(device.deviceType)} “${device.label ?? device.name ?? device.id}” in ${where} is not GFCI-protected.`,
      elementIds: [device.id],
      levelId: device.levelId,
      fix: { type: "element.update", payload: { id: device.id, patch: { deviceType: "gfci-receptacle" } } },
    });
  }

  // loads and gauges
  const circuitIssues = (circuit: CircuitFact) => {
    const limit = continuousLimitVa(circuit.amps, circuit.poles);
    if (circuit.load > limit + 0.5) {
      issues.push({ id: `electrical.circuit.overload.${circuit.circuit}`, systemId: SYS, severity: "error", message: `Circuit “${circuit.label}” continuous load is ${Math.round(circuit.load)} VA, above 80 % of the ${circuit.amps} A breaker (${Math.round(limit)} VA).`, elementIds: [circuit.circuit, ...circuit.fittings], levelId: circuit.storey });
    }
    if (!gaugeIsAdequate(circuit.gauge, circuit.amps)) {
      issues.push({ id: `electrical.circuit.gauge.${circuit.circuit}`, systemId: SYS, severity: "error", message: `Circuit “${circuit.label}” is ${circuit.amps} A on ${circuit.gauge} AWG; ${minGaugeForAmps(circuit.amps)} AWG or thicker is required.`, elementIds: [circuit.circuit], levelId: circuit.storey, fix: { type: "element.update", payload: { id: circuit.circuit, patch: { wireGauge: minGaugeForAmps(circuit.amps) } } } });
    }
  };
  for (const circuit of circuits) circuitIssues(circuit);
  for (const wire of rawWires) {
    const circuit = wire.circuitId ? circuitById.get(wire.circuitId) : undefined;
    if (circuit && !gaugeIsAdequate(wire.gauge, circuit.amps)) {
      issues.push({ id: `electrical.wire.gauge.${wire.id}`, systemId: SYS, severity: "error", message: `Wire run on “${circuit.label}” is ${wire.gauge} AWG; ${minGaugeForAmps(circuit.amps)} AWG or thicker is required for a ${circuit.amps} A breaker.`, elementIds: [wire.id, circuit.circuit], levelId: wire.levelId });
    }
  }

  for (const device of devices) {
    if (device.circuitId && circuitById.has(device.circuitId)) continue;
    issues.push({ id: `electrical.device.uncircuited.${device.id}`, systemId: SYS, severity: "error", message: `${DEVICE_LABEL(device.deviceType)} “${device.label ?? device.name ?? device.id}” is not assigned to a valid electrical circuit.`, elementIds: [device.id, ...(device.circuitId && circuitById.has(device.circuitId) ? [device.circuitId] : [])], levelId: device.levelId });
  }

  // rooms: light, a switch at the door, a smoke detector, the kitchen's circuits
  for (const room of c.rooms) {
    if (room.roomType === "closet") continue;
    const inRoom = devicesByRoom.get(room.id) ?? [];
    if (!inRoom.some((d) => LIGHTING_TYPES.has(d.deviceType as never))) {
      issues.push({ id: `electrical.room.nolight.${room.id}`, systemId: SYS, severity: "warning", message: `Room “${room.name}” has no lighting outlet.`, elementIds: [room.id], levelId: room.levelId, fix: { type: "electrical.autoPlace", payload: { levelId: room.levelId } } });
    }
    const doors = doorsOfRoom(c, room);
    // An open-air terrace is lit from the switch inside the door that leads out.
    const outdoor = room.roomType === "other" && room.intent === "open-to-sky";
    if (doors.length > 0 && !outdoor) {
      const switches = inRoom.filter((d) => SWITCH_TYPES.has(d.deviceType as never));
      const hasNear = doors.some((door) => {
        const wall = c.wallById.get(door.wallId);
        if (!wall) return false;
        const mid = openingCentre(wall, door);
        return switches.some((sw) => distance(sw.position, mid) <= SWITCH_NEAR_DOOR_MM);
      });
      if (!hasNear) {
        issues.push({ id: `electrical.room.noswitch.${room.id}`, systemId: SYS, severity: "info", message: `Room “${room.name}” has no switch within ${formatModelLength(c, SWITCH_NEAR_DOOR_MM)} of an entry door.`, suggestion: `Place a switch within about ${formatModelLength(c, SWITCH_NEAR_DOOR_MM, 1)} of an entry.`, elementIds: [room.id, ...doors.map((d) => d.id)], levelId: room.levelId });
      }
    }
  }
  for (const room of c.rooms) {
    if (room.roomType !== "bedroom") continue;
    if ((devicesByRoom.get(room.id) ?? []).some((d) => d.deviceType === "smoke-detector")) continue;
    issues.push({ id: `electrical.smoke.bedroom.${room.id}`, systemId: SYS, severity: "error", message: `Bedroom “${room.name}” has no smoke detector.`, elementIds: [room.id], levelId: room.levelId, fix: { type: "electrical.autoPlace", payload: { levelId: room.levelId } } });
  }
  for (const level of c.levels) {
    if (devices.some((d) => d.levelId === level.id && d.deviceType === "co-detector")) continue;
    issues.push({ id: `electrical.co.level.${level.id}`, systemId: SYS, severity: "error", message: `${level.name} has no carbon monoxide detector.`, elementIds: c.rooms.filter((r) => r.levelId === level.id).map((r) => r.id), levelId: level.id, fix: { type: "electrical.autoPlace", payload: { levelId: level.id } } });
  }
  for (const room of c.rooms) {
    if (room.roomType !== "kitchen") continue;
    const sa = circuits.filter((x) => {
      if (x.amps !== 20 || x.poles !== 1) return false;
      const on = devicesByCircuit.get(x.circuit) ?? [];
      return on.some((d) => RECEPTACLE_TYPES.has(d.deviceType as never) && d.room === room.id) || /small appliance/i.test(x.label);
    });
    if (sa.length < 2) {
      const panel = panels[0];
      issues.push({ id: `electrical.kitchen.sa.${room.id}`, systemId: SYS, severity: "error", message: `Kitchen “${room.name}” has fewer than two 20 A small-appliance circuits.`, elementIds: [room.id, ...sa.map((x) => x.circuit)], levelId: room.levelId, fix: panel ? { type: "electrical.autoCircuit", payload: { panelId: panel.id } } : undefined });
    }
  }

  // a receptacle near a wet fixture
  for (const device of devices) {
    if (!RECEPTACLE_TYPES.has(device.deviceType as never) || gfciProtected(device, circuitById)) continue;
    const near = wetFixtureNear(c, device);
    if (!near) continue;
    issues.push({ id: `electrical.gfci.wet.${device.id}`, systemId: SYS, severity: "error", message: `Receptacle “${device.label ?? device.name ?? device.id}” is within ${formatModelSize(c, SINK_GFCI_MM)} of a ${near.kind} and is not GFCI-protected.`, elementIds: [device.id, near.fixture], levelId: device.levelId, fix: { type: "element.update", payload: { id: device.id, patch: { deviceType: "gfci-receptacle" } } } });
  }
  return issues;
}
