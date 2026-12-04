import { explainRemoval } from "./retired";
import type { Ledger, LedgerDiff, NotChecked, Obligation, UnownedFinding } from "./types";

function byId<T extends { id: string }>(list: readonly T[]): Map<string, T> {
  return new Map(list.map((item) => [item.id, item]));
}

/** Everything an obligation says about itself apart from which house it came from: if any of it differs, the debt is not the same. */
function evidence(o: Obligation): string {
  // Which findings landed on it, what would satisfy it, and what it is about are part of what it says: a second clash on a
  // debt that already failed is new evidence even though the state did not move.
  return JSON.stringify([o.state, o.provisional, o.measured, o.required, o.unit, o.test, o.basis, o.detail, o.satisfy, o.missing, o.trusts, [...o.findings].sort(), Object.entries(o.findingElements).sort(), o.elementIds, o.levelId, o.roomId]);
}

/** What changed between two ledgers, by stable obligation id. */
export function diffLedgers(before: Ledger, after: Ledger): LedgerDiff {
  const was = byId(before.obligations);
  const is = byId(after.obligations);
  const diff: LedgerDiff = {
    closed: [],
    opened: [],
    added: [],
    worsened: [],
    changed: [],
    removed: [],
    droppedWithoutProof: [],
    unchanged: 0,
    unowned: { added: [], removed: [] },
    notChecked: { added: [], removed: [] },
    readyBefore: before.ready,
    readyAfter: after.ready,
    readyAfterLedger: after.ready,
  };
  for (const [id, now] of is) {
    const prior = was.get(id);
    if (!prior) {
      (now.state === "proven" ? diff.added : diff.opened).push(now);
      continue;
    }
    if (evidence(prior) === evidence(now)) {
      diff.unchanged += 1;
    } else if (prior.state !== "proven" && now.state === "proven" && !now.provisional) {
      // Closed means a proof on a named source has replaced the debt, not that it became a softer one.
      diff.closed.push({ before: prior, after: now });
    } else if (prior.state === "proven" && now.state !== "proven") {
      diff.worsened.push({ before: prior, after: now });
    } else {
      diff.changed.push({ before: prior, after: now });
    }
  }
  for (const [id, prior] of was) if (!is.has(id)) diff.removed.push(explainRemoval(prior, before, after));
  diff.droppedWithoutProof = diff.removed.filter((r) => r.code === "dropped-without-proof");
  diff.readyAfter = after.ready && diff.droppedWithoutProof.length === 0;

  const unownedBefore = new Map(before.unowned.map((u) => [u.issueId, u]));
  const unownedAfter = new Map(after.unowned.map((u) => [u.issueId, u]));
  diff.unowned.added = [...unownedAfter].filter(([id]) => !unownedBefore.has(id)).map(([, u]) => u satisfies UnownedFinding);
  diff.unowned.removed = [...unownedBefore].filter(([id]) => !unownedAfter.has(id)).map(([, u]) => u);
  const kindsBefore = new Set(before.notChecked.map((n) => n.kind));
  const kindsAfter = new Set(after.notChecked.map((n) => n.kind));
  diff.notChecked.added = after.notChecked.filter((n) => !kindsBefore.has(n.kind)) satisfies NotChecked[];
  diff.notChecked.removed = before.notChecked.filter((n) => !kindsAfter.has(n.kind));
  return diff;
}

/** The one-line count: "closed 14, opened 2". */
export function diffCounts(diff: LedgerDiff): { closed: number; opened: number; worsened: number; added: number; changed: number; removed: number } {
  return {
    closed: diff.closed.length,
    opened: diff.opened.length,
    worsened: diff.worsened.length,
    added: diff.added.length,
    changed: diff.changed.length,
    removed: diff.removed.length,
  };
}

export type { Obligation };
