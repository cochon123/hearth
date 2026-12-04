import { FINISH_LOOKS, finishLook, isFinishLookId } from "../finishes";
import type { LookId, PropLookId } from "../ids";
import type { SurfaceKind, SurfaceSpec } from "./generators/surfaces";

interface RecipeOptions {
  kind: SurfaceKind;
  roughness: number;
  reliefM: number;
  span?: readonly [number, number];
  alt?: string;
  metalness?: number;
  spread?: number;
  grout?: number;
}

const definitions: Record<LookId, RecipeOptions> = {
  "paint-matte": { kind: "paint", roughness: .9, reliefM: .00015 },
  "paint-eggshell": { kind: "paint", roughness: .55, reliefM: .0001 },
  "paint-satin": { kind: "paint", roughness: .35, reliefM: .00008 },
  "paint-exterior": { kind: "plaster", roughness: .87, reliefM: .0005 },
  "plaster-lime": { kind: "plaster", roughness: .88, reliefM: .0012, spread: .045 },
  microcement: { kind: "microcement", roughness: .5, reliefM: .0008, spread: .07 },
  "wallpaper-linen": { kind: "weave", roughness: .94, reliefM: .0005, span: [.1024, .1024], spread: .08 },
  "wood-panel-oak": { kind: "slats", roughness: .58, reliefM: .008, alt: "#d2ae7c", grout: .004 },
  "tile-ceramic": { kind: "tiles", roughness: .22, reliefM: .003, grout: .0015, spread: .025 },
  "tile-subway": { kind: "tiles", roughness: .19, reliefM: .004, grout: .0012, spread: .025 },
  "tile-zellige": { kind: "zellige", roughness: .19, reliefM: .005, grout: .0014, spread: .3 },
  "tile-porcelain-large": { kind: "tiles", roughness: .42, reliefM: .002, grout: .0015, spread: .035 },
  "tile-terracotta": { kind: "tiles", roughness: .9, reliefM: .005, alt: "#d48b64", grout: .003 },
  "tile-hex-mosaic": { kind: "hex", roughness: .35, reliefM: .002, grout: .0009 },
  terrazzo: { kind: "terrazzo", roughness: .32, reliefM: .0001, span: [.6, .6], spread: .04 },
  marble: { kind: "marble", roughness: .2, reliefM: .0002, alt: "#81848a" },
  "stone-slate": { kind: "slate", roughness: .88, reliefM: .0025, alt: "#656e74" },
  "stone-quartz": { kind: "quartz", roughness: .23, reliefM: .0001, spread: .04 },
  "wood-oak": { kind: "planks", roughness: .5, reliefM: .0016, alt: "#ddba88", grout: .0012 },
  "wood-walnut": { kind: "planks", roughness: .45, reliefM: .0014, alt: "#9b7551", grout: .0012 },
  "wood-light": { kind: "planks", roughness: .55, reliefM: .0015, alt: "#eee0be", grout: .0012 },
  "wood-herringbone": { kind: "herringbone", roughness: .5, reliefM: .0015, alt: "#d6b384", grout: .001 },
  "vinyl-plank": { kind: "vinyl", roughness: .64, reliefM: .0007, alt: "#c4a57d", grout: .0006 },
  linoleum: { kind: "microcement", roughness: .64, reliefM: .0002, spread: .08 },
  carpet: { kind: "carpet", roughness: 1, reliefM: .002, span: [.18, .18], spread: .12 },
  "concrete-polished": { kind: "concrete-soft", roughness: .32, reliefM: .0002, alt: "#c1bdb5" },
  "concrete-raw": { kind: "concrete-raw", roughness: .9, reliefM: .006, alt: "#bbb5ab" },
  "render-smooth": { kind: "plaster", roughness: .94, reliefM: .0008 },
  "brick-red": { kind: "brick", roughness: .96, reliefM: .008, alt: "#c77850", grout: .004 },
  "brick-buff": { kind: "brick", roughness: .95, reliefM: .008, alt: "#dfc7a0", grout: .004 },
  "brick-painted": { kind: "brick", roughness: .88, reliefM: .007, grout: .004, spread: .035 },
  "stone-cladding": { kind: "ashlar", roughness: .96, reliefM: .014, alt: "#c4b6a0", grout: .004 },
  "timber-horizontal": { kind: "lap", roughness: .7, reliefM: .012, spread: .07 },
  "timber-vertical": { kind: "batten", roughness: .75, reliefM: .025, spread: .065 },
  "timber-charred": { kind: "charred", roughness: .94, reliefM: .006, alt: "#47413a", grout: .002 },
  "fibre-cement": { kind: "panels", roughness: .78, reliefM: .005, grout: .003 },
  "metal-seam-wall": { kind: "seam", roughness: .4, reliefM: .027, metalness: 1 },
  "roof-clay-tile": { kind: "roof-clay", roughness: .9, reliefM: .04, alt: "#c07a53" },
  "roof-slate": { kind: "roof-slate", roughness: .87, reliefM: .006, alt: "#626e77" },
  "roof-shingle": { kind: "shingles", roughness: 1, reliefM: .004, spread: .15 },
  "roof-standing-seam": { kind: "seam", roughness: .42, reliefM: .027, metalness: 1 },
  "roof-green": { kind: "sedum", roughness: 1, reliefM: .012, span: [.6, .6] },
  "roof-gravel": { kind: "gravel", roughness: .93, reliefM: .009, span: [.5, .5], alt: "#d3c9b6" },
  "frame-aluminium": { kind: "flat", roughness: .42, reliefM: .00003, metalness: 1 },
  "frame-upvc": { kind: "flat", roughness: .32, reliefM: .00003 },
  "metal-black": { kind: "brushed", roughness: .45, reliefM: .00005, metalness: 1 },
  "metal-brass": { kind: "brushed", roughness: .33, reliefM: .00004, metalness: 1, alt: "#cfb578" },
  "metal-steel": { kind: "brushed", roughness: .26, reliefM: .00003, metalness: 1, alt: "#dde0e2" },
  "glass-clear": { kind: "flat", roughness: .02, reliefM: 0 },
  lacquer: { kind: "flat", roughness: .22, reliefM: .00002 },
  "fabric-linen": { kind: "weave", roughness: .97, reliefM: .0005, span: [.1024, .1024], spread: .12 },
  "fabric-velvet": { kind: "velvet", roughness: .98, reliefM: .0002, span: [.16, .16], spread: .1 },
  "fabric-boucle": { kind: "boucle", roughness: 1, reliefM: .0015, span: [.18, .18], spread: .15 },
  leather: { kind: "leather", roughness: .6, reliefM: .0003, span: [.15, .15], spread: .12 },
  "wall-core": { kind: "plaster", roughness: .92, reliefM: .0003 },
  skirting: { kind: "paint", roughness: .4, reliefM: .00005 },
  "glass-window": { kind: "flat", roughness: .02, reliefM: 0 },
  "glass-frosted": { kind: "flat", roughness: .4, reliefM: .00002 },
  mirror: { kind: "flat", roughness: .02, reliefM: 0, metalness: 1 },
  "ceramic-sanitary": { kind: "flat", roughness: .1, reliefM: 0 },
  chrome: { kind: "flat", roughness: .12, reliefM: 0, metalness: 1 },
  bedding: { kind: "weave", roughness: .97, reliefM: .00025, span: [.1024, .1024], spread: .04 },
  "plastic-white": { kind: "flat", roughness: .32, reliefM: .00002 },
  "plastic-dark": { kind: "flat", roughness: .48, reliefM: .00002 },
  rubber: { kind: "flat", roughness: 1, reliefM: .00008 },
  screen: { kind: "flat", roughness: .08, reliefM: 0 },
  lampshade: { kind: "weave", roughness: .95, reliefM: .0003, span: [.1024, .1024], spread: .05 },
  "emissive-warm": { kind: "flat", roughness: .25, reliefM: 0 },
  "leaf-blade": { kind: "flat", roughness: .48, reliefM: .00004, span: [.2, .3], spread: .05 },
  "timber-oak": { kind: "grain", roughness: .42, reliefM: .00025, span: [.45, 1.8], alt: "#ddba88" },
  "timber-walnut": { kind: "grain", roughness: .38, reliefM: .0002, span: [.45, 1.8], alt: "#9b7551" },
  "timber-light": { kind: "grain", roughness: .48, reliefM: .00025, span: [.45, 1.8], alt: "#eee0be" },
  foliage: { kind: "foliage", roughness: .83, reliefM: .002, span: [.3, .3], alt: "#65804a" },
  soil: { kind: "soil", roughness: 1, reliefM: .006, span: [.4, .4], alt: "#6b5237" },
  books: { kind: "books", roughness: .75, reliefM: .002, span: [.4, .3] },
  grass: { kind: "grass", roughness: 1, reliefM: .006, span: [2, 2], alt: "#929755" },
  gravel: { kind: "gravel", roughness: .94, reliefM: .009, span: [.5, .5], alt: "#c4bbab" },
  asphalt: { kind: "asphalt", roughness: .97, reliefM: .001, span: [1, 1], alt: "#282929" },
  paving: { kind: "paving", roughness: .87, reliefM: .004, span: [2.4, 2.4], grout: .004, alt: "#bbb3a4" },
  water: { kind: "water", roughness: .08, reliefM: .003, span: [2, 2] },
  // Stand-in only. The walkthrough replaces this with the painting atlas.
  artwork: { kind: "flat", roughness: .85, reliefM: 0, span: [1, 1] },
};

