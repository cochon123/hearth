import { furnishingIntent } from "./defaults";
import type { FurnishingType } from "./catalog";
import type { ExploreMaterialKey } from "./contracts";

/**
 * Per-type fallbacks used when nobody has chosen a finish.
 * `body` is the main surface (upholstery, door fronts, frame).
 * `accent` is the secondary one (legs, handles, worktop, bedding).
 * A chosen finish replaces every part of that role; a default may still
 * differ part to part (a quartz worktop and black handles are both accent
 * until someone picks one accent).
 */
export const LOOK = {
  linen: { look: "fabric-linen" },
  velvet: { look: "fabric-velvet" },
  boucle: { look: "fabric-boucle" },
  leather: { look: "leather" },
  oak: { look: "wood-oak" },
  walnut: { look: "wood-walnut" },
  light: { look: "wood-light" },
  lacquer: { look: "lacquer" },
  black: { look: "metal-black" },
  brass: { look: "metal-brass" },
  steel: { look: "metal-steel" },
  quartz: { look: "stone-quartz" },
  marble: { look: "marble" },
  stone: { look: "stone-cladding" },
  brick: { look: "brick-red" },
  carpet: { look: "carpet" },
  bedding: { look: "bedding" },
  ceramic: { look: "ceramic-sanitary" },
  chrome: { look: "chrome" },
  glass: { look: "glass-window" },
  frosted: { look: "glass-frosted" },
  mirror: { look: "mirror" },
  white: { look: "plastic-white" },
  dark: { look: "plastic-dark" },
  rubber: { look: "rubber" },
  screen: { look: "screen" },
  shade: { look: "lampshade" },
  glow: { look: "emissive-warm" },
  leaf: { look: "foliage" },
  soil: { look: "soil" },
  books: { look: "books" },
  water: { look: "water" },
} as const satisfies Record<string, ExploreMaterialKey>;

/** Use the shared finish defaults so pickers and visible parts agree. */
export function furnishingRoleFallbacks(type: FurnishingType): { body: ExploreMaterialKey; accent: ExploreMaterialKey } {
  const row = furnishingIntent(type)!;
  return {
    body: { look: row.bodyMaterialId, color: row.bodyColor },
    accent: { look: row.accentMaterialId, color: row.accentColor },
  };
}
