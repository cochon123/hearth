import { FURNISHING_TYPES, type FurnishingType } from "./catalog";
import type { LookId as FinishMaterialId } from "../ids";

/**
 * What Hearth picks when nobody has chosen a finish, and which part of a
 * piece is its body (the dominant visible material) versus its accent
 * (legs, handles, frame, or worktop).
 *
 * Body is the part you see first. Accent is the smaller part: legs under a
 * sofa, handles on a cabinet, the quartz on a kitchen worktop.
 */

const LINEN = "#ddd4c6";
const WHITE_LACQUER = "#f6f4ef";

export interface ObjectFinish {
  /** Person-facing name of the dominant part. */
  body: string;
  /** Person-facing name of the smaller part. */
  accent: string;
  bodyMaterialId: FinishMaterialId;
  accentMaterialId: FinishMaterialId;
  bodyColor?: string;
  accentColor?: string;
}

function intent(
  body: string,
  accent: string,
  bodyMaterialId: FinishMaterialId,
  accentMaterialId: FinishMaterialId,
  bodyColor?: string,
  accentColor?: string,
): ObjectFinish {
  return {
    body,
    accent,
    bodyMaterialId,
    accentMaterialId,
    ...(bodyColor ? { bodyColor } : {}),
    ...(accentColor ? { accentColor } : {}),
  };
}

const SOFA = intent("upholstery", "legs", "fabric-linen", "wood-oak", LINEN);
const ARMCHAIR = intent("upholstery", "legs", "fabric-boucle", "wood-oak");
const TABLE_OAK = intent("top", "legs", "wood-oak", "wood-oak");
const TABLE_OAK_BLACK = intent("top", "legs", "wood-oak", "metal-black");
const CABINET_OAK_BRASS = intent("cabinet", "handles", "wood-oak", "metal-brass");
const BED = intent("frame", "bedding", "wood-oak", "fabric-linen");
const LAMP = intent("base", "shade", "metal-brass", "fabric-linen");
const KITCHEN_BOX = intent("cabinets", "worktop", "lacquer", "stone-quartz", WHITE_LACQUER);
const KITCHEN_WALL = intent("cabinets", "handles", "lacquer", "metal-brass", WHITE_LACQUER);
const APPLIANCE = intent("body", "handles", "metal-steel", "metal-black");
const POT = intent("pot", "saucer", "lacquer", "lacquer", "#c4b5a0");
const FURNISHING_INTENTS: Record<FurnishingType, ObjectFinish> = {
  "sofa-2": SOFA,
  "sofa-3": SOFA,
  "sofa-sectional": SOFA,
  armchair: ARMCHAIR,
  ottoman: SOFA,
  "coffee-table": TABLE_OAK_BLACK,
  "side-table": TABLE_OAK_BLACK,
  "console-table": intent("top", "legs", "wood-oak", "metal-brass"),
  "tv-stand": intent("cabinet", "legs", "wood-walnut", "metal-black"),
  bookshelf: intent("shelves", "frame", "wood-oak", "wood-oak"),
  fireplace: intent("surround", "mantel", "metal-black", "wood-oak"),
  rug: intent("pile", "binding", "fabric-linen", "fabric-linen", LINEN),
  "dining-table-4": TABLE_OAK,
  "dining-table-6": TABLE_OAK,
  "dining-chair": intent("frame", "seat", "wood-oak", "fabric-linen"),
  sideboard: intent("cabinet", "handles", "wood-walnut", "metal-brass"),
  "bar-stool": intent("seat", "legs", "wood-oak", "metal-black"),
  "bed-twin": BED,
  "bed-queen": BED,
  "bed-king": BED,
  nightstand: CABINET_OAK_BRASS,
  dresser: CABINET_OAK_BRASS,
  wardrobe: intent("cabinet", "handles", "wood-oak", "metal-black"),
  "bench-bed": intent("upholstery", "legs", "fabric-linen", "wood-oak", LINEN),
  crib: intent("frame", "rails", "wood-light", "wood-light"),
  desk: intent("top", "legs", "wood-oak", "metal-black"),
  "office-chair": intent("upholstery", "base", "fabric-linen", "metal-black", LINEN),
  "filing-cabinet": intent("cabinet", "handles", "lacquer", "metal-black", WHITE_LACQUER),
  "desk-lamp": LAMP,
  "bookcase-tall": intent("shelves", "frame", "wood-oak", "wood-oak"),
  "base-cabinet": KITCHEN_BOX,
  "wall-cabinet": KITCHEN_WALL,
  "tall-cabinet": KITCHEN_WALL,
  "kitchen-island": KITCHEN_BOX,
  refrigerator: APPLIANCE,
  range: APPLIANCE,
  microwave: APPLIANCE,
  "kitchen-stool": intent("seat", "legs", "wood-oak", "metal-black"),
  "floor-lamp": intent("stand", "shade", "metal-brass", "fabric-linen"),
  "table-lamp": LAMP,
  "floor-plant": POT,
  "potted-plant": POT,
  "floor-mirror": intent("glass", "frame", "glass-clear", "wood-oak"),
  "coat-rack": intent("posts", "hooks", "wood-oak", "metal-black"),
  "outdoor-table": TABLE_OAK_BLACK,
  "outdoor-chair": intent("frame", "cushion", "wood-oak", "fabric-linen"),
  bench: intent("seat", "legs", "wood-oak", "wood-oak"),
  planter: intent("pot", "rim", "lacquer", "lacquer", "#8d9286"),
  "entry-console": intent("top", "handles", "wood-oak", "metal-brass"),
  television: intent("bezel", "screen", "metal-black", "glass-clear"),
};

function isFurnishingType(value: string): value is FurnishingType {
  return (FURNISHING_TYPES as readonly string[]).includes(value);
}

/** Which part of a furnishing is the body, and which is the accent. */
export function furnishingFinishRoles(objectType: string): { body: string; accent: string } {
  if (!isFurnishingType(objectType)) return { body: "the main finish", accent: "the trim" };
  const row = FURNISHING_INTENTS[objectType];
  return { body: row.body, accent: row.accent };
}

export function furnishingIntent(objectType: string): ObjectFinish | null {
  if (!isFurnishingType(objectType)) return null;
  return FURNISHING_INTENTS[objectType];
}
