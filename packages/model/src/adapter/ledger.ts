/**
 * The readiness ledger, run on the engine shape derived from the new model. Nothing here is new rule logic: it is
 * `packages/rules` asked about the derived house, with a few helpers to pick out one obligation by what it is about.
 */
import { buildLedger, diffLedgers, recordById, type Ledger, type LedgerDiff, type Obligation, type RuleRecord } from "./rules";
import { toEngine } from "./engine";
import type { Doc } from "../schema/shapes";

export const STAMP = "2026-01-01T00:00:00.000Z";

export function ledgerOf(doc: Doc): Ledger {
  return buildLedger(toEngine(doc, { stamp: STAMP }));
}

export function obligationsOf(ledger: Ledger, kind: Obligation["kind"]): Obligation[] {
  return ledger.obligations.filter((o) => o.kind === kind);
}

export function recordOf(o: Obligation): RuleRecord<unknown> | undefined {
  return o.basis.record ? recordById(o.basis.record) : undefined;
}

export function diff(before: Ledger, after: Ledger): LedgerDiff {
  return diffLedgers(before, after);
}
