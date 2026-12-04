import { distance } from "@/core/geometry/points";
import { isRoom, isWall } from "@/core/model/guards";
import type { Command } from "@/core/commands/types";
import type { HouseModel } from "@/core/model/types";
import { RECEPTACLE_TYPES, SINK_GFCI_MM, BATH_ROOM_TYPES } from "./catalog";
import { deviceWorldPosition, devicesIn, plumbingFixtures, roomContaining } from "./geometry";
import { deviceRoom } from "./relationships";

export function gfciOk(deviceType: string): boolean {
  return deviceType === "gfci-receptacle";
}

export function needsGfciLocation(
  model: HouseModel,
  device: ReturnType<typeof devicesIn>[number],
  knownRoom?: ReturnType<typeof roomContaining>,
): string | null {
  const pos = deviceWorldPosition(device, model);
  const room = knownRoom ?? roomContaining(model, device.levelId, pos);
  if (room && (BATH_ROOM_TYPES.has(room.roomType) || room.roomType === "kitchen" || room.roomType === "garage" || room.roomType === "laundry")) {
    return room.roomType === "kitchen" ? "kitchen-counter" : room.roomType;
  }
  if (device.deviceType === "exterior-light") return null;
  if (RECEPTACLE_TYPES.has(device.deviceType) && room?.tags?.includes("envelope:open-to-sky")) return "exterior";
  if (RECEPTACLE_TYPES.has(device.deviceType) && device.wallId) {
    const wall = model.elements[device.wallId];
    if (wall && isWall(wall) && wall.wallRole === "external" && !room) return "exterior";
  }
  return null;
}


/** Whether the breaker of the receptacle's circuit protects it (GFCI, or GFCI and AFCI together), so the device need not be. */
function breakerProtects(model: HouseModel, device: { circuitId?: string }): boolean {
  const circuit = device.circuitId ? model.elements[device.circuitId] : undefined;
  const protection = circuit && circuit.kind === "electrical.circuit" ? (circuit as { protection?: string }).protection : undefined;
  return protection === "gfci" || protection === "dual";
}

/** The commands that make every receptacle that must be GFCI-protected one (in a wet room, outside, or beside a wet fixture): what the seeder applies. */
export function gfciFixes(model: HouseModel): Command[] {
  const fixes: Command[] = [];
  const devices = devicesIn(model).filter((d) => RECEPTACLE_TYPES.has(d.deviceType) && !gfciOk(d.deviceType) && !breakerProtects(model, d));
  const wet = plumbingFixtures(model).filter((f) => ["kitchen-sink", "utility-sink", "shower", "lavatory", "bathtub"].includes(f.fixtureType));
  for (const device of devices) {
    const room = deviceRoom(model, device);
    const near = wet.some((f) => f.levelId === device.levelId && distance(deviceWorldPosition(device, model), f.position) <= SINK_GFCI_MM);
    if (needsGfciLocation(model, device, room && isRoom(room) ? room : undefined) || near) fixes.push({ type: "element.update", payload: { id: device.id, patch: { deviceType: "gfci-receptacle" } } });
  }
  return fixes;
}