const props: Record<PropLookId, { label: string; color: string; tintable?: boolean }> = {
  "wall-core": { label: "Plaster", color: "#eae5dc" },
  skirting: { label: "Satin trim", color: "#f3f1ed", tintable: true },
  "glass-window": { label: "Window glass", color: "#ffffff" },
  "glass-frosted": { label: "Frosted glass", color: "#f3f6f5" },
  mirror: { label: "Mirror", color: "#ffffff" },
  "ceramic-sanitary": { label: "White ceramic", color: "#faf9f6" },
  chrome: { label: "Chrome", color: "#e3e6e8" },
  bedding: { label: "Cotton bedding", color: "#efede6", tintable: true },
  "plastic-white": { label: "White plastic", color: "#f1f0eb" },
  "plastic-dark": { label: "Dark plastic", color: "#282a2c" },
  rubber: { label: "Rubber", color: "#232423" },
  screen: { label: "Dark glass", color: "#14191e" },
  lampshade: { label: "Lampshade", color: "#f6e7ca", tintable: true },
  "emissive-warm": { label: "Warm light", color: "#fff0d5" },
  "leaf-blade": { label: "Leaf", color: "#4b753d", tintable: true },
  "timber-oak": { label: "Oak timber", color: FINISH_LOOKS["wood-oak"].defaultColor },
  "timber-walnut": { label: "Walnut timber", color: FINISH_LOOKS["wood-walnut"].defaultColor },
  "timber-light": { label: "Light timber", color: FINISH_LOOKS["wood-light"].defaultColor },
  foliage: { label: "Leaves", color: "#3c6333" },
  soil: { label: "Soil", color: "#403023" },
  books: { label: "Books", color: "#a97e63" },
  grass: { label: "Grass", color: "#4e7038" },
  gravel: { label: "Gravel", color: "#96918a" },
  asphalt: { label: "Asphalt", color: "#515354" },
  paving: { label: "Paving slabs", color: "#a39e94" },
  water: { label: "Water", color: "#1e3a40" },
  artwork: { label: "Picture", color: "#ffffff" },
};

