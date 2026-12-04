import { FIXTURE_PHYSICAL_DATA } from "./fixture-physical-data";
import type { FixtureType, PipeMaterial, RunType } from "./types";
export { FIXTURE_TYPES, HEATER_FUELS, HEATER_VENTS, PIPE_MATERIALS, RUN_TYPES } from "./types";
export type { FixtureType, HeaterFuel, HeaterVent, PipeMaterial, RunType } from "./types";

export const HEATER_FUEL_LABELS: Record<import("./types").HeaterFuel, string> = {
  electric: "Electric",
  "heat-pump": "Heat pump",
  gas: "Gas",
};

/** How a gas heater vents when nothing says otherwise: sealed, through an outside wall. */
export function heaterVenting(heater: { venting?: import("./types").HeaterVent }): import("./types").HeaterVent {
  return heater.venting ?? "direct-vent";
}

export const HEATER_VENT_LABELS: Record<import("./types").HeaterVent, string> = {
  "direct-vent": "Direct vent through the wall",
  "power-vent": "Power vent to an outside wall",
  atmospheric: "Atmospheric flue to the roof",
};

/** A heat pump heater pulls its heat from the room air: it needs this much air around it. */
export const HEAT_PUMP_MIN_ROOM_M3 = 20;
/** Air a gas heater that breathes room air needs (about 50 ft³ per 1,000 Btu/h on a 40,000 Btu/h unit). */
export const GAS_ROOM_AIR_MIN_M3 = 57;
/** Longest run from a power-vent heater to its wall terminal. */
export const POWER_VENT_MAX_MM = 9000;
/** A direct-vent heater sits against the outside wall it vents through. */
export const DIRECT_VENT_MAX_MM = 1000;

export const SUPPLY_DIAMETERS_MM = [12.7, 19, 25, 32] as const;
export const DRAIN_DIAMETERS_MM = [38, 50, 75, 100] as const;

export interface FixtureSpec {
  type: FixtureType;
  label: string;
  short: string;
  /** Drainage fixture units (IPC-style). */
  dfu: number;
  /** Supply fixture units. */
  sfu: number;
  hot: boolean;
  cold: boolean;
  /** Plan width along the host wall, millimetres. */
  widthMm: number;
  /** Plan depth away from the wall (front), millimetres. */
  depthMm: number;
  /** Typical fixture height above finished floor. */
  heightMm: number;
  /** Rim / body elevation above finished floor. */
  elevationMm: number;
  hasTrap: boolean;
  /** True when the fixture may sit away from walls. */
  freeStanding: boolean;
  /**
   * Drains without a trap of its own, through an air gap into this fixture's
   * drain (a dishwasher into the kitchen sink tailpiece).
   */
  drainsInto?: FixtureType;
  /** Where the house meets the street: the water main or the public sewer. */
  utility?: "water" | "sewer";
  spec: string;
}

