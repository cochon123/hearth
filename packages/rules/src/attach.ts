import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { isIssueBlocking } from "@hearth/engine/src/core/validation/code";
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { CHECK_MAP, type CheckEntry } from "./check-map";
import type { ObligationKind } from "./kinds";
import type { OwedEntry } from "./owed";
import type { AdviceNote, UnownedFinding } from "./types";

export interface Attached {
  advice: AdviceNote[];
  unowned: UnownedFinding[];
}

/**
 * Today's findings, laid onto the obligations they are about.
 *
 * A finding that is advice (information, not a debt) goes to `advice`. A finding that no
 * obligation takes goes to `unowned`, so the ledger never says less than the checks do.
 * A finding that lands on an obligation fails it, even if the ledger had it down as proven:
 * where today's checks and this package disagree, the stricter one wins and the
 * disagreement is visible (`detail.code === "engine-finding"`).
 */
export function attachFindings(entries: readonly OwedEntry[], issues: readonly Issue[], model?: HouseModel, back: (id: string) => string = (id) => id): Attached {
  const byKind = new Map<ObligationKind, OwedEntry[]>();
  for (const e of entries) {
    const list = byKind.get(e.obligation.kind);
    if (list) list.push(e);
    else byKind.set(e.obligation.kind, [e]);
  }
  const advice: AdviceNote[] = [];
  const unowned: UnownedFinding[] = [];

  for (const issue of issues) {
    const blocking = isIssueBlocking(issue);
    const code = issue.code ?? issue.id;
    if (issue.severity === "info" && !blocking) {
      advice.push({ issueId: issue.id, code, systemId: issue.systemId, elementIds: issue.elementIds, levelId: issue.levelId ?? null });
      continue;
    }
    const entry = CHECK_MAP[code];
    const targets = entry ? targetsFor(entry, issue, byKind, model, back) : [];
    if (targets.length === 0) {
      unowned.push({
        issueId: issue.id,
        code,
        systemId: issue.systemId,
        severity: issue.severity,
        blocking,
        elementIds: issue.elementIds,
        levelId: issue.levelId ?? null,
      });
      continue;
    }
    for (const target of targets) fail(target, issue, code);
  }
  return { advice, unowned };
}

/** The first kind in the entry with a match takes the finding; later kinds only record it if they already fail. */
function targetsFor(entry: CheckEntry, issue: Issue, byKind: Map<ObligationKind, OwedEntry[]>, model?: HouseModel, back: (id: string) => string = (id) => id): OwedEntry[] {
  const rule = entry.match ?? "primary";
  const out: OwedEntry[] = [];
  let primaryTaken = false;
  const kinds = entry.route && model ? entry.route(issue, model, back) : entry.kinds;
  for (const kind of kinds) {
    const hits = hitsOfKind(rule, byKind.get(kind) ?? [], issue);
    if (hits.length === 0) continue;
    if (!primaryTaken) {
      out.push(...hits);
      primaryTaken = true;
    } else {
      out.push(...hits.filter((e) => e.obligation.state === "failed"));
    }
  }
  return out;
}

function hitsOfKind(rule: NonNullable<CheckEntry["match"]>, candidates: readonly OwedEntry[], issue: Issue): OwedEntry[] {
  if (rule === "house") return [...candidates];
  const byAnchor = candidates.filter((e) => e.anchors.some((a) => issue.elementIds.includes(a)));
  if (byAnchor.length > 0 || rule === "primary") return byAnchor;
  // A finding about a whole storey: every obligation of that kind on the storey.
  return issue.levelId ? candidates.filter((e) => e.obligation.levelId === issue.levelId) : [];
}

function fail(target: OwedEntry, issue: Issue, code: string): void {
  const o = target.obligation;
  if (!o.findings.includes(issue.id)) o.findings.push(issue.id);
  o.findingElements[issue.id] = [...issue.elementIds];
  if (o.state !== "proven") return;
  if (o.basis.kind === "unverified-code") {
    // Today's check follows a US rule; against a Canadian rule nobody has read, its finding is a question.
    o.state = "needs-input";
    o.provisional = false;
    o.detail = { code: "engine-finding", params: { finding: code } };
    o.missing = [{ what: `rule:${o.basis.record ?? "unread"}`, elementIds: o.elementIds.slice(0, 1) }];
    return;
  }
  o.state = "failed";
  o.provisional = false;
  o.detail = { code: "engine-finding", params: { finding: code } };
  o.satisfy = { code: "clear-finding", params: { finding: code } };
}
