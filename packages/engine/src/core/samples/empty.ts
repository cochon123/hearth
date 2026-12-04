import { createId } from "../ids";
import { DEFAULTS } from "../model/defaults";
import { DEFAULT_HOUSE_SETTINGS } from "../model/settings";
import type { HouseModel } from "../model/types";

export function createEmptyHouse(now = new Date().toISOString()): HouseModel {
  const levelId = createId("lvl");
  return {
    schemaVersion: 1,
    id: createId("house"),
    name: "Untitled house",
    description: undefined,
    levels: [
      {
        id: levelId,
        name: "Ground",
        elevationMm: 0,
        heightMm: DEFAULTS.levelHeightMm,
        order: 0,
      },
    ],
    elements: {},
    settings: { ...DEFAULT_HOUSE_SETTINGS },
    createdAt: now,
    updatedAt: now,
  };
}
