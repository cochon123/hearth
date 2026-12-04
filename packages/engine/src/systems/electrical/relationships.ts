import { wallMountPose } from "@/systems/wall-mount";
import { pointInPolygon } from "@/core/geometry/polygons";
import { isRoom } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";
import { DEVICE_SPECS, LIGHTING_TYPES, SWITCH_TYPES } from "./catalog";
import { isElectricalDevice, type ElectricalDeviceElement } from "./elements";

/** Canonical direction is switch → loads. Read old light → switch links only
 * when the switch has no explicit list; an empty list intentionally controls nothing. */
export function controlledLights(model: HouseModel, sw: ElectricalDeviceElement): ElectricalDeviceElement[] {
  if (!SWITCH_TYPES.has(sw.deviceType)) return [];
  const devices = Object.values(model.elements).filter(isElectricalDevice);
  return devices.filter(light => LIGHTING_TYPES.has(light.deviceType) &&
    (sw.controlledByIds !== undefined ? sw.controlledByIds.includes(light.id) : light.controlledByIds?.includes(sw.id)));
}

/** Never choose a room by searching through the opposite side of a shared wall. */
export function deviceRoom(model: HouseModel, device: ElectricalDeviceElement) {
  const declared = device.roomId ? model.elements[device.roomId] : undefined;
  // Almost every generated fitting already names its room. Resolve that in
  // constant time, while checking ceiling positions so moved lights cannot
  // keep an obsolete room assignment.
  if (declared && isRoom(declared) && declared.levelId === device.levelId &&
      (DEVICE_SPECS[device.deviceType].wallHosted || pointInPolygon(device.position, declared.polygon))) return declared;
  const rooms = Object.values(model.elements).filter(isRoom).filter(room => room.levelId === device.levelId);
  if (device.wallId && device.wallSide !== undefined) {
    const pose = wallMountPose(model, device.levelId, device, device.mountHeightMm);
    const face = { x: pose.position.x + Math.sin(pose.yaw) * 60, y: pose.position.y + Math.cos(pose.yaw) * 60 };
    return rooms.find(room => pointInPolygon(face, room.polygon));
  }
  const inside = rooms.filter(room => pointInPolygon(device.position, room.polygon));
  if (inside.length === 1) return inside[0];
  const targetRooms = new Set(controlledLights(model, device).flatMap(light =>
    rooms.filter(room => pointInPolygon(light.position, room.polygon)).map(room => room.id)));
  return targetRooms.size === 1 ? rooms.find(room => targetRooms.has(room.id)) : undefined;
}
