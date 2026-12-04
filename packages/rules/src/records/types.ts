import type { Unit } from "../types";

/**
 * A rule record: one requirement of one code, as data, with where it comes from and whether anyone has read it.
 *
 * A record is `verified` only when its text was read in the code itself (the clause is quoted or located by printed page). The ledger
 * proves an obligation on a verified record only. A record that is `unverified` carries what is known about the rule and exactly what
 * source would verify it; an obligation resting on it is provisional at best.
 */
export type SourceStatus = "verified" | "unverified";

export interface RuleDocument {
  id: string;
  /** The full title as printed. */
  name: string;
  /** The exact edition (and printing, where the code has several). */
  edition: string;
  /** `alberta`: published as an Alberta edition. `canada`: a national code, in force in Alberta by adoption. */
  jurisdiction: "alberta" | "canada";
  /** What makes it the code in force for a house in Calgary, and from when. */
  inForce: string;
  /** Where the text was (or must be) read. */
  source: string;
}

export interface RuleRecord<V = unknown> {
  /** Stable, e.g. `npc-2020/2.4.8.1`. */
  id: string;
  document: RuleDocument;
  /** Article and sentence, e.g. `2.4.8.1.(1)`. */
  clause: string;
  /** Printed page and table, e.g. `Division B, page 2-30; Table 2.4.10.6.-B, page 2-35`. */
  where: string;
  /** The requirement in a few plain words. */
  statement: string;
  /** What the value is a value of; null when the value is a table or a condition. */
  unit: Unit | null;
  /** The conditions it holds under (room type, size, storey, occupancy), in words. */
  conditions: string;
  /** The requirement itself. The shape depends on the record. */
  value: V;
  status: SourceStatus;
  /** Verified: the words of the clause or where to find them. Unverified: what is known, from where, and what source would verify it. */
  evidence: string;
  /** US clauses this record replaces in the engine's rules, or a note that Canada has no equivalent. */
  replaces: string[];
  /** Anything a reader should not assume: modelling choices made to apply the record to a Hearth house. */
  assumptions: string[];
}

export function record<V>(r: RuleRecord<V>): RuleRecord<V> {
  return r;
}
