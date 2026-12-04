import { resolvedEnvelope } from "@hearth/engine/src/core/envelope";
import { isRoof } from "@hearth/engine/src/core/model/guards";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { siteFoundation } from "@hearth/engine/src/core/site/site";
import { isHvacEquipment } from "@hearth/engine/src/systems/hvac/elements";
import { BASIS } from "./basis";
import { compare, needsInput, proven, round, type Subject } from "./make";
import { NBC_CLIMATE_PLACES, NBC_ENERGY_FENESTRATION, NBC_ENERGY_OPAQUE, type EnergyZone } from "./records";
import type { Obligation } from "./types";

const house: Subject = { key: "house", elementIds: [] };

type OpaqueUse = "ceilingBelowAttic" | "cathedralOrFlatRoof" | "wall" | "floorOverUnheated";

/** The town as Table C-2 spells it, or null when the house has none or the table does not list it. */
export function climatePlaceOf(name: string | undefined): { name: string; degreeDays: number; page: string } | null {
  const key = name?.trim().toLowerCase();
  if (!key) return null;
  const hit = Object.entries(NBC_CLIMATE_PLACES.value).find(([town]) => town.toLowerCase() === key);
  return hit ? { name: hit[0], degreeDays: hit[1].degreeDays, page: hit[1].page } : null;
}

/** The 9.36 zone whose band contains these degree-days. The upper end of a band is excluded. */
export function zoneForDegreeDays(days: number): EnergyZone | null {
  for (const [zone, [from, until]] of Object.entries(NBC_ENERGY_OPAQUE.value.zones) as [EnergyZone, [number, number]][]) {
    if (days >= from && days < until) return zone;
  }
  return null;
}

function heatRecovery(model: HouseModel): boolean {
  return Object.values(model.elements).some((el) => isHvacEquipment(el) && el.equipmentType === "erv");
}

function roofRow(model: HouseModel): OpaqueUse | null {
  const roofs = Object.values(model.elements).filter(isRoof);
  if (roofs.length > 0 && roofs.every((roof) => roof.roofType === "flat")) return "cathedralOrFlatRoof";
  const preset = resolvedEnvelope(model).roof.preset;
  if (preset === "attic") return "ceilingBelowAttic";
  if (preset === "rafters" || preset === "flat-warm") return "cathedralOrFlatRoof";
  return null;
}

function floorOverUnheated(model: HouseModel): boolean {
  if (siteFoundation(model.settings?.site) === "crawlspace") return true;
  return resolvedEnvelope(model).floor.preset === "suspended";
}

/**
 * The four prescriptive energy debts, 9.36.2.6 and 9.36.2.7, on the row for the town's degree-days.
 * No town, or a town the table does not list, is a question and is never proven.
 */
export function energyObligations(model: HouseModel): Obligation[] {
  const env = resolvedEnvelope(model);
  const place = climatePlaceOf(model.settings?.site?.locality);
  const zone = place ? zoneForDegreeDays(place.degreeDays) : null;
  const town = [{ what: "house.town", elementIds: [] as string[] }];
  if (!place || !zone) {
    return (["wall", "roof", "floor", "window"] as const).map((part) =>
      needsInput(
        part === "wall" ? "envelope.wall-insulation" : part === "roof" ? "envelope.roof-insulation" : part === "floor" ? "envelope.floor-insulation" : "envelope.window-u",
        house,
        { measured: round(env.u[part], 3), required: null, unit: "u-value", test: "at-most", basis: part === "window" ? BASIS.nbcEnergyFenestration : BASIS.nbcEnergyOpaque },
        town,
        { code: "zone-not-known", params: { part } },
      ),
    );
  }
  const table = heatRecovery(model) ? NBC_ENERGY_OPAQUE.value.withHeatRecovery : NBC_ENERGY_OPAQUE.value.withoutHeatRecovery;
  const opaque = (kind: "envelope.wall-insulation" | "envelope.roof-insulation" | "envelope.floor-insulation", part: "wall" | "roof" | "floor", row: OpaqueUse): Obligation => {
    const rsi = table[row][zone];
    return compare(
      kind,
      house,
      { measured: round(env.u[part], 3), required: round(1 / rsi, 3), unit: "u-value", test: "at-most", basis: BASIS.nbcEnergyOpaque },
      { detail: { code: "lets-heat-through", params: { part } }, satisfy: { code: "add-insulation", params: { rsi } } },
    );
  };
  const roof = roofRow(model);
  const maxU = round(NBC_ENERGY_FENESTRATION.value.maxU[zone], 3);
  const windowU = round(env.u.window, 3);
  const window: Obligation = windowU <= maxU
    ? proven("envelope.window-u", house, { measured: windowU, required: maxU, unit: "u-value", test: "at-most", basis: BASIS.nbcEnergyFenestration }, { code: "window-u-within-table", params: {} })
    : needsInput(
        "envelope.window-u",
        house,
        { measured: windowU, required: maxU, unit: "u-value", test: "at-most", basis: BASIS.nbcEnergyFenestration },
        [{ what: "window.energy-rating", elementIds: [] }],
        { code: "energy-rating-unknown", params: {} },
      );
  return [
    opaque("envelope.wall-insulation", "wall", "wall"),
    roof ? opaque("envelope.roof-insulation", "roof", roof) : needsInput("envelope.roof-insulation", house, { measured: round(env.u.roof, 3), required: null, unit: "u-value", test: "at-most", basis: BASIS.nbcEnergyOpaque }, [{ what: "roof.kind", elementIds: [] }], { code: "roof-row-unknown", params: {} }),
    floorOverUnheated(model) ? opaque("envelope.floor-insulation", "floor", "floorOverUnheated") : needsInput("envelope.floor-insulation", house, { measured: round(env.u.floor, 3), required: null, unit: "u-value", test: "at-most", basis: BASIS.nbcEnergyOpaque }, [{ what: "floor.over-unheated", elementIds: [] }], { code: "floor-row-unknown", params: {} }),
    window,
  ];
}
