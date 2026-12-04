import type { HouseEnvelope } from "../envelope/assemblies";
import type { HouseSite } from "../site/site";
import type { DressingExclusions } from "./dressing";

/** House-level display and design settings. Geometry is always millimetres. */

export const CLIMATE_PRESETS = ["cold", "mixed", "hot-humid", "hot-dry"] as const;
export type ClimatePreset = (typeof CLIMATE_PRESETS)[number];

export const CLIMATE_LABELS: Record<ClimatePreset, string> = {
  cold: "Cold",
  mixed: "Mixed",
  "hot-humid": "Hot-humid",
  "hot-dry": "Hot-dry",
};

export const DISPLAY_UNITS = ["metric", "imperial"] as const;
export type DisplayUnits = (typeof DISPLAY_UNITS)[number];

export const DISPLAY_UNIT_LABELS: Record<DisplayUnits, string> = {
  metric: "Metric (m)",
  imperial: "Imperial (ft-in)",
};

/** Which family of building rules the design should follow. */
export const BUILDING_CODES = ["irc", "nbc", "uk", "eu", "ncc", "nzbc", "local"] as const;
export type BuildingCode = (typeof BUILDING_CODES)[number];

export const BUILDING_CODE_LABELS: Record<BuildingCode, string> = {
  irc: "United States (IRC)",
  nbc: "Canada (NBC)",
  uk: "UK Building Regulations",
  eu: "Europe (Eurocodes)",
  ncc: "Australia (NCC)",
  nzbc: "New Zealand Building Code",
  local: "Local rules",
};

/** Name the AI uses when it reasons about which rules apply. */
const BUILDING_CODE_BRIEF: Record<BuildingCode, string> = {
  irc: "US International Residential Code (IRC) plus state and local amendments",
  nbc: "National Building Code of Canada plus provincial amendments",
  uk: "UK Building Regulations and Approved Documents",
  eu: "Eurocodes plus the national building regulations of the country",
  ncc: "Australian National Construction Code (NCC)",
  nzbc: "New Zealand Building Code",
  local: "the local building regulations of the country",
};

export interface HouseLocation {
  /** ISO 3166-1 alpha-2, e.g. "US", "FR". */
  country: string;
  /** State, province, or city as the person names it. */
  region?: string;
}

/**
 * A structural engineer has checked the beams, joists and footings. Holds a
 * fingerprint of the structure they checked, so any later change to it asks
 * for the check again.
 */
export interface EngineeringCheck {
  /** `structureFingerprint` of the house when the engineer confirmed it. */
  confirmedFor?: string;
  /** ISO date the person recorded the confirmation. */
  confirmedOn?: string;
  /** Who checked it, as the person typed it. A check without a name does not count. */
  engineer?: string;
}

/**
 * The building office has approved the house. Holds a fingerprint of the
 * design it approved, so a later change to the building asks for approval
 * again, like the engineer's check.
 */
export interface LocalApproval {
  /** `approvalFingerprint` of the house when it was approved. */
  approvedFor?: string;
  /** ISO date the person recorded the approval. */
  approvedOn?: string;
  /** The permit or approval number the office gave. An approval without one does not count. */
  reference?: string;
}

export interface HouseSettings {
  entranceDressing?: DressingExclusions;
  climate?: ClimatePreset;
  currency?: string;
  units?: DisplayUnits;
  location?: HouseLocation;
  buildingCode?: BuildingCode;
  /** The lot, the ground and the services. Optional: the drawings say what is unknown. */
  site?: HouseSite;
  /** Wall, roof and floor build-ups. Missing parts are sized for the climate. */
  envelope?: HouseEnvelope;
  /**
   * Set only by the person, never by the design partner, and only through
   * `house.recordSignOff`: every other change keeps it as it was. Missing
   * means not checked.
   */
  engineering?: EngineeringCheck;
  /** Recorded the same way as `engineering`. Missing means not approved. */
  approval?: LocalApproval;
}

export const DEFAULT_HOUSE_SETTINGS: Required<Pick<HouseSettings, "climate" | "currency" | "units">> = {
  climate: "mixed",
  currency: "USD",
  units: "metric",
};

interface CountryPreset {
  code: string;
  name: string;
  currency: string;
  units: DisplayUnits;
  climate: ClimatePreset;
  buildingCode: BuildingCode;
}

