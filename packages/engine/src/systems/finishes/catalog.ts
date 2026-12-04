/**
 * What a surface is finished in: paint, tile, planks, cladding, roofing.
 *
 * Pure data, React-free. The explore view turns each id into a textured
 * material; validation and quantities read the flags and module sizes.
 * Colours are `#rrggbb`. Ids are stable — houses store them.
 */

/** Where a finish can go. Validation uses this to refuse a carpet roof. */
export type FinishPlacement =
  | "interior-wall"
  | "exterior-wall"
  | "floor"
  | "ceiling"
  | "roof"
  | "frame"
  | "leaf"
  | "furniture"
  | "countertop";

export type FinishFamily =
  | "paint"
  | "plaster"
  | "wallcovering"
  | "tile"
  | "stone"
  | "wood"
  | "resilient"
  | "textile"
  | "concrete"
  | "masonry"
  | "cladding"
  | "roofing"
  | "metal"
  | "glass"
  | "upholstery";

export interface FinishMaterial {
  id: string;
  /** Person-facing name. */
  label: string;
  family: FinishFamily;
  placements: readonly FinishPlacement[];
  /** Natural colour; also the starting colour when tintable. */
  defaultColor: string;
  /** The colour can be chosen freely (paint, glaze, powder coat, fabric). */
  tintable: boolean;
  /** Fine in wet zones: shower walls, wet-room floors, splashbacks. */
  waterResistant: boolean;
  /** Floors: safe underfoot when wet. */
  slipResistant?: boolean;
  /** Fine on the outside of the house. */
  exteriorGrade: boolean;
  /** Tile, plank, board or panel size in mm (width × height as laid). */
  moduleMm?: { w: number; h: number };
  /** Rough installed cost per m², USD. Feeds the build sheet. */
  costPerM2Usd: number;
}

function finish(m: FinishMaterial): FinishMaterial {
  return m;
}

