/**
 * What a run did to the house's readiness: the obligations it left open, and how it got there.
 * Reads the ledger from `@hearth/rules`; knows nothing about the studio.
 */
import { buildLedger, diffLedgers, type Ledger, type LedgerDiff } from "@hearth/rules"
import type { HouseModel } from "@hearth/engine/src/core/model/types"

export interface LedgerCounts {
  total: number
  /** Proven on a named source. */
  proven: number
  /** Proven, but resting on a rule of thumb or a typed-in fact. */
  provisional: number
  failed: number
  needsInput: number
  /** failed + needs input: what is still owed. */
  open: number
  ready: boolean
}

export interface ReadinessMeasure {
  before: LedgerCounts
  after: LedgerCounts
  /** Open debts that are proven on a named source now. */
  closed: number
  /** New debts that are failed or need input. */
  opened: number
  /** Were proven, are failed or need input now. */
  worsened: number
  /**
   * Debts that were failed or needed input at the start and are gone from the ledger at the end, with no proof.
   * The ledger decides: a debt that went because its owner was removed, retyped or no longer carries load has a stated reason
   * and is not counted here; one that went with nothing to explain it is.
   */
  droppedWithoutProof: number
}

export function countLedger(ledger: Ledger): LedgerCounts {
  const s = ledger.summary
  return {
    total: s.total,
    proven: s.proven,
    provisional: s.provisional,
    failed: s.failed,
    needsInput: s.needsInput,
    open: s.failed + s.needsInput,
    ready: ledger.ready,
  }
}

export function measureReadiness(before: Ledger, after: Ledger, diff: LedgerDiff = diffLedgers(before, after)): ReadinessMeasure {
  return {
    before: countLedger(before),
    after: countLedger(after),
    closed: diff.closed.length,
    opened: diff.opened.length,
    worsened: diff.worsened.length,
    droppedWithoutProof: diff.droppedWithoutProof.length,
  }
}

/** The readiness of one run: the starting house against the house it ended with. */
export function readinessOfRun(initial: HouseModel, final: HouseModel): ReadinessMeasure {
  return measureReadiness(buildLedger(initial), buildLedger(final))
}

/** Sums over scenarios. `scenarios` counts the ones that carry a measure; the rest are left out, never zero. */
export function readinessTotals(measures: (ReadinessMeasure | undefined)[]) {
  const have = measures.filter((m): m is ReadinessMeasure => m !== undefined)
  const sum = (pick: (m: ReadinessMeasure) => number) => have.reduce((n, m) => n + pick(m), 0)
  return {
    scenarios: have.length,
    openBefore: sum((m) => m.before.open),
    openAfter: sum((m) => m.after.open),
    failedAfter: sum((m) => m.after.failed),
    needsInputAfter: sum((m) => m.after.needsInput),
    provisionalAfter: sum((m) => m.after.provisional),
    closed: sum((m) => m.closed),
    opened: sum((m) => m.opened),
    worsened: sum((m) => m.worsened),
    droppedWithoutProof: sum((m) => m.droppedWithoutProof),
    scenariosReadyAfter: have.filter((m) => m.after.ready).length,
  }
}