/** Common countries. Climate is a broad default; regions refine it where we know them. */
export const COUNTRIES: readonly CountryPreset[] = [
  { code: "US", name: "United States", currency: "USD", units: "imperial", climate: "mixed", buildingCode: "irc" },
  { code: "CA", name: "Canada", currency: "CAD", units: "metric", climate: "cold", buildingCode: "nbc" },
  { code: "MX", name: "Mexico", currency: "MXN", units: "metric", climate: "hot-dry", buildingCode: "local" },
  { code: "GB", name: "United Kingdom", currency: "GBP", units: "metric", climate: "mixed", buildingCode: "uk" },
  { code: "IE", name: "Ireland", currency: "EUR", units: "metric", climate: "mixed", buildingCode: "eu" },
  { code: "FR", name: "France", currency: "EUR", units: "metric", climate: "mixed", buildingCode: "eu" },
  { code: "BE", name: "Belgium", currency: "EUR", units: "metric", climate: "mixed", buildingCode: "eu" },
  { code: "NL", name: "Netherlands", currency: "EUR", units: "metric", climate: "mixed", buildingCode: "eu" },
  { code: "DE", name: "Germany", currency: "EUR", units: "metric", climate: "cold", buildingCode: "eu" },
  { code: "CH", name: "Switzerland", currency: "CHF", units: "metric", climate: "cold", buildingCode: "eu" },
  { code: "AT", name: "Austria", currency: "EUR", units: "metric", climate: "cold", buildingCode: "eu" },
  { code: "ES", name: "Spain", currency: "EUR", units: "metric", climate: "hot-dry", buildingCode: "eu" },
  { code: "PT", name: "Portugal", currency: "EUR", units: "metric", climate: "mixed", buildingCode: "eu" },
  { code: "IT", name: "Italy", currency: "EUR", units: "metric", climate: "mixed", buildingCode: "eu" },
  { code: "GR", name: "Greece", currency: "EUR", units: "metric", climate: "hot-dry", buildingCode: "eu" },
  { code: "DK", name: "Denmark", currency: "DKK", units: "metric", climate: "cold", buildingCode: "eu" },
  { code: "SE", name: "Sweden", currency: "SEK", units: "metric", climate: "cold", buildingCode: "eu" },
  { code: "NO", name: "Norway", currency: "NOK", units: "metric", climate: "cold", buildingCode: "eu" },
  { code: "FI", name: "Finland", currency: "EUR", units: "metric", climate: "cold", buildingCode: "eu" },
  { code: "PL", name: "Poland", currency: "PLN", units: "metric", climate: "cold", buildingCode: "eu" },
  { code: "MA", name: "Morocco", currency: "MAD", units: "metric", climate: "hot-dry", buildingCode: "local" },
  { code: "SN", name: "Senegal", currency: "XOF", units: "metric", climate: "hot-dry", buildingCode: "local" },
  { code: "CI", name: "Côte d'Ivoire", currency: "XOF", units: "metric", climate: "hot-humid", buildingCode: "local" },
  { code: "CM", name: "Cameroon", currency: "XAF", units: "metric", climate: "hot-humid", buildingCode: "local" },
  { code: "NG", name: "Nigeria", currency: "NGN", units: "metric", climate: "hot-humid", buildingCode: "local" },
  { code: "KE", name: "Kenya", currency: "KES", units: "metric", climate: "mixed", buildingCode: "local" },
  { code: "ZA", name: "South Africa", currency: "ZAR", units: "metric", climate: "mixed", buildingCode: "local" },
  { code: "EG", name: "Egypt", currency: "EGP", units: "metric", climate: "hot-dry", buildingCode: "local" },
  { code: "AE", name: "United Arab Emirates", currency: "AED", units: "metric", climate: "hot-dry", buildingCode: "local" },
  { code: "SA", name: "Saudi Arabia", currency: "SAR", units: "metric", climate: "hot-dry", buildingCode: "local" },
  { code: "IN", name: "India", currency: "INR", units: "metric", climate: "hot-humid", buildingCode: "local" },
  { code: "CN", name: "China", currency: "CNY", units: "metric", climate: "mixed", buildingCode: "local" },
  { code: "JP", name: "Japan", currency: "JPY", units: "metric", climate: "mixed", buildingCode: "local" },
  { code: "KR", name: "South Korea", currency: "KRW", units: "metric", climate: "mixed", buildingCode: "local" },
  { code: "SG", name: "Singapore", currency: "SGD", units: "metric", climate: "hot-humid", buildingCode: "local" },
  { code: "AU", name: "Australia", currency: "AUD", units: "metric", climate: "mixed", buildingCode: "ncc" },
  { code: "NZ", name: "New Zealand", currency: "NZD", units: "metric", climate: "mixed", buildingCode: "nzbc" },
  { code: "BR", name: "Brazil", currency: "BRL", units: "metric", climate: "hot-humid", buildingCode: "local" },
  { code: "AR", name: "Argentina", currency: "ARS", units: "metric", climate: "mixed", buildingCode: "local" },
  { code: "CL", name: "Chile", currency: "CLP", units: "metric", climate: "mixed", buildingCode: "local" },
  { code: "CO", name: "Colombia", currency: "COP", units: "metric", climate: "hot-humid", buildingCode: "local" },
];

