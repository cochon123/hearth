import { DEFAULTS } from "@/core/model/defaults";
import { getLevel, type HouseModel } from "@/core/model/types";

export function levelHeightMm(model: HouseModel, levelId: string): number {
  return getLevel(model, levelId)?.heightMm ?? DEFAULTS.levelHeightMm;
}

export function levelElevationMm(model: HouseModel, levelId: string): number {
  return getLevel(model, levelId)?.elevationMm ?? 0;
}
