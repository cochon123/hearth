/** What the house's envelope is, and how much heat it loses, from the house record of a resolved building: the parts the person chose, the rest sized for the climate. */
import { MATERIALS, U_TARGETS, assemblyU, defaultGlazing, defaultPresets, houseBuildingCode, houseClimate, sizedPreset, windowU, type Assembly, type AssemblyUse, type GlazingType } from "@hearth/engine/hvac";
import type { ResolvedBuilding } from "./types";

export function resolveEnvelope(b: ResolvedBuilding) {
  const h = b.house;
  const climate = houseClimate({ climate: h?.climate } as Parameters<typeof houseClimate>[0]);
  const code = houseBuildingCode({ buildingCode: h?.buildingCode } as Parameters<typeof houseBuildingCode>[0]);
  const presets = defaultPresets(code, { flatRoofsOnly: b.roofs.length > 0 && b.roofs.every((r) => r.form === "flat"), crawlspace: h?.site?.foundation === "crawlspace" });
  const chosen = h?.envelope;
  const pick = (use: AssemblyUse): Assembly => {
    const assembly = chosen?.[use];
    return assembly ? { layers: assembly.layers.map((l) => ({ material: l.material as keyof typeof MATERIALS, thicknessMm: l.thickness / 10 })) } : sizedPreset(presets[use], climate);
  };
  const wall = pick("wall"), roof = pick("roof"), floor = pick("floor");
  const glazing = (chosen?.glazing ?? defaultGlazing(climate)) as GlazingType;
  return { climate, wall, roof, floor, glazing, u: { wall: assemblyU(wall, "wall"), roof: assemblyU(roof, "roof"), floor: assemblyU(floor, "floor"), window: windowU(glazing) }, target: U_TARGETS[climate] };
}
