import { isRoof } from "../model/guards";
import { houseBuildingCode, houseClimate, type ClimatePreset } from "../model/settings";
import type { HouseModel } from "../model/types";
import { siteFoundation } from "../site/site";
import {
  U_TARGETS,
  assemblyU,
  defaultGlazing,
  defaultPresets,
  sizedPreset,
  windowU,
  type Assembly,
  type AssemblyUse,
  type GlazingType,
} from "./assemblies";

interface ResolvedEnvelope {
  climate: ClimatePreset;
  wall: Assembly;
  roof: Assembly;
  floor: Assembly;
  glazing: GlazingType;
  /** Which parts were chosen rather than derived. */
  chosen: Record<AssemblyUse | "glazing", boolean>;
  u: Record<AssemblyUse | "window", number>;
  target: Record<AssemblyUse | "window", number>;
}

const cache = new WeakMap<HouseModel, ResolvedEnvelope>();

/** The envelope the house is drawn, checked and heated with: chosen parts, the rest sized for the climate. */
export function resolvedEnvelope(model: HouseModel): ResolvedEnvelope {
  const hit = cache.get(model);
  if (hit) return hit;
  const settings = model.settings;
  const climate = houseClimate(settings);
  const roofs = Object.values(model.elements).filter(isRoof);
  const presets = defaultPresets(houseBuildingCode(settings), {
    flatRoofsOnly: roofs.length > 0 && roofs.every((r) => r.roofType === "flat"),
    crawlspace: siteFoundation(settings?.site) === "crawlspace",
  });
  const chosen = settings?.envelope ?? {};
  const pick = (use: AssemblyUse): Assembly => chosen[use] ?? sizedPreset(presets[use], climate);
  const wall = pick("wall");
  const roof = pick("roof");
  const floor = pick("floor");
  const glazing = chosen.glazing ?? defaultGlazing(climate);
  const target = U_TARGETS[climate];
  const value: ResolvedEnvelope = {
    climate,
    wall,
    roof,
    floor,
    glazing,
    chosen: {
      wall: Boolean(chosen.wall),
      roof: Boolean(chosen.roof),
      floor: Boolean(chosen.floor),
      glazing: Boolean(chosen.glazing),
    },
    u: {
      wall: assemblyU(wall, "wall"),
      roof: assemblyU(roof, "roof"),
      floor: assemblyU(floor, "floor"),
      window: windowU(glazing),
    },
    target: { ...target },
  };
  cache.set(model, value);
  return value;
}