const FIXTURE_CATALOG: Record<FixtureType, FixtureSpec> = {
  toilet: {
    type: "toilet",
    ...FIXTURE_PHYSICAL_DATA.toilet,
    short: "WC",
    dfu: 4,
    sfu: 3,
    hot: false,
    cold: true,
    elevationMm: 0,
    hasTrap: true,
    freeStanding: false,
    spec: "4 DFU · cold · 380 × 700",
  },
  lavatory: {
    type: "lavatory",
    ...FIXTURE_PHYSICAL_DATA.lavatory,
    short: "Lav",
    dfu: 1,
    sfu: 1,
    hot: true,
    cold: true,
    elevationMm: 0,
    hasTrap: true,
    freeStanding: false,
    spec: "1 DFU · H/C · 500 × 450",
  },
  "kitchen-sink": {
    type: "kitchen-sink",
    ...FIXTURE_PHYSICAL_DATA["kitchen-sink"],
    short: "Sink",
    dfu: 2,
    sfu: 1.5,
    hot: true,
    cold: true,
    elevationMm: 0,
    hasTrap: true,
    freeStanding: false,
    spec: "2 DFU · H/C · 800 × 550",
  },
  shower: {
    type: "shower",
    ...FIXTURE_PHYSICAL_DATA.shower,
    short: "Shr",
    dfu: 2,
    sfu: 1.5,
    hot: true,
    cold: true,
    elevationMm: 0,
    hasTrap: true,
    freeStanding: false,
    spec: "2 DFU · H/C · 900 × 900",
  },
  bathtub: {
    type: "bathtub",
    ...FIXTURE_PHYSICAL_DATA.bathtub,
    short: "Tub",
    dfu: 2,
    sfu: 4,
    hot: true,
    cold: true,
    elevationMm: 0,
    hasTrap: true,
    freeStanding: false,
    spec: "2 DFU · H/C · 1700 × 760",
  },
  dishwasher: {
    type: "dishwasher",
    ...FIXTURE_PHYSICAL_DATA.dishwasher,
    short: "DW",
    dfu: 2,
    sfu: 1.5,
    hot: true,
    cold: false,
    elevationMm: 0,
    hasTrap: false,
    freeStanding: false,
    drainsInto: "kitchen-sink",
    spec: "2 DFU via sink air gap · hot · 600 × 600",
  },
  "washing-machine": {
    type: "washing-machine",
    ...FIXTURE_PHYSICAL_DATA["washing-machine"],
    short: "WM",
    dfu: 2,
    sfu: 2,
    hot: true,
    cold: true,
    elevationMm: 0,
    hasTrap: true,
    freeStanding: false,
    spec: "2 DFU standpipe · H/C · 600 × 650",
  },
  "water-heater": {
    type: "water-heater",
    ...FIXTURE_PHYSICAL_DATA["water-heater"],
    short: "WH",
    dfu: 0,
    sfu: 0,
    hot: true,
    cold: true,
    elevationMm: 0,
    hasTrap: false,
    freeStanding: true,
    spec: "Plant · H/C · Ø500",
  },
  "hose-bib": {
    type: "hose-bib",
    ...FIXTURE_PHYSICAL_DATA["hose-bib"],
    short: "HB",
    dfu: 0,
    sfu: 1,
    hot: false,
    cold: true,
    elevationMm: 400,
    hasTrap: false,
    freeStanding: false,
    spec: "1 SFU · cold · frost-free, vacuum breaker",
  },
  "utility-sink": {
    type: "utility-sink",
    ...FIXTURE_PHYSICAL_DATA["utility-sink"],
    short: "Util",
    dfu: 2,
    sfu: 1.5,
    hot: true,
    cold: true,
    elevationMm: 0,
    hasTrap: true,
    freeStanding: false,
    spec: "2 DFU · H/C · 600 × 500",
  },
  "floor-drain": {
    type: "floor-drain",
    ...FIXTURE_PHYSICAL_DATA["floor-drain"],
    short: "FD",
    dfu: 2,
    sfu: 0,
    hot: false,
    // The trap primer keeps the trap full so sewer gas cannot come up the drain.
    cold: true,
    elevationMm: 0,
    hasTrap: true,
    freeStanding: true,
    spec: "2 DFU · trap primer · Ø150",
  },
  "water-service": {
    type: "water-service",
    ...FIXTURE_PHYSICAL_DATA["water-service"],
    short: "WS",
    dfu: 0,
    sfu: 0,
    hot: false,
    cold: false,
    elevationMm: 0,
    hasTrap: false,
    freeStanding: false,
    utility: "water",
    spec: "Main shutoff · meter · on an outside wall",
  },
  "sewer-connection": {
    type: "sewer-connection",
    ...FIXTURE_PHYSICAL_DATA["sewer-connection"],
    short: "SAN",
    dfu: 0,
    sfu: 0,
    hot: false,
    cold: false,
    elevationMm: 0,
    hasTrap: false,
    freeStanding: true,
    utility: "sewer",
    spec: "Cleanout · leaves to sewer or septic",
  },
};

export const RUN_TYPE_LABELS: Record<RunType, string> = {
  "supply-hot": "Hot supply",
  "supply-cold": "Cold supply",
  drain: "Drain",
  vent: "Vent",
};