export const FINISH_MATERIALS = {
  // Paints and plasters
  "paint-matte": finish({ id: "paint-matte", label: "Matte paint", family: "paint", placements: ["interior-wall", "ceiling"], defaultColor: "#f1eee8", tintable: true, waterResistant: false, exteriorGrade: false, costPerM2Usd: 14 }),
  "paint-eggshell": finish({ id: "paint-eggshell", label: "Eggshell paint", family: "paint", placements: ["interior-wall", "ceiling", "frame", "leaf"], defaultColor: "#efebe4", tintable: true, waterResistant: false, exteriorGrade: false, costPerM2Usd: 16 }),
  "paint-satin": finish({ id: "paint-satin", label: "Satin bathroom paint", family: "paint", placements: ["interior-wall", "ceiling", "frame", "leaf"], defaultColor: "#f3f1ec", tintable: true, waterResistant: false, exteriorGrade: false, costPerM2Usd: 18 }),
  "paint-exterior": finish({ id: "paint-exterior", label: "Exterior masonry paint", family: "paint", placements: ["exterior-wall", "frame", "leaf"], defaultColor: "#ece6da", tintable: true, waterResistant: true, exteriorGrade: true, costPerM2Usd: 20 }),
  "plaster-lime": finish({ id: "plaster-lime", label: "Lime plaster", family: "plaster", placements: ["interior-wall", "ceiling"], defaultColor: "#e9e2d6", tintable: true, waterResistant: false, exteriorGrade: false, costPerM2Usd: 45 }),
  microcement: finish({ id: "microcement", label: "Microcement", family: "concrete", placements: ["interior-wall", "floor", "countertop"], defaultColor: "#bdb7ae", tintable: true, waterResistant: true, slipResistant: false, exteriorGrade: false, costPerM2Usd: 110 }),
  "wallpaper-linen": finish({ id: "wallpaper-linen", label: "Linen wallcovering", family: "wallcovering", placements: ["interior-wall"], defaultColor: "#ddd5c7", tintable: true, waterResistant: false, exteriorGrade: false, costPerM2Usd: 38 }),
  "wood-panel-oak": finish({ id: "wood-panel-oak", label: "Oak slat panelling", family: "wood", placements: ["interior-wall", "ceiling"], defaultColor: "#b48a5a", tintable: false, waterResistant: false, exteriorGrade: false, moduleMm: { w: 45, h: 2400 }, costPerM2Usd: 160 }),

  // Tile and stone
  "tile-ceramic": finish({ id: "tile-ceramic", label: "Square ceramic tile", family: "tile", placements: ["interior-wall", "floor", "countertop"], defaultColor: "#f4f2ee", tintable: true, waterResistant: true, slipResistant: false, exteriorGrade: false, moduleMm: { w: 200, h: 200 }, costPerM2Usd: 70 }),
  "tile-subway": finish({ id: "tile-subway", label: "Subway tile", family: "tile", placements: ["interior-wall"], defaultColor: "#f6f5f1", tintable: true, waterResistant: true, exteriorGrade: false, moduleMm: { w: 300, h: 75 }, costPerM2Usd: 85 }),
  "tile-zellige": finish({ id: "tile-zellige", label: "Glazed zellige tile", family: "tile", placements: ["interior-wall"], defaultColor: "#5f8f8a", tintable: true, waterResistant: true, exteriorGrade: false, moduleMm: { w: 100, h: 100 }, costPerM2Usd: 180 }),
  "tile-porcelain-large": finish({ id: "tile-porcelain-large", label: "Large porcelain tile", family: "tile", placements: ["interior-wall", "floor", "exterior-wall"], defaultColor: "#cfcac2", tintable: true, waterResistant: true, slipResistant: true, exteriorGrade: true, moduleMm: { w: 600, h: 600 }, costPerM2Usd: 95 }),
  "tile-terracotta": finish({ id: "tile-terracotta", label: "Terracotta tile", family: "tile", placements: ["floor"], defaultColor: "#b5653f", tintable: false, waterResistant: true, slipResistant: true, exteriorGrade: true, moduleMm: { w: 300, h: 300 }, costPerM2Usd: 90 }),
  "tile-hex-mosaic": finish({ id: "tile-hex-mosaic", label: "Hexagon mosaic", family: "tile", placements: ["floor", "interior-wall"], defaultColor: "#ecebe7", tintable: true, waterResistant: true, slipResistant: true, exteriorGrade: false, moduleMm: { w: 50, h: 50 }, costPerM2Usd: 120 }),
  terrazzo: finish({ id: "terrazzo", label: "Terrazzo", family: "stone", placements: ["floor", "countertop", "furniture"], defaultColor: "#e3ddd3", tintable: true, waterResistant: true, slipResistant: false, exteriorGrade: false, moduleMm: { w: 600, h: 600 }, costPerM2Usd: 170 }),
  marble: finish({ id: "marble", label: "White marble", family: "stone", placements: ["floor", "interior-wall", "countertop", "furniture"], defaultColor: "#eeebe6", tintable: false, waterResistant: true, slipResistant: false, exteriorGrade: false, moduleMm: { w: 600, h: 1200 }, costPerM2Usd: 260 }),
  "stone-slate": finish({ id: "stone-slate", label: "Slate", family: "stone", placements: ["floor", "exterior-wall", "roof"], defaultColor: "#4a4f55", tintable: false, waterResistant: true, slipResistant: true, exteriorGrade: true, moduleMm: { w: 400, h: 400 }, costPerM2Usd: 140 }),
  "stone-quartz": finish({ id: "stone-quartz", label: "Quartz worktop", family: "stone", placements: ["countertop", "furniture"], defaultColor: "#f0eee9", tintable: true, waterResistant: true, exteriorGrade: false, costPerM2Usd: 420 }),

  // Wood and resilient floors
  "wood-oak": finish({ id: "wood-oak", label: "Oak planks", family: "wood", placements: ["floor", "furniture", "frame", "leaf", "countertop"], defaultColor: "#b98d5f", tintable: false, waterResistant: false, slipResistant: false, exteriorGrade: false, moduleMm: { w: 190, h: 1900 }, costPerM2Usd: 110 }),
  "wood-walnut": finish({ id: "wood-walnut", label: "Walnut planks", family: "wood", placements: ["floor", "furniture", "frame", "leaf"], defaultColor: "#6b4a33", tintable: false, waterResistant: false, slipResistant: false, exteriorGrade: false, moduleMm: { w: 190, h: 1900 }, costPerM2Usd: 160 }),
  "wood-light": finish({ id: "wood-light", label: "Pale ash planks", family: "wood", placements: ["floor", "furniture", "leaf"], defaultColor: "#d9c3a0", tintable: false, waterResistant: false, slipResistant: false, exteriorGrade: false, moduleMm: { w: 160, h: 1800 }, costPerM2Usd: 95 }),
  "wood-herringbone": finish({ id: "wood-herringbone", label: "Oak herringbone", family: "wood", placements: ["floor"], defaultColor: "#b2865a", tintable: false, waterResistant: false, slipResistant: false, exteriorGrade: false, moduleMm: { w: 90, h: 450 }, costPerM2Usd: 150 }),
  "vinyl-plank": finish({ id: "vinyl-plank", label: "Waterproof vinyl plank", family: "resilient", placements: ["floor"], defaultColor: "#a98763", tintable: false, waterResistant: true, slipResistant: true, exteriorGrade: false, moduleMm: { w: 180, h: 1220 }, costPerM2Usd: 55 }),
  linoleum: finish({ id: "linoleum", label: "Linoleum", family: "resilient", placements: ["floor"], defaultColor: "#c9b99a", tintable: true, waterResistant: true, slipResistant: true, exteriorGrade: false, costPerM2Usd: 50 }),
  carpet: finish({ id: "carpet", label: "Wool carpet", family: "textile", placements: ["floor"], defaultColor: "#bdb4a6", tintable: true, waterResistant: false, slipResistant: true, exteriorGrade: false, costPerM2Usd: 60 }),
  "concrete-polished": finish({ id: "concrete-polished", label: "Polished concrete", family: "concrete", placements: ["floor", "countertop"], defaultColor: "#a7a39d", tintable: false, waterResistant: true, slipResistant: false, exteriorGrade: true, costPerM2Usd: 80 }),
  "concrete-raw": finish({ id: "concrete-raw", label: "Fair-faced concrete", family: "concrete", placements: ["interior-wall", "exterior-wall", "ceiling"], defaultColor: "#9e9a93", tintable: false, waterResistant: true, exteriorGrade: true, moduleMm: { w: 2400, h: 1200 }, costPerM2Usd: 120 }),

  // Masonry and cladding
  "render-smooth": finish({ id: "render-smooth", label: "Smooth render", family: "plaster", placements: ["exterior-wall"], defaultColor: "#ebe5da", tintable: true, waterResistant: true, exteriorGrade: true, costPerM2Usd: 55 }),
  "brick-red": finish({ id: "brick-red", label: "Red brick", family: "masonry", placements: ["exterior-wall", "interior-wall", "floor"], defaultColor: "#9c4a35", tintable: false, waterResistant: true, slipResistant: true, exteriorGrade: true, moduleMm: { w: 215, h: 65 }, costPerM2Usd: 130 }),
  "brick-buff": finish({ id: "brick-buff", label: "Buff brick", family: "masonry", placements: ["exterior-wall", "interior-wall"], defaultColor: "#c9ac80", tintable: false, waterResistant: true, exteriorGrade: true, moduleMm: { w: 215, h: 65 }, costPerM2Usd: 130 }),
  "brick-painted": finish({ id: "brick-painted", label: "Painted brick", family: "masonry", placements: ["exterior-wall", "interior-wall"], defaultColor: "#f2f0eb", tintable: true, waterResistant: true, exteriorGrade: true, moduleMm: { w: 215, h: 65 }, costPerM2Usd: 140 }),
  "stone-cladding": finish({ id: "stone-cladding", label: "Natural stone", family: "masonry", placements: ["exterior-wall", "interior-wall"], defaultColor: "#a49a8b", tintable: false, waterResistant: true, exteriorGrade: true, moduleMm: { w: 400, h: 200 }, costPerM2Usd: 210 }),
  "timber-horizontal": finish({ id: "timber-horizontal", label: "Horizontal timber boards", family: "cladding", placements: ["exterior-wall", "interior-wall", "ceiling"], defaultColor: "#a77b52", tintable: true, waterResistant: true, exteriorGrade: true, moduleMm: { w: 3600, h: 145 }, costPerM2Usd: 95 }),
  "timber-vertical": finish({ id: "timber-vertical", label: "Board and batten", family: "cladding", placements: ["exterior-wall", "interior-wall"], defaultColor: "#8d6a49", tintable: true, waterResistant: true, exteriorGrade: true, moduleMm: { w: 170, h: 3600 }, costPerM2Usd: 105 }),
  "timber-charred": finish({ id: "timber-charred", label: "Charred timber", family: "cladding", placements: ["exterior-wall"], defaultColor: "#232120", tintable: false, waterResistant: true, exteriorGrade: true, moduleMm: { w: 150, h: 3600 }, costPerM2Usd: 150 }),
  "fibre-cement": finish({ id: "fibre-cement", label: "Fibre-cement panels", family: "cladding", placements: ["exterior-wall"], defaultColor: "#8f9396", tintable: true, waterResistant: true, exteriorGrade: true, moduleMm: { w: 1200, h: 2400 }, costPerM2Usd: 90 }),
  "metal-seam-wall": finish({ id: "metal-seam-wall", label: "Standing-seam metal wall", family: "metal", placements: ["exterior-wall"], defaultColor: "#3d4246", tintable: true, waterResistant: true, exteriorGrade: true, moduleMm: { w: 500, h: 3600 }, costPerM2Usd: 140 }),

  // Roofing
  "roof-clay-tile": finish({ id: "roof-clay-tile", label: "Clay roof tiles", family: "roofing", placements: ["roof"], defaultColor: "#a4543a", tintable: false, waterResistant: true, exteriorGrade: true, moduleMm: { w: 265, h: 420 }, costPerM2Usd: 95 }),
  "roof-slate": finish({ id: "roof-slate", label: "Slate roof", family: "roofing", placements: ["roof"], defaultColor: "#3f454c", tintable: false, waterResistant: true, exteriorGrade: true, moduleMm: { w: 300, h: 500 }, costPerM2Usd: 150 }),
  "roof-shingle": finish({ id: "roof-shingle", label: "Asphalt shingles", family: "roofing", placements: ["roof"], defaultColor: "#4b4a48", tintable: true, waterResistant: true, exteriorGrade: true, moduleMm: { w: 1000, h: 335 }, costPerM2Usd: 45 }),
  "roof-standing-seam": finish({ id: "roof-standing-seam", label: "Standing-seam metal roof", family: "roofing", placements: ["roof"], defaultColor: "#40464b", tintable: true, waterResistant: true, exteriorGrade: true, moduleMm: { w: 500, h: 6000 }, costPerM2Usd: 120 }),
  "roof-green": finish({ id: "roof-green", label: "Green sedum roof", family: "roofing", placements: ["roof"], defaultColor: "#6d7f45", tintable: false, waterResistant: true, exteriorGrade: true, costPerM2Usd: 160 }),
  "roof-gravel": finish({ id: "roof-gravel", label: "Gravel-ballasted flat roof", family: "roofing", placements: ["roof"], defaultColor: "#a29d94", tintable: false, waterResistant: true, exteriorGrade: true, costPerM2Usd: 70 }),

  // Frames, leaves and metals
  "frame-aluminium": finish({ id: "frame-aluminium", label: "Powder-coated aluminium", family: "metal", placements: ["frame", "leaf", "furniture"], defaultColor: "#2f3133", tintable: true, waterResistant: true, exteriorGrade: true, costPerM2Usd: 0 }),
  "frame-upvc": finish({ id: "frame-upvc", label: "White uPVC", family: "metal", placements: ["frame"], defaultColor: "#f4f4f2", tintable: false, waterResistant: true, exteriorGrade: true, costPerM2Usd: 0 }),
  "metal-black": finish({ id: "metal-black", label: "Black steel", family: "metal", placements: ["frame", "furniture"], defaultColor: "#1f1f1f", tintable: false, waterResistant: true, exteriorGrade: true, costPerM2Usd: 0 }),
  "metal-brass": finish({ id: "metal-brass", label: "Brushed brass", family: "metal", placements: ["furniture", "frame"], defaultColor: "#b8954f", tintable: false, waterResistant: true, exteriorGrade: false, costPerM2Usd: 0 }),
  "metal-steel": finish({ id: "metal-steel", label: "Stainless steel", family: "metal", placements: ["furniture", "countertop"], defaultColor: "#b9bcbf", tintable: false, waterResistant: true, exteriorGrade: true, costPerM2Usd: 380 }),
  "glass-clear": finish({ id: "glass-clear", label: "Clear glass", family: "glass", placements: ["leaf", "furniture"], defaultColor: "#dfe9ea", tintable: false, waterResistant: true, exteriorGrade: true, costPerM2Usd: 0 }),
  lacquer: finish({ id: "lacquer", label: "Lacquer", family: "paint", placements: ["furniture", "leaf"], defaultColor: "#e8e4dc", tintable: true, waterResistant: true, exteriorGrade: false, costPerM2Usd: 0 }),

  // Upholstery
  "fabric-linen": finish({ id: "fabric-linen", label: "Linen", family: "upholstery", placements: ["furniture"], defaultColor: "#cfc6b6", tintable: true, waterResistant: false, exteriorGrade: false, costPerM2Usd: 0 }),
  "fabric-velvet": finish({ id: "fabric-velvet", label: "Velvet", family: "upholstery", placements: ["furniture"], defaultColor: "#4c5d4a", tintable: true, waterResistant: false, exteriorGrade: false, costPerM2Usd: 0 }),
  "fabric-boucle": finish({ id: "fabric-boucle", label: "Bouclé", family: "upholstery", placements: ["furniture"], defaultColor: "#ece6da", tintable: true, waterResistant: false, exteriorGrade: false, costPerM2Usd: 0 }),
  leather: finish({ id: "leather", label: "Leather", family: "upholstery", placements: ["furniture"], defaultColor: "#7a4a2c", tintable: true, waterResistant: false, exteriorGrade: false, costPerM2Usd: 0 }),
} as const satisfies Record<string, FinishMaterial>;

export type FinishMaterialId = keyof typeof FINISH_MATERIALS;

export const FINISH_MATERIAL_IDS = Object.keys(FINISH_MATERIALS) as FinishMaterialId[];

export function isFinishMaterialId(value: unknown): value is FinishMaterialId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(FINISH_MATERIALS, value);
}

export function finishMaterial(id: FinishMaterialId): FinishMaterial {
  return FINISH_MATERIALS[id];
}

/** Ids that may go on a placement, in catalogue order. */
export function finishesFor(placement: FinishPlacement): FinishMaterialId[] {
  return FINISH_MATERIAL_IDS.filter((id) =>
    (FINISH_MATERIALS[id].placements as readonly FinishPlacement[]).includes(placement),
  );
}
