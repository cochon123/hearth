import type { BuildingCode, ClimatePreset } from "../model/settings";
import { MATERIALS, type MaterialId } from "./materials";

/**
 * The envelope: what the outside walls, the lowest floor and the roof are
 * built from, layer by layer from the inside out, and how much heat each one
 * lets through. A house that never chose gets a build-up sized for its
 * climate, so someone sketching never has to think about it, and the
 * drawings, heating loads and checks always have real layers to read.
 */

export interface AssemblyLayer {
  material: MaterialId;
  thicknessMm: number;
}

export const ASSEMBLY_USES = ["wall", "roof", "floor"] as const;
export type AssemblyUse = (typeof ASSEMBLY_USES)[number];

export interface Assembly {
  /** Preset family the layers came from, when they came from one. */
  preset?: AssemblyPresetId;
  /** Inside face first. */
  layers: AssemblyLayer[];
}

export const GLAZING_TYPES = ["single", "double", "triple"] as const;
export type GlazingType = (typeof GLAZING_TYPES)[number];

export const GLAZING_LABELS: Record<GlazingType, string> = {
  single: "Single glazing",
  double: "Double glazing, low-e",
  triple: "Triple glazing",
};

/** Whole-window U-value, W/m²·K. */
const GLAZING_U: Record<GlazingType, number> = {
  single: 5.0,
  double: 1.6,
  triple: 1.0,
};

/** What the person (or the design partner) chose. Anything missing is derived. */
export interface HouseEnvelope {
  wall?: Assembly;
  roof?: Assembly;
  floor?: Assembly;
  glazing?: GlazingType;
}

/** Highest heat loss each part may have, W/m²·K, by climate. Prescriptive-style values. */
export const U_TARGETS: Record<ClimatePreset, Record<AssemblyUse | "window", number>> = {
  cold: { wall: 0.21, roof: 0.14, floor: 0.22, window: 1.3 },
  mixed: { wall: 0.3, roof: 0.18, floor: 0.3, window: 1.8 },
  "hot-humid": { wall: 0.5, roof: 0.25, floor: 0.6, window: 3.0 },
  "hot-dry": { wall: 0.45, roof: 0.22, floor: 0.6, window: 2.8 },
};

/** Surface resistances, m²·K/W: inside by use, outside, and the ground under a slab. */
const R_INSIDE: Record<AssemblyUse, number> = { wall: 0.13, roof: 0.1, floor: 0.17 };
const R_OUTSIDE = 0.04;
const R_GROUND = 0.5;

export const ASSEMBLY_PRESETS = {
  "timber-frame": { use: "wall", label: "Timber frame, insulated board outside, render" },
  masonry: { use: "wall", label: "Block wall, external insulation, render" },
  attic: { use: "roof", label: "Pitched roof, insulated ceiling, ventilated loft" },
  // Used for flat timber roofs as well as pitched ones, so the label names neither.
  rafters: { use: "roof", label: "Timber roof, insulation between the beams" },
  "flat-warm": { use: "roof", label: "Flat concrete roof, insulation above" },
  slab: { use: "floor", label: "Concrete slab on insulation" },
  suspended: { use: "floor", label: "Timber floor over a ventilated crawlspace" },
} as const satisfies Record<string, { use: AssemblyUse; label: string }>;

export type AssemblyPresetId = keyof typeof ASSEMBLY_PRESETS;

export const ASSEMBLY_PRESET_IDS = Object.keys(ASSEMBLY_PRESETS) as AssemblyPresetId[];

export function presetsFor(use: AssemblyUse): AssemblyPresetId[] {
  return ASSEMBLY_PRESET_IDS.filter((id) => ASSEMBLY_PRESETS[id].use === use);
}

export function isAssemblyPresetId(value: unknown): value is AssemblyPresetId {
  return typeof value === "string" && value in ASSEMBLY_PRESETS;
}

interface PresetShape {
  layers: AssemblyLayer[];
  /** Index of the layer that grows until the build-up meets its target. */
  grow: number;
}

function L(material: MaterialId, thicknessMm: number): AssemblyLayer {
  return { material, thicknessMm };
}