/** US states by broad climate. Enough to pick a sensible starting climate. */
export const US_STATES: ReadonlyArray<{ code: string; name: string; climate: ClimatePreset }> = [
  { code: "AL", name: "Alabama", climate: "hot-humid" },
  { code: "AK", name: "Alaska", climate: "cold" },
  { code: "AZ", name: "Arizona", climate: "hot-dry" },
  { code: "AR", name: "Arkansas", climate: "mixed" },
  { code: "CA", name: "California", climate: "hot-dry" },
  { code: "CO", name: "Colorado", climate: "cold" },
  { code: "CT", name: "Connecticut", climate: "cold" },
  { code: "DE", name: "Delaware", climate: "mixed" },
  { code: "DC", name: "District of Columbia", climate: "mixed" },
  { code: "FL", name: "Florida", climate: "hot-humid" },
  { code: "GA", name: "Georgia", climate: "hot-humid" },
  { code: "HI", name: "Hawaii", climate: "hot-humid" },
  { code: "ID", name: "Idaho", climate: "cold" },
  { code: "IL", name: "Illinois", climate: "cold" },
  { code: "IN", name: "Indiana", climate: "cold" },
  { code: "IA", name: "Iowa", climate: "cold" },
  { code: "KS", name: "Kansas", climate: "mixed" },
  { code: "KY", name: "Kentucky", climate: "mixed" },
  { code: "LA", name: "Louisiana", climate: "hot-humid" },
  { code: "ME", name: "Maine", climate: "cold" },
  { code: "MD", name: "Maryland", climate: "mixed" },
  { code: "MA", name: "Massachusetts", climate: "cold" },
  { code: "MI", name: "Michigan", climate: "cold" },
  { code: "MN", name: "Minnesota", climate: "cold" },
  { code: "MS", name: "Mississippi", climate: "hot-humid" },
  { code: "MO", name: "Missouri", climate: "mixed" },
  { code: "MT", name: "Montana", climate: "cold" },
  { code: "NE", name: "Nebraska", climate: "cold" },
  { code: "NV", name: "Nevada", climate: "hot-dry" },
  { code: "NH", name: "New Hampshire", climate: "cold" },
  { code: "NJ", name: "New Jersey", climate: "mixed" },
  { code: "NM", name: "New Mexico", climate: "hot-dry" },
  { code: "NY", name: "New York", climate: "cold" },
  { code: "NC", name: "North Carolina", climate: "mixed" },
  { code: "ND", name: "North Dakota", climate: "cold" },
  { code: "OH", name: "Ohio", climate: "cold" },
  { code: "OK", name: "Oklahoma", climate: "mixed" },
  { code: "OR", name: "Oregon", climate: "mixed" },
  { code: "PA", name: "Pennsylvania", climate: "cold" },
  { code: "RI", name: "Rhode Island", climate: "cold" },
  { code: "SC", name: "South Carolina", climate: "hot-humid" },
  { code: "SD", name: "South Dakota", climate: "cold" },
  { code: "TN", name: "Tennessee", climate: "mixed" },
  { code: "TX", name: "Texas", climate: "hot-humid" },
  { code: "UT", name: "Utah", climate: "cold" },
  { code: "VT", name: "Vermont", climate: "cold" },
  { code: "VA", name: "Virginia", climate: "mixed" },
  { code: "WA", name: "Washington", climate: "mixed" },
  { code: "WV", name: "West Virginia", climate: "mixed" },
  { code: "WI", name: "Wisconsin", climate: "cold" },
  { code: "WY", name: "Wyoming", climate: "cold" },
];

