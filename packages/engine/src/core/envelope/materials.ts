/**
 * What the layers of a wall, floor or roof are made of, with the thermal
 * conductivity each one carries (W/m·K). Framed layers (studs, rafters or
 * joists with insulation between) use an effective value that already
 * counts the timber bridging through the insulation.
 */

type MaterialRole = "finish" | "board" | "structure" | "insulation" | "membrane" | "cavity" | "cladding";

interface Material {
  label: string;
  role: MaterialRole;
  /** W/m·K. Ignored for cavities, which count as a ventilated gap. */
  conductivity: number;
}

export const MATERIALS = {
  "gypsum-board": { label: "Plasterboard", role: "finish", conductivity: 0.25 },
  plaster: { label: "Plaster", role: "finish", conductivity: 0.5 },
  "floor-finish": { label: "Floor finish", role: "finish", conductivity: 0.13 },
  screed: { label: "Screed", role: "structure", conductivity: 1.3 },
  "vapour-control": { label: "Vapour control and air barrier", role: "membrane", conductivity: 0.2 },
  "weather-membrane": { label: "Breather membrane", role: "membrane", conductivity: 0.2 },
  "damp-proof": { label: "Damp-proof membrane", role: "membrane", conductivity: 0.2 },
  osb: { label: "OSB sheathing", role: "board", conductivity: 0.13 },
  plywood: { label: "Plywood deck", role: "board", conductivity: 0.13 },
  "stud-insulated": { label: "Timber studs, insulation between", role: "structure", conductivity: 0.052 },
  "joist-insulated": { label: "Timber joists, insulation between", role: "structure", conductivity: 0.052 },
  "rafter-insulated": { label: "Rafters, insulation between", role: "structure", conductivity: 0.052 },
  "concrete-block": { label: "Concrete block", role: "structure", conductivity: 1.0 },
  "clay-block": { label: "Insulating clay block", role: "structure", conductivity: 0.25 },
  concrete: { label: "Reinforced concrete", role: "structure", conductivity: 2.3 },
  "mineral-wool": { label: "Mineral wool", role: "insulation", conductivity: 0.037 },
  "loose-fill": { label: "Blown insulation", role: "insulation", conductivity: 0.04 },
  "wood-fibre": { label: "Wood-fibre insulation board", role: "insulation", conductivity: 0.04 },
  eps: { label: "EPS insulation", role: "insulation", conductivity: 0.035 },
  xps: { label: "XPS insulation", role: "insulation", conductivity: 0.034 },
  pir: { label: "PIR insulation board", role: "insulation", conductivity: 0.022 },
  cavity: { label: "Ventilated gap", role: "cavity", conductivity: 0 },
  render: { label: "Render", role: "cladding", conductivity: 0.8 },
  "timber-cladding": { label: "Timber cladding", role: "cladding", conductivity: 0.13 },
  "roof-covering": { label: "Roof covering", role: "cladding", conductivity: 0.2 },
  "roof-waterproofing": { label: "Roof waterproofing", role: "membrane", conductivity: 0.2 },
  gravel: { label: "Compacted stone", role: "structure", conductivity: 2.0 },
} as const satisfies Record<string, Material>;

export type MaterialId = keyof typeof MATERIALS;

export const MATERIAL_IDS = Object.keys(MATERIALS) as MaterialId[];
