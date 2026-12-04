import type { RoomType } from "@/core/model/defaults";
import { FURNISHING_TYPES, type FurnishingType } from "@/systems/furnishings/catalog";
import type { FinishMaterialId } from "./catalog";
import type { PartRole } from "./parts";

/**
 * What Hearth picks when nobody has chosen a finish, and which part of a
 * piece is its body (the dominant visible material) versus its accent
 * (legs, handles, frame, or worktop).
 *
 * Body is the part you see first. Accent is the smaller part: legs under a
 * sofa, handles on a cabinet, the quartz on a kitchen worktop.
 */

export const WET_WALL_BAND_MM = 1200;
export const SHOWER_WALL_BAND_MM = 2100;
export const SHOWER_FACE_REACH_MM = 1200;
export const SHOWER_PROTECT_MM = 1800;
export const BACKSPLASH_FROM_MM = 900;
export const BACKSPLASH_TO_MM = 1500;
export const BACKSPLASH_REACH_MM = 900;
/** Bright white used on ceilings, wet or dry. */
export const CEILING_WHITE = "#f6f5f2";
const LINEN = "#ddd4c6";
const WHITE_LACQUER = "#f6f4ef";

const WET_ROOMS = new Set<RoomType>(["bathroom", "powder", "laundry"]);

export function isWetRoom(roomType: RoomType): boolean {
  return WET_ROOMS.has(roomType);
}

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
  body: PartRole,
  accent: PartRole,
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
const WHITE_CHINA = intent("china", "fittings", "lacquer", "metal-brass", "#f7f6f3");
const PLATE = intent("plate", "device", "lacquer", "metal-black", "#f4f4f2");
const LIGHT = intent("shade", "fitting", "lacquer", "metal-brass", "#f7f6f2");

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

const FIXTURES: Record<string, ObjectFinish> = {
  toilet: WHITE_CHINA,
  lavatory: WHITE_CHINA,
  bathtub: WHITE_CHINA,
  "kitchen-sink": intent("basin", "faucet", "metal-steel", "metal-brass"),
  "utility-sink": intent("basin", "faucet", "metal-steel", "metal-brass"),
  shower: intent("glass", "frame", "glass-clear", "frame-aluminium"),
  dishwasher: APPLIANCE,
  "washing-machine": intent("cabinet", "door", "lacquer", "metal-black", WHITE_LACQUER),
  "water-heater": intent("tank", "fittings", "lacquer", "metal-black", "#e8e4dc"),
  "hose-bib": intent("body", "handle", "metal-brass", "metal-brass"),
  "floor-drain": intent("grate", "rim", "metal-steel", "metal-steel"),
  "water-service": intent("body", "fittings", "metal-brass", "metal-black"),
  "sewer-connection": intent("pipe", "fittings", "metal-steel", "metal-black"),
};

const ELECTRICAL_LIGHTS = new Set([
  "ceiling-light",
  "recessed-light",
  "pendant",
  "wall-sconce",
  "exterior-light",
  "fan",
]);

const HVAC_EQUIPMENT: Record<string, ObjectFinish> = {
  "range-hood": intent("canopy", "trim", "metal-steel", "metal-black"),
};

/**
 * Default body/accent for a furnishing, fixture, or device.
 * `objectKey` is `kind:type` from `objectTypeKey`, or a bare furnishing type.
 */
export function objectFinishDefault(objectKey: string): ObjectFinish | null {
  const split = objectKey.indexOf(":");
  const kind = split === -1 ? "furnishings.object" : objectKey.slice(0, split);
  const type = split === -1 ? objectKey : objectKey.slice(split + 1);
  if (kind === "furnishings.object") return furnishingIntent(type);
  if (kind === "plumbing.fixture") return FIXTURES[type] ?? WHITE_CHINA;
  if (kind === "electrical.device") return ELECTRICAL_LIGHTS.has(type) ? LIGHT : PLATE;
  if (kind === "hvac.equipment") {
    return HVAC_EQUIPMENT[type] ?? intent("cabinet", "grille", "lacquer", "metal-black", "#e4e2dc");
  }
  if (kind === "hvac.register") return intent("grille", "frame", "metal-steel", "metal-steel");
  if (kind === "hvac.thermostat") return intent("plate", "dial", "lacquer", "metal-black", "#f4f4f2");
  return null;
}

const OAK_FLOORS = new Set<RoomType>([
  "bedroom",
  "living",
  "dining",
  "study",
  "office",
  "hall",
  "stair",
  "closet",
]);

/** Floor Hearth lays when the room has no chosen floor. */
export function defaultFloorMaterial(roomType: RoomType): FinishMaterialId {
  if (isWetRoom(roomType) || roomType === "kitchen" || roomType === "lobby") return "tile-porcelain-large";
  if (roomType === "garage") return "concrete-polished";
  if (OAK_FLOORS.has(roomType)) return "wood-oak";
  // Pantry and lift take a hard floor; anything unnamed stays oak.
  if (roomType === "pantry" || roomType === "elevator") return "tile-porcelain-large";
  return "wood-oak";
}
