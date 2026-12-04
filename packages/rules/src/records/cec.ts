import { CEC_C22_1_24 } from "./documents";
import { record } from "./types";

/**
 * Canadian Electrical Code, Part I, CSA C22.1-24 (in force in Alberta from April 1, 2025). CSA sells the code; neither Alberta nor NRC
 * publishes the text, so none of it was read for these records. Every record here is `unverified`: it names the rule that is believed to
 * hold the requirement, says what the engine uses in its place, and says what would verify it. An obligation resting on one is provisional.
 *
 * Where a Rule number is given it is recalled from the code's usual numbering and is itself unverified; where it is not recalled with
 * confidence, the record names the Section only.
 */

export interface StandIn {
  /** The numbers the ledger measures against until the Canadian rule is read: the engine's own, taken from the US code. */
  standIn: Record<string, number>;
  /** What the engine's numbers come from. */
  standInSource: string;
  /** The short label that goes next to every number measured against the stand-in. */
  standInLabel: string;
}

const NEEDS_CEC = "Verify against the text of CSA C22.1-24 (the 26th edition of the Canadian Electrical Code, Part I): a licensed copy from CSA, or CSA's free read-only access to the code, read by someone who can quote the Rule.";

export const CEC_RECEPTACLE_SPACING = record<StandIn>({
  id: "cec-c22.1-24/26-712",
  document: CEC_C22_1_24,
  clause: "Section 26, Rule 26-712 (receptacles in dwelling units; Rule number recalled, not confirmed)",
  where: "not read",
  statement: "Receptacles in the rooms of a dwelling unit are spaced so that no usable wall space is far from one.",
  unit: "mm",
  conditions: "Dwelling units. The Canadian figures for the reach along the wall and for the shortest wall space that counts are not confirmed; they are believed (from memory, unverified) to differ from the NEC's 1.8 m and 600 mm.",
  value: { standIn: { reachMm: 1800, minWallSpaceMm: 600 }, standInSource: "NEC 210.52(A), the US rule the engine's spacing test is built on (1.8 m reach, 600 mm wall space)", standInLabel: "US stand-in NEC 210.52(A); Canadian Rule 26-712 not read" },
  status: "unverified",
  evidence: `Not read. ${NEEDS_CEC}`,
  replaces: ["NEC 210.52(A). The ledger now says its outlet-spacing result rests on an unread Canadian rule, with the NEC numbers measured as a stand-in."],
  assumptions: ["Until the Rule is read, the NEC figures stand in for it and the result is provisional whatever it measures."],
});

export const CEC_CIRCUIT_LOADING = record<StandIn>({
  id: "cec-c22.1-24/8-104",
  document: CEC_C22_1_24,
  clause: "Section 8, Rule 8-104 (maximum circuit loading; Rule number recalled, not confirmed)",
  where: "not read",
  statement: "A circuit carries no more continuous load than a stated share of its breaker.",
  unit: "va",
  conditions: "Branch circuits. The Canadian share for continuous loads is not confirmed.",
  value: { standIn: { continuousShare: 0.8 }, standInSource: "the engine's 80 % of the breaker rating, which follows the US rule (NEC 210.20)", standInLabel: "US stand-in NEC 210.20; Canadian Rule 8-104 not read" },
  status: "unverified",
  evidence: `Not read. ${NEEDS_CEC}`,
  replaces: ["The engine's 80 % continuous-load limit."],
  assumptions: ["The engine's 80 % stands in until the Rule is read."],
});

export const CEC_CONDUCTOR_AMPACITY = record<StandIn>({
  id: "cec-c22.1-24/4-004",
  document: CEC_C22_1_24,
  clause: "Section 4, Rule 4-004 and Table 2 (allowable ampacity of conductors; Rule number recalled, not confirmed)",
  where: "not read",
  statement: "A wire is thick enough for the breaker that protects it.",
  unit: "awg",
  conditions: "Copper conductors in cable, in a dwelling. Canadian ampacity and overcurrent rules differ in detail from the NEC's.",
  value: { standIn: { awg14: 15, awg12: 20, awg10: 30, awg8: 40 }, standInSource: "the engine's wire-size table (14 AWG 15 A, 12 AWG 20 A, 10 AWG 30 A, 8 AWG 40 A), which follows the US rule (NEC 240.4(D))", standInLabel: "US stand-in NEC 240.4(D); Canadian Rule 4-004 not read" },
  status: "unverified",
  evidence: `Not read. ${NEEDS_CEC}`,
  replaces: ["The engine's gauge table."],
  assumptions: ["The engine's table stands in until the Rule and Table 2 are read."],
});

export const CEC_GFCI = record<StandIn>({
  id: "cec-c22.1-24/26",
  document: CEC_C22_1_24,
  clause: "Section 26 (ground fault circuit interrupter protection of receptacles; Rule number not recalled)",
  where: "not read",
  statement: "Receptacles in wet and damp places are protected by a ground fault circuit interrupter.",
  unit: null,
  conditions: "Which places count (bathrooms, kitchens, garages, outdoors) and which receptacles are exempt are not confirmed for the Canadian code.",
  value: { standIn: {}, standInSource: "the engine's list of places that need a GFCI receptacle, which follows the US rule (NEC 210.8)", standInLabel: "US stand-in NEC 210.8; Canadian GFCI rules not read" },
  status: "unverified",
  evidence: `Not read. ${NEEDS_CEC}`,
  replaces: ["The engine's GFCI places."],
  assumptions: ["The engine's list stands in until the Rule is read."],
});
