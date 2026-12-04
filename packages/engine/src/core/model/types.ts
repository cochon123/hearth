import type { HouseElement } from "./elements";
import type { HouseSettings } from "./settings";

export type { HouseSettings } from "./settings";

export interface Level {
  id: string;
  name: string;
  /** Finished floor elevation relative to ground, millimetres. */
  elevationMm: number;
  /** Storey height to the next floor (or roof), millimetres. */
  heightMm: number;
  order: number;
}

export interface HouseModel {
  schemaVersion: 1;
  id: string;
  name: string;
  description?: string;
  levels: Level[];
  /** Source of truth. Keyed by element.id. */
  elements: Record<string, HouseElement>;
  /** Display and design presets. Geometry is always millimetres. */
  settings?: HouseSettings;
  createdAt: string;
  updatedAt: string;
}

export function getLevel(model: HouseModel, id: string): Level | undefined {
  return model.levels.find((l) => l.id === id);
}

export function sortedLevels(model: HouseModel): Level[] {
  return [...model.levels].sort((a, b) => a.order - b.order);
}
