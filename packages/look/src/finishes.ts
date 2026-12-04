/**
 * What each finish a person can choose looks like: its name, its natural colour,
 * whether the colour can be chosen freely, and the size of one tile, plank or
 * panel as laid, which fixes the repeat of its picture. The model stores only the
 * ids; how an id looks lives here, with the readers. The old engine's catalogue
 * holds the same numbers for its own uses, and a test in the app keeps the two
 * from drifting.
 */
export interface FinishLook {
  label: string;
  defaultColor: string;
  tintable: boolean;
  moduleMm?: { w: number; h: number };
}

export const FINISH_LOOKS = {
  "paint-matte": { label: "Matte paint", defaultColor: "#f1eee8", tintable: true },
  "paint-eggshell": { label: "Eggshell paint", defaultColor: "#efebe4", tintable: true },
  "paint-satin": { label: "Satin bathroom paint", defaultColor: "#f3f1ec", tintable: true },
  "paint-exterior": { label: "Exterior masonry paint", defaultColor: "#ece6da", tintable: true },
  "plaster-lime": { label: "Lime plaster", defaultColor: "#e9e2d6", tintable: true },
  "microcement": { label: "Microcement", defaultColor: "#bdb7ae", tintable: true },
  "wallpaper-linen": { label: "Linen wallcovering", defaultColor: "#ddd5c7", tintable: true },
  "wood-panel-oak": { label: "Oak slat panelling", defaultColor: "#b48a5a", tintable: false, moduleMm: { w: 45, h: 2400 } },
  "tile-ceramic": { label: "Square ceramic tile", defaultColor: "#f4f2ee", tintable: true, moduleMm: { w: 200, h: 200 } },
  "tile-subway": { label: "Subway tile", defaultColor: "#f6f5f1", tintable: true, moduleMm: { w: 300, h: 75 } },
  "tile-zellige": { label: "Glazed zellige tile", defaultColor: "#5f8f8a", tintable: true, moduleMm: { w: 100, h: 100 } },
  "tile-porcelain-large": { label: "Large porcelain tile", defaultColor: "#cfcac2", tintable: true, moduleMm: { w: 600, h: 600 } },
  "tile-terracotta": { label: "Terracotta tile", defaultColor: "#b5653f", tintable: false, moduleMm: { w: 300, h: 300 } },
  "tile-hex-mosaic": { label: "Hexagon mosaic", defaultColor: "#ecebe7", tintable: true, moduleMm: { w: 50, h: 50 } },
  "terrazzo": { label: "Terrazzo", defaultColor: "#e3ddd3", tintable: true, moduleMm: { w: 600, h: 600 } },
  "marble": { label: "White marble", defaultColor: "#eeebe6", tintable: false, moduleMm: { w: 600, h: 1200 } },
  "stone-slate": { label: "Slate", defaultColor: "#4a4f55", tintable: false, moduleMm: { w: 400, h: 400 } },
  "stone-quartz": { label: "Quartz worktop", defaultColor: "#f0eee9", tintable: true },
  "wood-oak": { label: "Oak planks", defaultColor: "#b98d5f", tintable: false, moduleMm: { w: 190, h: 1900 } },
  "wood-walnut": { label: "Walnut planks", defaultColor: "#6b4a33", tintable: false, moduleMm: { w: 190, h: 1900 } },
  "wood-light": { label: "Pale ash planks", defaultColor: "#d9c3a0", tintable: false, moduleMm: { w: 160, h: 1800 } },
  "wood-herringbone": { label: "Oak herringbone", defaultColor: "#b2865a", tintable: false, moduleMm: { w: 90, h: 450 } },
  "vinyl-plank": { label: "Waterproof vinyl plank", defaultColor: "#a98763", tintable: false, moduleMm: { w: 180, h: 1220 } },
  "linoleum": { label: "Linoleum", defaultColor: "#c9b99a", tintable: true },
  "carpet": { label: "Wool carpet", defaultColor: "#bdb4a6", tintable: true },
  "concrete-polished": { label: "Polished concrete", defaultColor: "#a7a39d", tintable: false },
  "concrete-raw": { label: "Fair-faced concrete", defaultColor: "#9e9a93", tintable: false, moduleMm: { w: 2400, h: 1200 } },
  "render-smooth": { label: "Smooth render", defaultColor: "#ebe5da", tintable: true },
  "brick-red": { label: "Red brick", defaultColor: "#9c4a35", tintable: false, moduleMm: { w: 215, h: 65 } },
  "brick-buff": { label: "Buff brick", defaultColor: "#c9ac80", tintable: false, moduleMm: { w: 215, h: 65 } },
  "brick-painted": { label: "Painted brick", defaultColor: "#f2f0eb", tintable: true, moduleMm: { w: 215, h: 65 } },
  "stone-cladding": { label: "Natural stone", defaultColor: "#a49a8b", tintable: false, moduleMm: { w: 400, h: 200 } },
  "timber-horizontal": { label: "Horizontal timber boards", defaultColor: "#a77b52", tintable: true, moduleMm: { w: 3600, h: 145 } },
  "timber-vertical": { label: "Board and batten", defaultColor: "#8d6a49", tintable: true, moduleMm: { w: 170, h: 3600 } },
  "timber-charred": { label: "Charred timber", defaultColor: "#232120", tintable: false, moduleMm: { w: 150, h: 3600 } },
  "fibre-cement": { label: "Fibre-cement panels", defaultColor: "#8f9396", tintable: true, moduleMm: { w: 1200, h: 2400 } },
  "metal-seam-wall": { label: "Standing-seam metal wall", defaultColor: "#3d4246", tintable: true, moduleMm: { w: 500, h: 3600 } },
  "roof-clay-tile": { label: "Clay roof tiles", defaultColor: "#a4543a", tintable: false, moduleMm: { w: 265, h: 420 } },
  "roof-slate": { label: "Slate roof", defaultColor: "#3f454c", tintable: false, moduleMm: { w: 300, h: 500 } },
  "roof-shingle": { label: "Asphalt shingles", defaultColor: "#4b4a48", tintable: true, moduleMm: { w: 1000, h: 335 } },
  "roof-standing-seam": { label: "Standing-seam metal roof", defaultColor: "#40464b", tintable: true, moduleMm: { w: 500, h: 6000 } },
  "roof-green": { label: "Green sedum roof", defaultColor: "#6d7f45", tintable: false },
  "roof-gravel": { label: "Gravel-ballasted flat roof", defaultColor: "#a29d94", tintable: false },
  "frame-aluminium": { label: "Powder-coated aluminium", defaultColor: "#2f3133", tintable: true },
  "frame-upvc": { label: "White uPVC", defaultColor: "#f4f4f2", tintable: false },
  "metal-black": { label: "Black steel", defaultColor: "#1f1f1f", tintable: false },
  "metal-brass": { label: "Brushed brass", defaultColor: "#b8954f", tintable: false },
  "metal-steel": { label: "Stainless steel", defaultColor: "#b9bcbf", tintable: false },
  "glass-clear": { label: "Clear glass", defaultColor: "#dfe9ea", tintable: false },
  "lacquer": { label: "Lacquer", defaultColor: "#e8e4dc", tintable: true },
  "fabric-linen": { label: "Linen", defaultColor: "#cfc6b6", tintable: true },
  "fabric-velvet": { label: "Velvet", defaultColor: "#4c5d4a", tintable: true },
  "fabric-boucle": { label: "Bouclé", defaultColor: "#ece6da", tintable: true },
  "leather": { label: "Leather", defaultColor: "#7a4a2c", tintable: true },
} as const satisfies Record<string, FinishLook>;

export type FinishLookId = keyof typeof FINISH_LOOKS;

export const FINISH_LOOK_IDS = Object.keys(FINISH_LOOKS) as FinishLookId[];

export function isFinishLookId(value: unknown): value is FinishLookId {
  return typeof value === "string" && value in FINISH_LOOKS;
}

/** One finish's look, with its optional parts typed (the table above is literal). */
export function finishLook(id: FinishLookId): FinishLook {
  return FINISH_LOOKS[id];
}
