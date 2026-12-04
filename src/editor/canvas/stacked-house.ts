import type { HouseModel } from "@/core/model/types";

/** References from one element to another that follow the new ids when a storey is copied. */
const REFERENCES = ["wallId", "hostId", "roomId", "fromId", "toId", "circuitId"] as const;

/**
 * A house of `storeys` floors made by standing copies of the lowest storey of a given house on one another: each copy has its own level and its own element ids (`<id>_s<n>`).
 * For tests and measurements that want a tall house without a house file (the real ten-storey is on one machine only).
 */
export function stackedHouse(house: HouseModel, storeys: number): HouseModel {
  const base = [...house.levels].sort((a, b) => a.elevationMm - b.elevationMm)[0]!;
  const ofBase = Object.values(house.elements).filter((el) => el.levelId === base.id);
  const inBase = new Set(ofBase.map((el) => el.id));
  const out: HouseModel = { ...JSON.parse(JSON.stringify(house)), levels: [], elements: {} };
  for (let i = 0; i < storeys; i++) {
    const levelId = `${base.id}_s${i}`;
    out.levels.push({ ...base, id: levelId, name: `Storey ${i + 1}`, elevationMm: i * base.heightMm, order: i });
    for (const el of ofBase) {
      const copy = JSON.parse(JSON.stringify(el)) as Record<string, unknown>;
      copy.id = `${el.id}_s${i}`;
      copy.levelId = levelId;
      for (const key of REFERENCES) {
        const v = copy[key];
        if (typeof v === "string" && inBase.has(v)) copy[key] = `${v}_s${i}`;
      }
      out.elements[copy.id as string] = copy as unknown as typeof el;
    }
  }
  return out;
}
