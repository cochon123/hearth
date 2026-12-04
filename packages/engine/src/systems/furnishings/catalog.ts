/**
 * Built-in furnishings collection. Fifty everyday pieces — the set Planner 5D,
 * Sweet Home 3D, Floorplanner, and Homestyler all lead with (sofas, beds,
 * tables, kitchen cabinets, plants, lamps).
 *
 * Meshes are original parametric geometry so we do not ship third-party models.
 * CC0 packs such as Kenney Furniture Kit and Poly Haven are legally usable, but
 * a generated language matches the house and keeps the app light.
 */
export const FURNISHING_CATEGORIES = [
  "living",
  "dining",
  "bedroom",
  "work",
  "kitchen",
  "lighting",
  "greenery",
  "outdoor",
] as const;

export type FurnishingCategory = (typeof FURNISHING_CATEGORIES)[number];

export const FURNISHING_TYPES = [
  "sofa-2",
  "sofa-3",
  "sofa-sectional",
  "armchair",
  "ottoman",
  "coffee-table",
  "side-table",
  "console-table",
  "tv-stand",
  "bookshelf",
  "fireplace",
  "rug",
  "dining-table-4",
  "dining-table-6",
  "dining-chair",
  "sideboard",
  "bar-stool",
  "bed-twin",
  "bed-queen",
  "bed-king",
  "nightstand",
  "dresser",
  "wardrobe",
  "bench-bed",
  "crib",
  "desk",
  "office-chair",
  "filing-cabinet",
  "desk-lamp",
  "bookcase-tall",
  "base-cabinet",
  "wall-cabinet",
  "tall-cabinet",
  "kitchen-island",
  "refrigerator",
  "range",
  "microwave",
  "kitchen-stool",
  "floor-lamp",
  "table-lamp",
  "floor-plant",
  "potted-plant",
  "floor-mirror",
  "coat-rack",
  "outdoor-table",
  "outdoor-chair",
  "bench",
  "planter",
  "entry-console",
  "television",
] as const;

export type FurnishingType = (typeof FURNISHING_TYPES)[number];

export const CATEGORY_LABELS: Record<FurnishingCategory, string> = {
  living: "Living",
  dining: "Dining",
  bedroom: "Bedroom",
  work: "Work",
  kitchen: "Kitchen",
  lighting: "Lamps",
  greenery: "Plants",
  outdoor: "Outdoor & entry",
};

interface FurnishingSpec {
  type: FurnishingType;
  label: string;
  category: FurnishingCategory;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  /** Typical installed unit cost, USD. */
  unitCostUsd: number;
  /** Snap the back of the piece to a nearby wall. */
  wallSnap: boolean;
  elevationMm: number;
  spec: string;
}

function item(
  type: FurnishingType,
  label: string,
  category: FurnishingCategory,
  widthMm: number,
  depthMm: number,
  heightMm: number,
  unitCostUsd: number,
  wallSnap: boolean,
): FurnishingSpec {
  const spec: FurnishingSpec = {
    type,
    label,
    category,
    widthMm,
    depthMm,
    heightMm,
    unitCostUsd,
    wallSnap,
    elevationMm: category === "kitchen" && type === "wall-cabinet" ? 1400 : type === "microwave" ? 900 : 0,
    spec: `${widthMm} × ${depthMm} × ${heightMm}`,
  };
  return spec;
}