function presetShape(id: AssemblyPresetId): PresetShape {
  switch (id) {
    case "timber-frame":
      return {
        layers: [L("gypsum-board", 13), L("vapour-control", 1), L("stud-insulated", 140), L("osb", 12), L("wood-fibre", 20), L("render", 10)],
        grow: 4,
      };
    case "masonry":
      return {
        layers: [L("plaster", 15), L("concrete-block", 190), L("eps", 50), L("render", 10)],
        grow: 2,
      };
    case "attic":
      return {
        layers: [
          L("gypsum-board", 13),
          L("vapour-control", 1),
          L("joist-insulated", 140),
          L("loose-fill", 100),
          L("cavity", 600),
          L("osb", 12),
          L("weather-membrane", 1),
          L("roof-covering", 20),
        ],
        grow: 3,
      };
    case "rafters":
      return {
        layers: [
          L("gypsum-board", 13),
          L("vapour-control", 1),
          L("rafter-insulated", 200),
          L("wood-fibre", 40),
          L("weather-membrane", 1),
          L("cavity", 40),
          L("roof-covering", 20),
        ],
        grow: 3,
      };
    case "flat-warm":
      return {
        layers: [L("plaster", 10), L("concrete", 200), L("vapour-control", 1), L("pir", 80), L("roof-waterproofing", 5), L("gravel", 50)],
        grow: 3,
      };
    case "slab":
      return {
        layers: [L("floor-finish", 15), L("screed", 60), L("xps", 50), L("damp-proof", 1), L("concrete", 100)],
        grow: 2,
      };
    case "suspended":
      return {
        layers: [L("floor-finish", 15), L("osb", 22), L("joist-insulated", 200), L("mineral-wool", 0), L("cavity", 400)],
        grow: 3,
      };
  }
}

/** Layers between the inside and the first ventilated gap: the part that keeps heat in. */
function thermalLayers(assembly: Assembly): AssemblyLayer[] {
  const out: AssemblyLayer[] = [];
  for (const layer of assembly.layers) {
    if (MATERIALS[layer.material].role === "cavity") break;
    out.push(layer);
  }
  return out;
}

function ventilated(assembly: Assembly): boolean {
  return assembly.layers.some((l) => MATERIALS[l.material].role === "cavity");
}

/** Total thermal resistance, m²·K/W, surfaces included. */
function assemblyR(assembly: Assembly, use: AssemblyUse): number {
  let r = R_INSIDE[use];
  for (const layer of thermalLayers(assembly)) {
    const k = MATERIALS[layer.material].conductivity;
    if (k > 0 && layer.thicknessMm > 0) r += layer.thicknessMm / 1000 / k;
  }
  // Past a ventilated gap the outside air is still: count it like a second inside face.
  r += ventilated(assembly) ? R_INSIDE[use] : R_OUTSIDE;
  if (use === "floor" && !ventilated(assembly)) r += R_GROUND;
  return r;
}

/** Heat loss, W/m²·K. */
export function assemblyU(assembly: Assembly, use: AssemblyUse): number {
  return 1 / assemblyR(assembly, use);
}

/** Overall thickness, millimetres. Ventilated loft and crawl gaps are not part of the wall. */
export function assemblyThicknessMm(assembly: Assembly): number {
  return assembly.layers.reduce((sum, l) => sum + l.thicknessMm, 0);
}

/** Insulation thickness steps, millimetres. */
const GROW_STEP_MM = 10;
const GROW_MAX_MM = 600;

/**
 * A preset's layers with its growing insulation layer sized, in 10 mm
 * steps, just thick enough for the build-up to meet the climate's target.
 * A layer that ends up with nothing is left out.
 */
const sizedCache = new Map<string, Assembly>();

export function sizedPreset(id: AssemblyPresetId, climate: ClimatePreset): Assembly {
  const key = `${id}:${climate}`;
  const hit = sizedCache.get(key);
  if (hit) return { preset: hit.preset, layers: hit.layers.map((l) => ({ ...l })) };
  const { layers, grow } = presetShape(id);
  const use = ASSEMBLY_PRESETS[id].use;
  const target = U_TARGETS[climate][use];
  const at = (t: number): Assembly => ({
    preset: id,
    layers: layers
      .map((l, i) => (i === grow ? { ...l, thicknessMm: t } : { ...l }))
      .filter((l) => l.thicknessMm > 0),
  });
  let thickness = 0;
  while (thickness < GROW_MAX_MM && assemblyU(at(thickness), use) > target) thickness += GROW_STEP_MM;
  const sized = at(thickness);
  sizedCache.set(key, sized);
  return { preset: sized.preset, layers: sized.layers.map((l) => ({ ...l })) };
}

const LIGHT_FRAME: ReadonlySet<BuildingCode> = new Set(["irc", "nbc", "ncc", "nzbc"]);

/** How houses are usually built under each family of rules. */
export function defaultPresets(
  code: BuildingCode | undefined,
  options: { flatRoofsOnly?: boolean; crawlspace?: boolean } = {},
): Record<AssemblyUse, AssemblyPresetId> {
  const light = code ? LIGHT_FRAME.has(code) : true;
  return {
    wall: light ? "timber-frame" : "masonry",
    roof: options.flatRoofsOnly ? (light ? "rafters" : "flat-warm") : light ? "attic" : "rafters",
    floor: options.crawlspace ? "suspended" : "slab",
  };
}

export function defaultGlazing(climate: ClimatePreset): GlazingType {
  return climate === "cold" ? "triple" : "double";
}

export function windowU(glazing: GlazingType): number {
  return GLAZING_U[glazing];
}