/**
 * Maximum DFU on a horizontal fixture branch by nominal diameter (IPC Table
 * 710.1(2)), and how many toilets it may carry.
 */
export const DRAIN_BRANCH_DFU_LIMIT: { diameterMm: number; maxDfu: number; maxToilets: number }[] = [
  { diameterMm: 38, maxDfu: 3, maxToilets: 0 },
  { diameterMm: 50, maxDfu: 6, maxToilets: 0 },
  { diameterMm: 75, maxDfu: 20, maxToilets: 2 },
  { diameterMm: 100, maxDfu: 160, maxToilets: Infinity },
];

/** Maximum DFU on a stack by diameter (IPC Table 710.1(1), three branch intervals or fewer). */
const STACK_DFU_LIMIT: { diameterMm: number; maxDfu: number; maxToilets: number }[] = [
  { diameterMm: 38, maxDfu: 4, maxToilets: 0 },
  { diameterMm: 50, maxDfu: 10, maxToilets: 0 },
  { diameterMm: 75, maxDfu: 48, maxToilets: 6 },
  { diameterMm: 100, maxDfu: 240, maxToilets: Infinity },
];

/** Maximum DFU on the building drain at 2% fall (IPC Table 710.1(1)). */
export const BUILDING_DRAIN_DFU_LIMIT: { diameterMm: number; maxDfu: number; maxToilets: number }[] = [
  { diameterMm: 50, maxDfu: 21, maxToilets: 0 },
  { diameterMm: 75, maxDfu: 42, maxToilets: 2 },
  { diameterMm: 100, maxDfu: 216, maxToilets: Infinity },
];

/**
 * Water supply fixture units a PEX or copper line of each size carries at
 * ordinary street pressure (40–60 psi) over a house-length run.
 */
export const SUPPLY_SFU_LIMIT: { diameterMm: number; maxSfu: number }[] = [
  { diameterMm: 12.7, maxSfu: 4 },
  { diameterMm: 19, maxSfu: 12 },
  { diameterMm: 25, maxSfu: 26 },
  { diameterMm: 32, maxSfu: 60 },
];

/**
 * Longest trap arm (trap weir to vent) by trap size, in millimetres of developed
 * length: National Plumbing Code of Canada 2020, Table 2.5.6.3. (page 2-41).
 */
const TRAP_ARM_LIMIT: { diameterMm: number; maxMm: number }[] = [
  { diameterMm: 32, maxMm: 1500 },
  { diameterMm: 38, maxMm: 1800 },
  { diameterMm: 50, maxMm: 2400 },
  { diameterMm: 75, maxMm: 3600 },
  { diameterMm: 100, maxMm: 9800 },
];

/** Hot water should reach a tap within this developed length of pipe (IPC 607.2). */
export const HOT_WATER_MAX_LENGTH_MM = 15200;

/**
 * Least fall of a drain, percent. National Plumbing Code of Canada 2020, 2.4.8.1.(1) (page 2-30): a drainage pipe of NPS 3 (75 mm) or less
 * falls at least 1 in 50, which is 2 %. A larger pipe has no least fall in that Article (a building drain takes its slope from
 * Table 2.4.10.6.-C), so 1 % stays as Hearth's own plain limit for them.
 */
export function minDrainSlopePercent(diameterMm: number): number {
  return diameterMm <= 75 ? 2 : 1;
}
export const MAX_DRAIN_SLOPE_PERCENT = 4;
export const DEFAULT_DRAIN_SLOPE_PERCENT = 2;
export const WALL_SNAP_MM = 400;
export const TOUCH_MM = 250;
/** A pipe ending this close to another pipe's centre line joins it (a wye or tee). */
export const JOIN_MM = 120;
/** A dishwasher's drain hose reaches the sink's air gap from this far. */
export const DISHWASHER_HOSE_MM = 1800;
/** Water lines run in the floor framing, just under the subfloor. */
export const SUPPLY_ELEVATION_MM = -60;
/** Drains leave the trap under the floor and fall from there. */
export const DRAIN_ELEVATION_MM = -120;
export const VENT_ELEVATION_MM = 2400;

