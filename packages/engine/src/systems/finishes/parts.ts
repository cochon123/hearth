import { finishesFor, type FinishMaterialId, type FinishPlacement } from "./catalog";
import { objectFinishDefault } from "./defaults";
import { placementsFor, surfaceWord, type FinishHostKind } from "./hosts";
import type { FinishSurface } from "./types";

/**
 * What each part of a piece of furniture or a fitting can be made of.
 *
 * Body and accent are two surfaces on every object, but what they are differs
 * piece to piece: a bed's accent is its bedding, a mirror's body is its glass,
 * a kitchen cabinet's accent is its worktop. Each part named in the defaults
 * (`defaults.ts`) has a kind, and the kind says which finishes make sense on
 * it, so nobody ends up with a glass bed or an oak toilet.
 */

const WOODS = ["wood-oak", "wood-walnut", "wood-light"] as const;
const METALS = ["frame-aluminium", "metal-black", "metal-brass", "metal-steel"] as const;
const FABRICS = ["fabric-linen", "fabric-velvet", "fabric-boucle"] as const;
const STONES = ["marble", "stone-quartz", "terrazzo"] as const;

interface PartKind {
  /** The catalogue placement these finishes are drawn from. */
  placement: FinishPlacement;
  finishes: readonly FinishMaterialId[];
}

const KINDS = {
  /** Sofas, armchairs, cushions. */
  upholstery: { placement: "furniture", finishes: [...FABRICS, "leather"] },
  /** Bedding and rugs: cloth only. */
  textile: { placement: "furniture", finishes: FABRICS },
  /** Frames, legs, cabinets, shelves: what carries the piece. */
  solid: { placement: "furniture", finishes: [...WOODS, "lacquer", ...METALS] },
  /** Table and desk tops: anything solid, glass, or stone. */
  top: { placement: "furniture", finishes: [...WOODS, "lacquer", ...METALS, "glass-clear", ...STONES] },
  seat: { placement: "furniture", finishes: [...WOODS, "lacquer", ...FABRICS, "leather"] },
  surround: { placement: "furniture", finishes: [...METALS, ...STONES, ...WOODS, "lacquer"] },
  handles: { placement: "furniture", finishes: [...METALS, ...WOODS] },
  /** Taps, fittings, grilles, dials. */
  metal: { placement: "furniture", finishes: METALS },
  /** Mirrors, shower screens, a television's screen. */
  glass: { placement: "furniture", finishes: ["glass-clear"] },
  /** Toilets, basins, baths: glazed china in any colour. */
  china: { placement: "furniture", finishes: ["lacquer"] },
  basin: { placement: "countertop", finishes: ["metal-steel", "stone-quartz"] },
  /** Appliances, tanks, switch plates. */
  casing: { placement: "furniture", finishes: ["lacquer", ...METALS] },
  shade: { placement: "furniture", finishes: ["fabric-linen", "lacquer", "metal-black", "metal-brass", "glass-clear"] },
  /** Plant pots and their saucers. */
  vessel: { placement: "furniture", finishes: ["lacquer", "terrazzo", ...METALS] },
  worktop: { placement: "countertop", finishes: finishesFor("countertop") },
} as const satisfies Record<string, PartKind>;

export type PartKindId = keyof typeof KINDS;

/** Every part word the defaults use, and its kind. */
export const PART_KINDS = {
  upholstery: "upholstery",
  cushion: "upholstery",
  bedding: "textile",
  pile: "textile",
  binding: "textile",
  frame: "solid",
  legs: "solid",
  base: "solid",
  stand: "solid",
  posts: "solid",
  rails: "solid",
  cabinet: "solid",
  cabinets: "solid",
  shelves: "solid",
  mantel: "solid",
  bezel: "solid",
  top: "top",
  seat: "seat",
  surround: "surround",
  handles: "handles",
  hooks: "handles",
  handle: "metal",
  fittings: "metal",
  fitting: "metal",
  faucet: "metal",
  dial: "metal",
  grate: "metal",
  grille: "metal",
  trim: "metal",
  pipe: "metal",
  glass: "glass",
  screen: "glass",
  china: "china",
  basin: "basin",
  body: "casing",
  tank: "casing",
  canopy: "casing",
  door: "casing",
  plate: "casing",
  device: "casing",
  shade: "shade",
  pot: "vessel",
  saucer: "vessel",
  rim: "vessel",
  worktop: "worktop",
} as const satisfies Record<string, PartKindId>;

export type PartRole = keyof typeof PART_KINDS;

function partKind(objectKey: string | null | undefined, surface: FinishSurface): PartKind | null {
  if (!objectKey || (surface !== "body" && surface !== "accent")) return null;
  const role = objectFinishDefault(objectKey)?.[surface];
  return role && role in PART_KINDS ? KINDS[PART_KINDS[role as PartRole]] : null;
}

/**
 * The finishes that may go on a surface, in catalogue order. `objectKey`
 * (`objectTypeKey`) narrows furniture and fittings to what suits that part;
 * without it an object takes anything made for furniture or a worktop.
 */
export function finishesForSurface(
  kind: FinishHostKind,
  surface: FinishSurface,
  outside: boolean,
  objectKey?: string | null,
): FinishMaterialId[] {
  const part = kind === "object" ? partKind(objectKey, surface) : null;
  if (part) return [...part.finishes];
  const ids: FinishMaterialId[] = [];
  for (const placement of placementsFor(kind, surface, outside) ?? []) {
    for (const id of finishesFor(placement)) if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** The catalogue placement a surface draws from: a panel's material control names it. */
export function surfacePlacement(kind: FinishHostKind, surface: FinishSurface, outside: boolean, objectKey?: string | null): FinishPlacement | null {
  const part = kind === "object" ? partKind(objectKey, surface) : null;
  return part?.placement ?? placementsFor(kind, surface, outside)?.[0] ?? null;
}

/** "the bedding", "the worktop": the part's own name where Hearth knows it. */
export function partWord(objectKey: string | null | undefined, surface: FinishSurface): string {
  const role = objectKey && (surface === "body" || surface === "accent") ? objectFinishDefault(objectKey)?.[surface] : undefined;
  return role ? `the ${role}` : surfaceWord(surface);
}
