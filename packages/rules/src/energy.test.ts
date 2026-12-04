import { safeParseHouseModel } from "@hearth/engine/src/core/model/schema";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { describe, expect, it } from "vitest";
import { sampleHouses } from "./defects/houses";
import { climatePlaceOf, energyObligations, zoneForDegreeDays } from "./energy";
import { buildLedger } from "./ledger";
import { NBC_CLIMATE_PLACES, NBC_ENERGY_OPAQUE } from "./records";

function withTown(house: HouseModel, locality: string | undefined): HouseModel {
  return { ...house, settings: { ...house.settings, site: { ...house.settings?.site, ...(locality ? { locality } : {}) } } };
}

describe("heating degree-days by town", () => {
  it("holds every Alberta location in Table C-2, with Calgary at 5 000 on page C-11", () => {
    const places = Object.entries(NBC_CLIMATE_PLACES.value);
    expect(places).toHaveLength(147);
    expect(NBC_CLIMATE_PLACES.value.Calgary).toEqual({ degreeDays: 5000, page: "C-11" });
    expect(NBC_CLIMATE_PLACES.value.Edmonton).toEqual({ degreeDays: 5120, page: "C-11" });
    expect(NBC_CLIMATE_PLACES.value.Lethbridge).toEqual({ degreeDays: 4500, page: "C-12" });
    expect(NBC_CLIMATE_PLACES.value["Rainbow Lake"]).toEqual({ degreeDays: 7200, page: "C-13" });
    expect(NBC_CLIMATE_PLACES.value["Embarras Portage"]).toEqual({ degreeDays: 7100, page: "C-12" });
    expect(NBC_CLIMATE_PLACES.value["Rocky Mountain House"]).toEqual({ degreeDays: 5640, page: "C-13" });
    expect(NBC_CLIMATE_PLACES.where).toMatch(/printed page/);
    expect(NBC_CLIMATE_PLACES.evidence.startsWith("Read in the NRC PDF")).toBe(true);
  });

  it("puts the degree-days in the table's own zone bands", () => {
    expect(zoneForDegreeDays(5000)).toBe("7A");
    expect(zoneForDegreeDays(4999)).toBe("6");
    expect(zoneForDegreeDays(6000)).toBe("7B");
    expect(zoneForDegreeDays(7000)).toBe("8");
    expect(zoneForDegreeDays(4460)).toBe("6");
    expect(climatePlaceOf("calgary")?.degreeDays).toBe(5000);
    expect(climatePlaceOf("nowhere")).toBeNull();
  });

  it("asks which town, and does not prove, when the house has none", () => {
    const house = sampleHouses()[0]!.house;
    const rows = energyObligations(house);
    expect(rows.map((row) => row.kind).sort()).toEqual(["envelope.floor-insulation", "envelope.roof-insulation", "envelope.wall-insulation", "envelope.window-u"]);
    for (const row of rows) {
      expect(row.state).toBe("needs-input");
      expect(row.missing.map((m) => m.what)).toContain("house.town");
    }
    const named = energyObligations(withTown(house, "Not A Town"));
    for (const row of named) expect(row.state).toBe("needs-input");
  });

  it("measures the wall against zone 7A once the town is Calgary", () => {
    const house = withTown(sampleHouses()[0]!.house, "Calgary");
    const wall = energyObligations(house).find((row) => row.kind === "envelope.wall-insulation")!;
    const rsi = NBC_ENERGY_OPAQUE.value.withoutHeatRecovery.wall["7A"];
    expect(wall.required).toBeCloseTo(1 / rsi, 3);
    expect(wall.state === "proven" || wall.state === "failed").toBe(true);
    expect(wall.missing).toEqual([]);
  });

  it("still opens a house that has no town, and one that names Calgary", () => {
    const house = sampleHouses()[0]!.house;
    expect(safeParseHouseModel(JSON.parse(JSON.stringify(house))).success).toBe(true);
    expect(safeParseHouseModel(JSON.parse(JSON.stringify(withTown(house, "Calgary")))).success).toBe(true);
    const ledger = buildLedger(house);
    const energy = ledger.obligations.filter((row) => row.kind.startsWith("envelope.") && row.kind !== "envelope.vapour-barrier" && row.kind !== "envelope.wall-build-up");
    expect(energy.every((row) => row.state === "needs-input")).toBe(true);
  });
});
