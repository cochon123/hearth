/** Compiled room outlines supplied by the application, so placement can use the same clear faces as validation without an engine-to-compiler dependency. */
import type { Point2 } from "./geometry/points";
import { noteQuietFallback } from "./quiet-fallbacks";
import type { HouseModel } from "./model/types";

export interface BuildingRoomOutline { id: string; polygon: Point2[] }
let reader: ((model: HouseModel) => readonly BuildingRoomOutline[] | null) | null = null;

export function provideBuildingRooms(read: NonNullable<typeof reader>): void {
  reader = read;
}

/** Standalone command generation can still draw a proposal before a building reader is loaded. Validation always requires its registered reader. */
export function buildingRooms(model: HouseModel): readonly BuildingRoomOutline[] | null {
  if (!reader) noteQuietFallback("room-reader");
  return reader?.(model) ?? null;
}