export function specFor(type: FixtureType): FixtureSpec {
  return FIXTURE_CATALOG[type];
}

export function defaultDiameterMm(runType: RunType): number {
  if (runType === "supply-hot" || runType === "supply-cold") return 12.7;
  if (runType === "drain") return 50;
  return 50;
}

export function defaultMaterial(runType: RunType): PipeMaterial {
  if (runType === "supply-hot" || runType === "supply-cold") return "PEX";
  if (runType === "drain") return "PVC";
  if (runType === "vent") return "PVC";
  return "PVC";
}

/** Trap and fixture drain size. */
export function drainDiameterForFixture(type: FixtureType): number {
  if (type === "toilet") return 75;
  if (type === "kitchen-sink" || type === "washing-machine" || type === "floor-drain") return 50;
  return 38;
}

function sizeFrom(
  table: readonly { diameterMm: number; maxDfu: number; maxToilets: number }[],
  dfu: number,
  toilets: number,
): number {
  for (const row of table) {
    if (toilets > row.maxToilets) continue;
    if (dfu <= row.maxDfu) return row.diameterMm;
  }
  return table[table.length - 1]!.diameterMm;
}

/** Smallest horizontal branch for this load. `toilets` may be a count or a yes/no. */
export function minDiameterForDfu(dfu: number, toilets: number | boolean): number {
  return sizeFrom(DRAIN_BRANCH_DFU_LIMIT, dfu, typeof toilets === "number" ? toilets : toilets ? 1 : 0);
}

export function minStackDiameter(dfu: number, toilets: number): number {
  return sizeFrom(STACK_DFU_LIMIT, dfu, toilets);
}

export function minBuildingDrainDiameter(dfu: number, toilets: number): number {
  return sizeFrom(BUILDING_DRAIN_DFU_LIMIT, dfu, toilets);
}

export function minSupplyDiameter(sfu: number): number {
  for (const row of SUPPLY_SFU_LIMIT) if (sfu <= row.maxSfu + 1e-6) return row.diameterMm;
  return SUPPLY_SFU_LIMIT[SUPPLY_SFU_LIMIT.length - 1]!.diameterMm;
}

export function trapArmLimitMm(trapDiameterMm: number): number {
  let limit = TRAP_ARM_LIMIT[0]!.maxMm;
  for (const row of TRAP_ARM_LIMIT) if (trapDiameterMm + 0.5 >= row.diameterMm) limit = row.maxMm;
  return limit;
}

/** Installed unit costs (USD) used by the Build sheet rollup. */
const PIPE_COST_USD_PER_M: Record<PipeMaterial, Record<string, number>> = {
  PEX: { "12.7": 1.8, "19": 2.4, "25": 3.6, "32": 5.4 },
  copper: { "12.7": 8.4, "19": 14.2, "25": 22, "32": 31 },
  PVC: { "38": 3.1, "50": 4.6, "75": 8.2, "100": 12.4 },
  ABS: { "38": 3.4, "50": 5.1, "75": 9.0, "100": 13.5 },
  "cast-iron": { "75": 46, "100": 62, "50": 38 },
};

export const FIXTURE_COST_USD: Record<FixtureType, number> = {
  toilet: 280,
  lavatory: 180,
  "kitchen-sink": 220,
  shower: 450,
  bathtub: 520,
  dishwasher: 40,
  "washing-machine": 35,
  "water-heater": 980,
  "hose-bib": 28,
  "utility-sink": 160,
  "floor-drain": 45,
  "water-service": 420,
  "sewer-connection": 180,
};

export const FITTING_COST_USD = { elbow: 4.2, tee: 6.8 } as const;
export const STACK_COST_USD = 85;

export function pipeUnitCostUsd(material: PipeMaterial, diameterMm: number): number {
  const key = String(diameterMm);
  const table = PIPE_COST_USD_PER_M[material];
  if (table[key] != null) return table[key]!;
  const entries = Object.entries(table).map(([d, c]) => [Number(d), c] as const);
  entries.sort((a, b) => a[0] - b[0]);
  return entries[entries.length - 1]?.[1] ?? 8;
}
