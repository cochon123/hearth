import type { RuleRecord } from "./records";
import {
  CEC_CIRCUIT_LOADING,
  CEC_CONDUCTOR_AMPACITY,
  CEC_GFCI,
  CEC_RECEPTACLE_SPACING,
  NBC_BATH_EXHAUST,
  NBC_CEILING,
  NBC_CO_ALARM,
  NBC_EGRESS_WINDOW,
  NBC_BEAM_BEARING,
  NBC_GUARDS,
  NBC_ENERGY_FENESTRATION,
  NBC_ENERGY_OPAQUE,
  NBC_NATURAL_VENTILATION,
  NBC_SMOKE_ALARM_ROOM,
  NBC_SMOKE_ALARM_STOREY,
  NBC_STAIR_HEADROOM,
  NBC_STAIR_RISE,
  NBC_STAIR_RUN,
  NBC_STAIR_WIDTH,
  NPC_BRANCH_LOAD,
  NPC_BUILDING_DRAIN,
  NPC_FIXTURE_LOADS,
  NPC_HOT_WATER_LENGTH,
  NPC_MIN_SLOPE,
  NPC_STACK_LOAD,
  NPC_STATIC_PRESSURE,
  NPC_TRAP_ARM,
} from "./records";
import type { Basis } from "./types";

/**
 * Where each requirement comes from. A basis is built from a rule record: its document, edition and clause, whether the record is
 * verified, and whose rule it is. Everything else is a `rule-of-thumb` (a plain limit with no clause) or `unknown`.
 */

export const RULE_OF_THUMB: Basis = { kind: "rule-of-thumb", source: null, jurisdiction: null };
export const UNKNOWN: Basis = { kind: "unknown", source: null, jurisdiction: null };

/** The basis of a rule record: `code` only when the record is verified. */
export function basisOf(r: RuleRecord<unknown>): Basis {
  return {
    kind: r.status === "verified" ? "code" : "unverified-code",
    source: `${r.document.name}, ${r.document.edition}, ${r.clause}`,
    jurisdiction: r.document.jurisdiction,
    record: r.id,
    standIn: (r.value as { standInLabel?: string } | null)?.standInLabel ?? null,
  };
}

export const BASIS = {
  ruleOfThumb: RULE_OF_THUMB,
  unknown: UNKNOWN,

  // ---- Alberta building code (verified) ----
  nbcCeilingHeight: basisOf(NBC_CEILING),
  nbcEgress: basisOf(NBC_EGRESS_WINDOW),
  nbcStairHeadroom: basisOf(NBC_STAIR_HEADROOM),
  nbcNaturalVentilation: basisOf(NBC_NATURAL_VENTILATION),
  nbcBathExhaust: basisOf(NBC_BATH_EXHAUST),
  nbcCoAlarm: basisOf(NBC_CO_ALARM),
  nbcSmokeAlarmRoom: basisOf(NBC_SMOKE_ALARM_ROOM),
  nbcSmokeAlarmStorey: basisOf(NBC_SMOKE_ALARM_STOREY),
  nbcStairRise: basisOf(NBC_STAIR_RISE),
  nbcStairRun: basisOf(NBC_STAIR_RUN),
  nbcStairWidth: basisOf(NBC_STAIR_WIDTH),
  nbcEnergyOpaque: basisOf(NBC_ENERGY_OPAQUE),
  nbcEnergyFenestration: basisOf(NBC_ENERGY_FENESTRATION),
  nbcGuards: basisOf(NBC_GUARDS),
  nbcBeamBearing: basisOf(NBC_BEAM_BEARING),

  // ---- National Plumbing Code, in force in Alberta (verified) ----
  npcMinSlope: basisOf(NPC_MIN_SLOPE),
  npcFixtureLoads: basisOf(NPC_FIXTURE_LOADS),
  npcBranchLoad: basisOf(NPC_BRANCH_LOAD),
  npcBuildingDrain: basisOf(NPC_BUILDING_DRAIN),
  npcStackLoad: basisOf(NPC_STACK_LOAD),
  npcTrapArm: basisOf(NPC_TRAP_ARM),
  npcHotWaterLength: basisOf(NPC_HOT_WATER_LENGTH),
  npcStaticPressure: basisOf(NPC_STATIC_PRESSURE),

  // ---- Canadian Electrical Code, in force in Alberta (not read) ----
  cecReceptacleSpacing: basisOf(CEC_RECEPTACLE_SPACING),
  cecCircuitLoading: basisOf(CEC_CIRCUIT_LOADING),
  cecConductorAmpacity: basisOf(CEC_CONDUCTOR_AMPACITY),
  cecGfci: basisOf(CEC_GFCI),
} as const satisfies Record<string, Basis>;

/** A result is provisional when it rests on anything but a verified record, or on a typed-in flag or an assumption. */
export function isProvisional(basis: Basis, trusts: readonly string[]): boolean {
  return basis.kind !== "code" || trusts.length > 0;
}

