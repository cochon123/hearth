import { createEmptyHouse } from "../samples/empty";
import type { HouseModel } from "../model/types";
import { approvalFingerprint, structureFingerprint } from "./fingerprint";

/** For tests: a one-wall house Hearth knows everything about, so nothing is assumed. No engineer has checked it. */
export function placedHouse(): HouseModel {
  const house = createEmptyHouse();
  const levelId = house.levels[0]!.id;
  return {
    ...house,
    elements: {
      w1: {
        id: "w1",
        kind: "wall",
        systemId: "architecture",
        levelId,
        a: { x: 0, y: 0 },
        b: { x: 4000, y: 0 },
        thicknessMm: 200,
        heightMm: 2700,
        isLoadBearing: false,
        wallRole: "internal",
      },
    },
    settings: {
      ...house.settings,
      location: { country: "FR" },
      site: {
        boundary: [
          { x: -10000, y: 10000 },
          { x: 10000, y: 10000 },
          { x: 10000, y: -10000 },
          { x: -10000, y: -10000 },
        ],
        soil: "sand",
        water: "mains",
        waste: "sewer",
      },
    },
  };
}

/** For tests: `placedHouse` with a named structural engineer's check on record. Only the building approval is left. */
export function checkedHouse(): HouseModel {
  const house = placedHouse();
  return {
    ...house,
    settings: {
      ...house.settings,
      engineering: { confirmedFor: structureFingerprint(house), confirmedOn: "2026-10-01", engineer: "A. Engineer" },
    },
  };
}

/** For tests: `checkedHouse` approved by the building office too. Both reviews recorded; still not for construction. */
export function approvedHouse(): HouseModel {
  const house = checkedHouse();
  return {
    ...house,
    settings: {
      ...house.settings,
      approval: { approvedFor: approvalFingerprint(house), approvedOn: "2026-10-02", reference: "PC-2026-0001" },
    },
  };
}
