import { isRoom } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";
import type { RoomElement } from "@/core/model/elements";
import type { Point2 } from "@/core/geometry/points";
import { planOf } from "@/systems/services/plan";
import { breakingOpeningsOnEdgeIn, receptacleServesRoomIn, receptacleSpacingGapsIn, type SpacingDevice } from "./analysis";
import { deviceWorldPosition, devicesOnLevel, roomEdges, type RoomEdge } from "./geometry";
import type { ElectricalDeviceElement } from "./elements";

export type { ReceptacleSpacingGap } from "./analysis";

export function breakingOpeningsOnEdge(model: HouseModel, edge: RoomEdge): { offsetMm: number; widthMm: number }[] {
  return breakingOpeningsOnEdgeIn(planOf(model), edge);
}

export function receptacleServesRoom(device: { position: Point2; levelId: string; roomId?: string }, room: RoomElement): boolean {
  return receptacleServesRoomIn(device, room);
}

const spacingDevice = (model: HouseModel, d: ElectricalDeviceElement): SpacingDevice => ({ deviceType: d.deviceType, levelId: d.levelId, roomId: d.roomId, position: d.position, worldPosition: deviceWorldPosition(d, model) });

/**
 * Uncovered wall spans in a room under NEC 210.52(A): each room-edge segment is measured independently; door openings ≥ 900 mm break the wall line; any usable run ≥ 600 mm must have a
 * receptacle within 1.8 m of every point along that run. (The analysis is `analysis.ts`'s, which also runs on the compiled building.)
 */
export function receptacleSpacingGaps(model: HouseModel, roomId: string, devices?: readonly ElectricalDeviceElement[]) {
  const room = model.elements[roomId];
  if (!room || !isRoom(room)) return [];
  return receptacleSpacingGapsFor(model, room, devices ?? devicesOnLevel(model, room.levelId), roomEdges(model, room));
}

export function receptacleSpacingGapsFor(model: HouseModel, room: RoomElement, devices: readonly ElectricalDeviceElement[], edges: readonly RoomEdge[]) {
  return receptacleSpacingGapsIn(planOf(model), room, devices.map((d) => spacingDevice(model, d)), edges);
}
