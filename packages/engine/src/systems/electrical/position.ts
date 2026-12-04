import { pointAlongSegment } from "@/core/geometry/segments";
import { isWall } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";
import type { ElectricalDeviceElement, ElectricalPanelElement } from "./elements";

/** World position for a wall-hosted device, kept free of presentation catalogs. */
export function deviceWorldPosition(device: ElectricalDeviceElement, model: HouseModel) {
  if (device.wallId != null && device.offsetMm != null) {
    const wall = model.elements[device.wallId];
    if (wall && isWall(wall)) return pointAlongSegment(wall.a, wall.b, device.offsetMm);
  }
  return device.position;
}

export function panelWorldPosition(panel: ElectricalPanelElement, model: HouseModel) {
  if (panel.wallId != null && panel.offsetMm != null) {
    const wall = model.elements[panel.wallId];
    if (wall && isWall(wall)) return pointAlongSegment(wall.a, wall.b, panel.offsetMm);
  }
  return panel.position;
}
