export const FIXTURE_TYPES = [
  "toilet",
  "lavatory",
  "kitchen-sink",
  "shower",
  "bathtub",
  "dishwasher",
  "washing-machine",
  "water-heater",
  "hose-bib",
  "utility-sink",
  "floor-drain",
  "water-service",
  "sewer-connection",
] as const;

export type FixtureType = (typeof FIXTURE_TYPES)[number];

export const RUN_TYPES = ["supply-hot", "supply-cold", "drain", "vent"] as const;

export type RunType = (typeof RUN_TYPES)[number];

export const PIPE_MATERIALS = ["PEX", "copper", "PVC", "ABS", "cast-iron"] as const;

export type PipeMaterial = (typeof PIPE_MATERIALS)[number];

/** What a water heater burns or draws on. */
export const HEATER_FUELS = ["electric", "heat-pump", "gas"] as const;
export type HeaterFuel = (typeof HEATER_FUELS)[number];

/**
 * How a gas heater gets rid of its flue gas: a sealed direct vent through the
 * wall beside it (outside air in, flue out), a fan-driven power vent run to
 * an outside wall, or an open-flue atmospheric vent rising to the roof.
 */
export const HEATER_VENTS = ["direct-vent", "power-vent", "atmospheric"] as const;
export type HeaterVent = (typeof HEATER_VENTS)[number];
