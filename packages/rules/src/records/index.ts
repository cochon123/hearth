import { provideRuleClauses } from "@hearth/words/ledger";
import { CEC_CIRCUIT_LOADING, CEC_CONDUCTOR_AMPACITY, CEC_GFCI, CEC_RECEPTACLE_SPACING } from "./cec";
import { CEC_C22_1_24, NBC_AE_2023, NPC_2020 } from "./documents";
import { NBC_CLIMATE_PLACES } from "./climate-places";
import { NBC_BATH_EXHAUST, NBC_BEAM_BEARING, NBC_CEILING, NBC_CO_ALARM, NBC_EGRESS_WINDOW, NBC_GUARDS, NBC_NATURAL_VENTILATION, NBC_STAIR_HEADROOM, NBC_STAIR_WIDTH, NBC_ENERGY_FENESTRATION, NBC_ENERGY_OPAQUE, NBC_SMOKE_ALARM_ROOM, NBC_SMOKE_ALARM_STOREY, NBC_STAIR_RISE, NBC_STAIR_RUN } from "./nbc";
import { NPC_BRANCH_LOAD, NPC_BUILDING_DRAIN, NPC_FIXTURE_LOADS, NPC_HOT_WATER_LENGTH, NPC_MIN_SLOPE, NPC_STACK_LOAD, NPC_STATIC_PRESSURE, NPC_TRAP_ARM } from "./npc";
import type { RuleDocument, RuleRecord } from "./types";

export * from "./types";
export * from "./documents";
export * from "./nbc";
export * from "./climate-places";
export * from "./npc";
export * from "./cec";

export const DOCUMENTS: readonly RuleDocument[] = [NBC_AE_2023, NPC_2020, CEC_C22_1_24];

/** Every rule record the ledger can rest an obligation on. */
export const RECORDS: readonly RuleRecord<unknown>[] = [
  NBC_CEILING,
  NBC_SMOKE_ALARM_ROOM,
  NBC_SMOKE_ALARM_STOREY,
  NBC_STAIR_RISE,
  NBC_STAIR_RUN,
  NBC_ENERGY_OPAQUE,
  NBC_ENERGY_FENESTRATION,
  NBC_CLIMATE_PLACES,
  NBC_EGRESS_WINDOW,
  NBC_STAIR_HEADROOM,
  NBC_STAIR_WIDTH,
  NBC_NATURAL_VENTILATION,
  NBC_BATH_EXHAUST,
  NBC_CO_ALARM,
  NBC_GUARDS,
  NBC_BEAM_BEARING,
  NPC_MIN_SLOPE,
  NPC_FIXTURE_LOADS,
  NPC_BRANCH_LOAD,
  NPC_BUILDING_DRAIN,
  NPC_STACK_LOAD,
  NPC_TRAP_ARM,
  NPC_HOT_WATER_LENGTH,
  NPC_STATIC_PRESSURE,
  CEC_RECEPTACLE_SPACING,
  CEC_CIRCUIT_LOADING,
  CEC_CONDUCTOR_AMPACITY,
  CEC_GFCI,
] as readonly RuleRecord<unknown>[];

export function recordById(id: string): RuleRecord<unknown> | undefined {
  return RECORDS.find((r) => r.id === id);
}

// the words name a requirement whose Canadian rule was not read by its record's clause, and cannot import the records
provideRuleClauses((id) => recordById(id)?.clause);