export const FURNISHING_CATALOG: Record<FurnishingType, FurnishingSpec> = {
  "sofa-2": item("sofa-2", "Two-seat sofa", "living", 1600, 900, 850, 780, false),
  "sofa-3": item("sofa-3", "Three-seat sofa", "living", 2200, 900, 850, 980, false),
  "sofa-sectional": item("sofa-sectional", "Sectional sofa", "living", 2800, 2200, 850, 1680, false),
  armchair: item("armchair", "Armchair", "living", 850, 850, 850, 420, false),
  ottoman: item("ottoman", "Ottoman", "living", 700, 700, 420, 180, false),
  "coffee-table": item("coffee-table", "Coffee table", "living", 1200, 600, 420, 240, false),
  "side-table": item("side-table", "Side table", "living", 500, 500, 550, 120, false),
  "console-table": item("console-table", "Console table", "living", 1400, 400, 800, 260, true),
  "tv-stand": item("tv-stand", "TV stand", "living", 1800, 450, 500, 320, true),
  bookshelf: item("bookshelf", "Bookshelf", "living", 900, 350, 1800, 280, true),
  fireplace: item("fireplace", "Fireplace", "living", 1400, 500, 1200, 1400, true),
  rug: item("rug", "Rug", "living", 2000, 1400, 20, 180, false),
  "dining-table-4": item("dining-table-4", "Dining table (4)", "dining", 1400, 900, 750, 420, false),
  "dining-table-6": item("dining-table-6", "Dining table (6)", "dining", 2000, 1000, 750, 620, false),
  "dining-chair": item("dining-chair", "Dining chair", "dining", 480, 520, 900, 95, false),
  sideboard: item("sideboard", "Sideboard", "dining", 1800, 450, 850, 480, true),
  "bar-stool": item("bar-stool", "Bar stool", "dining", 400, 400, 750, 85, false),
  "bed-twin": item("bed-twin", "Twin bed", "bedroom", 1000, 2000, 900, 380, false),
  "bed-queen": item("bed-queen", "Queen bed", "bedroom", 1600, 2100, 950, 720, false),
  "bed-king": item("bed-king", "King bed", "bedroom", 2000, 2100, 950, 880, false),
  nightstand: item("nightstand", "Nightstand", "bedroom", 500, 400, 550, 140, true),
  dresser: item("dresser", "Dresser", "bedroom", 1400, 500, 900, 420, true),
  wardrobe: item("wardrobe", "Wardrobe", "bedroom", 1200, 600, 2100, 640, true),
  "bench-bed": item("bench-bed", "Bed bench", "bedroom", 1200, 400, 450, 160, false),
  crib: item("crib", "Crib", "bedroom", 1400, 750, 900, 280, false),
  desk: item("desk", "Desk", "work", 1400, 700, 750, 360, true),
  "office-chair": item("office-chair", "Office chair", "work", 650, 650, 1100, 220, false),
  "filing-cabinet": item("filing-cabinet", "Filing cabinet", "work", 500, 600, 1300, 180, true),
  "desk-lamp": item("desk-lamp", "Desk lamp", "work", 200, 200, 500, 45, false),
  "bookcase-tall": item("bookcase-tall", "Tall bookcase", "work", 800, 350, 2100, 340, true),
  "base-cabinet": item("base-cabinet", "Base cabinet", "kitchen", 800, 600, 900, 280, true),
  "wall-cabinet": item("wall-cabinet", "Wall cabinet", "kitchen", 800, 350, 700, 220, true),
  "tall-cabinet": item("tall-cabinet", "Tall cabinet", "kitchen", 600, 600, 2100, 380, true),
  "kitchen-island": item("kitchen-island", "Kitchen island", "kitchen", 1800, 900, 900, 980, false),
  refrigerator: item("refrigerator", "Refrigerator", "kitchen", 900, 700, 1800, 1200, true),
  range: item("range", "Range", "kitchen", 760, 650, 900, 860, true),
  microwave: item("microwave", "Microwave", "kitchen", 500, 400, 350, 140, true),
  "kitchen-stool": item("kitchen-stool", "Kitchen stool", "kitchen", 380, 380, 650, 75, false),
  "floor-lamp": item("floor-lamp", "Floor lamp", "lighting", 400, 400, 1600, 120, false),
  "table-lamp": item("table-lamp", "Table lamp", "lighting", 250, 250, 450, 55, false),
  "floor-plant": item("floor-plant", "Floor plant", "greenery", 500, 500, 1400, 90, false),
  "potted-plant": item("potted-plant", "Potted plant", "greenery", 350, 350, 600, 45, false),
  "floor-mirror": item("floor-mirror", "Floor mirror", "living", 800, 80, 1800, 180, true),
  "coat-rack": item("coat-rack", "Coat rack", "outdoor", 500, 500, 1800, 95, false),
  "outdoor-table": item("outdoor-table", "Outdoor table", "outdoor", 1600, 900, 750, 340, false),
  "outdoor-chair": item("outdoor-chair", "Outdoor chair", "outdoor", 600, 650, 850, 110, false),
  bench: item("bench", "Bench", "outdoor", 1600, 500, 450, 220, false),
  planter: item("planter", "Planter", "greenery", 600, 600, 500, 70, false),
  "entry-console": item("entry-console", "Entry console", "outdoor", 1100, 380, 850, 240, true),
  television: item("television", "Television", "living", 1400, 80, 850, 620, true),
};

export const WALL_SNAP_MM = 420;

export function specFor(type: FurnishingType): FurnishingSpec {
  return FURNISHING_CATALOG[type];
}

export function typesIn(category: FurnishingCategory): FurnishingType[] {
  return FURNISHING_TYPES.filter((t) => FURNISHING_CATALOG[t].category === category);
}

export const DEFAULT_FURNISHING_TYPE: FurnishingType = "sofa-3";

/** Appliances that make a kitchen: out of it, a cook walks across the house between them. */
export const KITCHEN_APPLIANCES = new Set(["refrigerator", "range"]);
/**
 * Kitchen planners keep each leg of the sink, range and fridge triangle within about 2.7 m (NKBA); this only speaks up well past that, so islands and long runs of counter pass.
 */
export const KITCHEN_LEG_MAX_MM = 4000;
