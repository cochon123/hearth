import type {
  HvacDuctMaterial,
  HvacDuctShape,
  HvacDuctType,
  HvacEquipmentType,
  HvacRegisterType,
} from "./elements";

export const HVAC_ACCENT = "#6ec9b8";
export const HVAC_ACCENT_SOFT = "rgba(110, 201, 184, 0.22)";
export const HVAC_SUPPLY = "#5eb8c8";
export const HVAC_RETURN = "#7aa090";
export const HVAC_SELECT = "#c8f4ea";

export const WATTS_PER_CFM = 6.5;
export const WATTS_PER_TON = 3517;
export const OVERSIZE_CAP = 1.15;
export const OVERSIZE_WARN = 1.25;
export const CFM_PER_REGISTER = 150;
export const MASTER_SUITE_M2 = 20;
export const THERMOSTAT_HEIGHT_MM = 1500;
export const LONG_RUN_MM = 25000;
export const FLEX_BRANCH_LIMIT_MM = 7500;
export const THERMOSTAT_SUPPLY_CLEAR_MM = 1000;
export const REGISTER_CFM_RATIO_INFO = 0.8;

export const ROUND_DUCT_TABLE: { cfm: number; diameterMm: number }[] = [
  { cfm: 60, diameterMm: 100 },
  { cfm: 100, diameterMm: 125 },
  { cfm: 160, diameterMm: 150 },
  { cfm: 240, diameterMm: 175 },
  { cfm: 350, diameterMm: 200 },
  { cfm: 600, diameterMm: 250 },
  { cfm: 900, diameterMm: 300 },
  { cfm: 1300, diameterMm: 350 },
  { cfm: 1900, diameterMm: 400 },
];

export const EQUIPMENT_LABELS: Record<HvacEquipmentType, string> = {
  "air-handler": "Air handler",
  furnace: "Furnace",
  "heat-pump-outdoor": "Heat pump (outdoor)",
  "mini-split-indoor": "Mini-split head",
  "mini-split-outdoor": "Mini-split outdoor",
  erv: "ERV",
  "exhaust-fan": "Exhaust fan",
  "range-hood": "Range hood",
};

export const EQUIPMENT_ABBR: Record<HvacEquipmentType, string> = {
  "air-handler": "AH",
  furnace: "FURN",
  "heat-pump-outdoor": "HP",
  "mini-split-indoor": "MS-I",
  "mini-split-outdoor": "MS-O",
  erv: "ERV",
  "exhaust-fan": "EF",
  "range-hood": "HOOD",
};

export const REGISTER_LABELS: Record<HvacRegisterType, string> = {
  "supply-floor": "Supply floor",
  "supply-ceiling": "Supply ceiling",
  "supply-wall": "Supply wall",
  "return-wall": "Return wall",
  "return-ceiling": "Return ceiling",
};

export const DUCT_TYPE_LABELS: Record<HvacDuctType, string> = {
  "supply-trunk": "Supply trunk",
  "supply-branch": "Supply branch",
  return: "Return",
};

export const DUCT_MATERIAL_LABELS: Record<HvacDuctMaterial, string> = {
  "sheet-metal": "Sheet metal",
  flex: "Flex",
  "duct-board": "Duct board",
};

const EQUIPMENT_FOOTPRINT_MM: Record<HvacEquipmentType, [number, number]> = {
  "air-handler": [800, 600],
  furnace: [700, 600],
  "heat-pump-outdoor": [900, 400],
  "mini-split-indoor": [900, 220],
  "mini-split-outdoor": [800, 350],
  erv: [700, 500],
  "exhaust-fan": [280, 280],
  "range-hood": [700, 350],
};

export function equipmentFootprintMm(type: string | undefined): [number, number] {
  if (type && type in EQUIPMENT_FOOTPRINT_MM) {
    return EQUIPMENT_FOOTPRINT_MM[type as HvacEquipmentType];
  }
  return [800, 600];
}