function isClimatePreset(value: unknown): value is ClimatePreset {
  return typeof value === "string" && (CLIMATE_PRESETS as readonly string[]).includes(value);
}

function isDisplayUnits(value: unknown): value is DisplayUnits {
  return value === "metric" || value === "imperial";
}

function isBuildingCode(value: unknown): value is BuildingCode {
  return typeof value === "string" && (BUILDING_CODES as readonly string[]).includes(value);
}

function countryPreset(code: string | undefined): CountryPreset | undefined {
  if (!code) return undefined;
  const upper = code.trim().toUpperCase();
  return COUNTRIES.find((c) => c.code === upper);
}

function usState(region: string | undefined) {
  const q = region?.trim().toLowerCase();
  if (!q) return undefined;
  return US_STATES.find((s) => s.code.toLowerCase() === q || s.name.toLowerCase() === q);
}

/**
 * Everything a location implies. Picking where the house stands fills in
 * climate, measurements, money, and building rules in one step.
 */
export function settingsForLocation(location: HouseLocation): HouseSettings {
  const country = countryPreset(location.country);
  const region = location.region?.trim() || undefined;
  const next: HouseSettings = {
    location: { country: location.country.trim().toUpperCase(), ...(region ? { region } : {}) },
  };
  if (!country) return next;
  next.currency = country.currency;
  next.units = country.units;
  next.buildingCode = country.buildingCode;
  next.climate = (country.code === "US" ? usState(region)?.climate : undefined) ?? country.climate;
  return next;
}

export function mergeHouseSettings(
  current: HouseSettings | undefined,
  patch: HouseSettings,
): HouseSettings {
  const next: HouseSettings = { ...current };
  if (patch.entranceDressing !== undefined) {
    if (Object.keys(patch.entranceDressing).length) next.entranceDressing = patch.entranceDressing;
    else delete next.entranceDressing;
  }
  if (patch.climate !== undefined) next.climate = patch.climate;
  if (patch.currency !== undefined) next.currency = patch.currency.trim().toUpperCase();
  if (patch.units !== undefined) next.units = patch.units;
  if (patch.location !== undefined) next.location = patch.location;
  if (patch.buildingCode !== undefined) next.buildingCode = patch.buildingCode;
  if (patch.site !== undefined) next.site = { ...current?.site, ...patch.site };
  if (patch.envelope !== undefined) next.envelope = { ...current?.envelope, ...patch.envelope };
  // The engineer's check and the approval are never part of a settings
  // patch: only `house.recordSignOff`, from the person, changes them.
  return next;
}

export function houseClimate(settings: HouseSettings | undefined): ClimatePreset {
  return isClimatePreset(settings?.climate) ? settings.climate : DEFAULT_HOUSE_SETTINGS.climate;
}

export function houseUnits(settings: HouseSettings | undefined): DisplayUnits {
  return isDisplayUnits(settings?.units) ? settings.units : DEFAULT_HOUSE_SETTINGS.units;
}

export function houseCurrency(settings: HouseSettings | undefined): string {
  const raw = settings?.currency?.trim().toUpperCase();
  return raw && /^[A-Z]{3}$/.test(raw) ? raw : DEFAULT_HOUSE_SETTINGS.currency;
}

export function houseBuildingCode(settings: HouseSettings | undefined): BuildingCode | undefined {
  if (isBuildingCode(settings?.buildingCode)) return settings.buildingCode;
  return countryPreset(settings?.location?.country)?.buildingCode;
}

/** "Lyon, France" or "Texas, United States". */
export function locationLabel(location: HouseLocation | undefined): string | undefined {
  if (!location?.country) return undefined;
  const country = countryPreset(location.country)?.name ?? location.country;
  const region = location.country.toUpperCase() === "US" ? (usState(location.region)?.name ?? location.region) : location.region;
  return region ? `${region}, ${country}` : country;
}

/** Compact facts for the design partner. Only what is actually set. */
export function houseSettingsBrief(settings: HouseSettings | undefined): Record<string, string> {
  const brief: Record<string, string> = {
    climate: houseClimate(settings),
    units: houseUnits(settings),
    currency: houseCurrency(settings),
  };
  const where = locationLabel(settings?.location);
  if (where) brief.location = where;
  const code = houseBuildingCode(settings);
  if (code) brief.buildingRules = BUILDING_CODE_BRIEF[code];
  return brief;
}