/** Natural colour is also the starting swatch before maps are uploaded. */
export function naturalColor(look: LookId): string {
  return isFinishLookId(look) ? FINISH_LOOKS[look].defaultColor : props[look].color;
}

export function rgbOf(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255];
}

/** Metadata lets pickers explain scale without loading any textures. */
export function lookInfo(look: LookId): { label: string; tintable: boolean; tileSizeM: number } {
  const row = isFinishLookId(look) ? FINISH_LOOKS[look] : props[look];
  const dimensions = isFinishLookId(look) ? finishLook(look).moduleMm : undefined;
  return { label: row.label, tintable: row.tintable ?? false, tileSizeM: dimensions ? dimensions.w / 1000 : definitions[look].span?.[0] ?? 1 };
}

export interface TextureRecipe {
  spec: SurfaceSpec;
  spanX: number;
  spanY: number;
  reliefM: number;
  metalness: number;
}

/** Module dimensions determine the repeat, so metre UVs preserve real scale. */
export function textureRecipe(look: LookId): TextureRecipe {
  const def = definitions[look];
  const dimensions = isFinishLookId(look) ? finishLook(look).moduleMm : undefined;
  const cellW = dimensions ? dimensions.w / 1000 : look === "paving" ? .6 : 1;
  const cellH = dimensions ? dimensions.h / 1000 : look === "paving" ? .6 : 1;
  let spanX = def.span?.[0] ?? (dimensions ? cellW * 4 : 1);
  let spanY = def.span?.[1] ?? (dimensions ? cellH * 2 : 1);
  if (["tiles", "zellige", "brick", "ashlar", "paving"].includes(def.kind)) spanY = cellH * 4;
  if (def.kind === "herringbone") { spanX = cellW * 20 * Math.SQRT2; spanY = spanX; }
  if (def.kind === "hex") { spanX = cellW * 4; spanY = 1.5 * cellW / Math.sqrt(3) * 8; }
  if (def.kind === "roof-clay") spanY = cellH * .62 * 4;
  if (def.kind === "roof-slate") spanY = cellH * .45 * 4;
  if (def.kind === "shingles") spanY = cellH * .42 * 4;
  return {
    spec: { kind: def.kind, tintable: lookInfo(look).tintable, rgb: rgbOf(naturalColor(look)), alt: rgbOf(def.alt ?? naturalColor(look)), spread: def.spread ?? .025, roughness: def.roughness, roughVar: def.roughness <= .12 ? 0 : .035, cellW: def.kind === "hex" ? cellW / Math.sqrt(3) : cellW, cellH, grout: def.grout ?? .001, pieceJitter: .8 },
    spanX, spanY, reliefM: def.reliefM, metalness: def.metalness ?? 0,
  };
}