export const DEFAULT_REGISTER_SIZE: Record<HvacRegisterType, [number, number]> = {
  "supply-floor": [300, 100],
  "supply-ceiling": [400, 200],
  "supply-wall": [300, 150],
  "return-wall": [500, 250],
  "return-ceiling": [500, 300],
};

/** Fallback when a register has no usable sizeMm. */
export function registerSizeMm(register: {
  registerType?: HvacRegisterType;
  sizeMm?: unknown;
}): [number, number] {
  const pair = register.sizeMm;
  if (
    Array.isArray(pair) &&
    typeof pair[0] === "number" &&
    pair[0] > 0 &&
    typeof pair[1] === "number" &&
    pair[1] > 0
  ) {
    return [pair[0], pair[1]];
  }
  return (
    (register.registerType ? DEFAULT_REGISTER_SIZE[register.registerType] : undefined) ??
    DEFAULT_REGISTER_SIZE["supply-floor"]
  );
}

export function defaultEquipmentCapacity(type: HvacEquipmentType): {
  capacityKw?: number;
  cfm?: number;
} {
  switch (type) {
    case "air-handler":
      return { capacityKw: 10.5, cfm: 1600 };
    case "furnace":
      return { capacityKw: 18, cfm: 1400 };
    case "heat-pump-outdoor":
      return { capacityKw: 10.5 };
    case "mini-split-indoor":
      return { capacityKw: 3.5, cfm: 350 };
    case "mini-split-outdoor":
      return { capacityKw: 5.3 };
    case "erv":
      return { cfm: 150 };
    case "exhaust-fan":
      return { cfm: 80 };
    case "range-hood":
      return { cfm: 250 };
    default:
      return { capacityKw: 10.5 };
  }
}

export function defaultEquipmentElevationMm(
  type: HvacEquipmentType,
  ceilingMm: number,
): number {
  switch (type) {
    case "air-handler":
    case "furnace":
      return 0;
    case "heat-pump-outdoor":
      return 150;
    case "mini-split-indoor":
      return Math.max(1800, ceilingMm - 500);
    case "mini-split-outdoor":
      return 300;
    case "erv":
      return Math.max(0, ceilingMm - 400);
    case "exhaust-fan":
      // The housing sits up in the joist bay, flush with the ceiling, never into the floor above.
      return Math.max(0, ceilingMm - 190);
    case "range-hood":
      return 1600;
    default:
      return 0;
  }
}

export function defaultRegisterElevationMm(
  type: HvacRegisterType,
  ceilingMm: number,
): number {
  if (type === "supply-floor") return 0;
  if (type.endsWith("ceiling")) return Math.max(0, ceilingMm - 40);
  return 200;
}

export function registerSizeForCfm(
  type: HvacRegisterType,
  cfm: number,
): [number, number] {
  const base = DEFAULT_REGISTER_SIZE[type];
  if (cfm <= 80) return base;
  if (cfm <= 150) return [Math.max(base[0], 300), base[1]];
  if (cfm <= 250) return [Math.max(base[0], 350), Math.max(base[1], 150)];
  return [Math.max(base[0], 400), Math.max(base[1], 200)];
}

/** USD unit costs used in quantity labels. */
export const UNIT_COST_USD = {
  ductM: {
    "sheet-metal": 48,
    flex: 18,
    "duct-board": 32,
  } satisfies Record<HvacDuctMaterial, number>,
  register: 42,
  thermostat: 180,
  fitting: 15,
  equipment: {
    "air-handler": 2800,
    furnace: 2200,
    "heat-pump-outdoor": 3500,
    "mini-split-indoor": 900,
    "mini-split-outdoor": 1800,
    erv: 1400,
    "exhaust-fan": 120,
    "range-hood": 350,
  } satisfies Record<HvacEquipmentType, number>,
};

export const WALL_HOSTED_EQUIPMENT: ReadonlySet<HvacEquipmentType> = new Set([
  "mini-split-indoor",
  "exhaust-fan",
  "range-hood",
]);

export const DUCT_SHAPE_LABELS: Record<HvacDuctShape, string> = {
  round: "Round",
  rectangular: "Rectangular",
};
