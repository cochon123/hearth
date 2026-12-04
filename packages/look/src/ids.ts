import type { FinishLookId } from "./finishes";

/** How much a page is asked to draw: the lighter finish for weak machines, the full one otherwise. */
export type Quality = "smooth" | "beautiful";

/**
 * Looks that are not a person-chosen finish: the fixed materials of detailed
 * objects and the site. Every `LookId` has a recipe in `textures/recipes.ts`.
 */
export const PROP_LOOK_IDS = [
  "wall-core", // cut wall ends, reveals inside openings, wall tops: plain plaster
  "skirting", // baseboards and architraves: satin white
  "glass-window", // glazing: clear, physically transmissive
  "glass-frosted",
  "mirror",
  "ceramic-sanitary", // toilets, basins, baths: glossy white
  "chrome", // taps, handles, rails
  "bedding", // sheets, duvets, pillows (tintable)
  "plastic-white", // switches, sockets, small appliances
  "plastic-dark",
  "rubber",
  "screen", // TV, oven door: dark gloss
  "lampshade", // translucent fabric/paper; glows when lit
  "emissive-warm", // bulbs, lit diffusers
  "foliage",
  "leaf-blade",
  "timber-oak",
  "timber-walnut",
  "timber-light",
  "soil",
  "books", // spines on shelves: multicolour
  "grass",
  "gravel",
  "asphalt",
  "paving",
  "water",
  "artwork", // one shared atlas of pictures hung on the wall
] as const;

export type PropLookId = (typeof PROP_LOOK_IDS)[number];

export type LookId = FinishLookId | PropLookId;

/** A material: the look plus an optional colour. `color` omitted: the look's natural colour. */
export interface MaterialKey {
  look: LookId;
  color?: string;
}

export function materialKeyString(key: MaterialKey): string {
  return key.color ? `${key.look}|${key.color.toLowerCase()}` : key.look;
}

/** Furniture uses continuous timber grain, while room floors keep board joints. */
export function objectMaterial(key: MaterialKey): MaterialKey {
  const look = key.look === "wood-oak" ? "timber-oak" : key.look === "wood-walnut" ? "timber-walnut" : key.look === "wood-light" ? "timber-light" : key.look;
  return look === key.look ? key : { ...key, look };
}
