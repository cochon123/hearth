import { fixLabel as fallbackFixLabel } from "@hearth/words/findings";
import { diagnosticMeta } from "./catalog";
import { isIssueBlocking } from "./code";
import { groupedSuggestion, groupedTitle } from "./issue";
import type { Issue, IssueGroup, IssueMark, IssueSeverity } from "./types";

const SEVERITY_RANK: Record<IssueSeverity, number> = { error: 0, warning: 1, info: 2 };

function uniqueIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function groupSeverity(issues: readonly Issue[]): IssueSeverity {
  let best: IssueSeverity = "info";
  for (const issue of issues) {
    if (SEVERITY_RANK[issue.severity] < SEVERITY_RANK[best]) best = issue.severity;
  }
  return best;
}

export function groupIssues(issues: readonly Issue[]): IssueGroup[] {
  const buckets = new Map<string, Issue[]>();
  for (const issue of issues) {
    const key = issue.groupKey ?? issue.code ?? issue.id;
    const list = buckets.get(key);
    if (list) list.push(issue);
    else buckets.set(key, [issue]);
  }
  const groups: IssueGroup[] = [];
  for (const [key, members] of buckets) {
    const first = members[0]!;
    const code = first.code ?? first.id;
    const severity = groupSeverity(members);
    const blocking = members.some(isIssueBlocking);
    const fixable = members.filter((issue) => issue.fix);
    const meta = diagnosticMeta(code);
    groups.push({
      key,
      code,
      systemId: first.systemId,
      severity,
      title: groupedTitle(code, members.length, first.title ?? first.message),
      suggestion: groupedSuggestion(code, members.length, first.suggestion),
      count: members.length,
      issues: members,
      elementIds: uniqueIds(members.flatMap((issue) => issue.elementIds)),
      levelId: first.levelId,
      roomId: first.roomId,
      blocking,
      fixable,
      fixLabel:
        fixable.length === 0
          ? undefined
          : members.length > 1
            ? fallbackFixLabel(fixable.length, "en")
            : first.fixLabel ?? meta?.fixLabel ?? fallbackFixLabel(undefined, "en"),
    });
  }
  groups.sort((a, b) => {
    const bySev = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (bySev !== 0) return bySev;
    if (a.blocking !== b.blocking) return a.blocking ? -1 : 1;
    const bySystem = a.systemId.localeCompare(b.systemId);
    if (bySystem !== 0) return bySystem;
    return a.key.localeCompare(b.key);
  });
  return groups;
}

/** Worst finding per element, for plan marks. */
export function issueMarks(
  issues: readonly Issue[],
  opts: { levelId?: string } = {},
): IssueMark[] {
  const byElement = new Map<string, IssueMark>();
  for (const issue of issues) {
    if (opts.levelId && issue.levelId && issue.levelId !== opts.levelId) continue;
    for (const elementId of issue.elementIds) {
      const prev = byElement.get(elementId);
      if (prev && SEVERITY_RANK[prev.severity] <= SEVERITY_RANK[issue.severity]) continue;
      byElement.set(elementId, {
        elementId,
        severity: issue.severity,
        issueId: issue.id,
        code: issue.code ?? issue.id,
      });
    }
  }
  return [...byElement.values()];
}

export function visibleIssues(
  issues: readonly Issue[],
  filter: "all" | IssueSeverity,
): Issue[] {
  if (filter === "all") return [...issues];
  return issues.filter((issue) => issue.severity === filter);
}

export function pruneDismissedKeys(keys: readonly string[], issues: readonly Issue[]): string[] {
  const live = new Set<string>();
  for (const issue of issues) {
    live.add(issue.id);
    if (issue.groupKey) live.add(issue.groupKey);
    if (issue.code) live.add(issue.code);
  }
  return keys.filter((key) => live.has(key));
}

function isFindingDismissed(issue: Issue, dismissed: ReadonlySet<string>): boolean {
  if (dismissed.has(issue.id)) return true;
  if (issue.groupKey && dismissed.has(issue.groupKey)) return true;
  return false;
}

export function withoutDismissed(issues: readonly Issue[], dismissed: ReadonlySet<string>): Issue[] {
  if (dismissed.size === 0) return [...issues];
  return issues.filter((issue) => !isFindingDismissed(issue, dismissed));
}
