import { diagnosticCodeFromId } from "./catalog";
import type { Issue } from "./types";

function stripTrailingSubject(id: string, subject: string | undefined): string {
  if (!subject) return id;
  const suffix = `.${subject}`;
  return id.endsWith(suffix) ? id.slice(0, -suffix.length) : id;
}

/**
 * Stable diagnostic code for a finding. Prefer an explicit `code`, then a
 * registered catalog prefix, then the issue id with element/level subjects stripped.
 */
export function diagnosticCode(issue: Pick<Issue, "id" | "code" | "elementIds" | "levelId" | "roomId">): string {
  if (issue.code) return issue.code;
  const fromCatalog = diagnosticCodeFromId(issue.id);
  if (fromCatalog) return fromCatalog;
  let rest = issue.id;
  const subjects = [...issue.elementIds];
  if (issue.levelId) subjects.push(issue.levelId);
  if (issue.roomId) subjects.push(issue.roomId);
  subjects.sort((a, b) => b.length - a.length);
  let changed = true;
  while (changed) {
    changed = false;
    for (const subject of subjects) {
      const next = stripTrailingSubject(rest, subject);
      if (next !== rest) {
        rest = next;
        changed = true;
        break;
      }
    }
  }
  return rest || issue.id;
}

export function isIssueBlocking(issue: Pick<Issue, "severity" | "blocking">): boolean {
  if (typeof issue.blocking === "boolean") return issue.blocking;
  return issue.severity === "error";
}

const RANK: Record<Issue["severity"], number> = { error: 0, warning: 1, info: 2 };

export function compareIssues(a: Issue, b: Issue): number {
  const bySeverity = RANK[a.severity] - RANK[b.severity];
  if (bySeverity !== 0) return bySeverity;
  const blockA = isIssueBlocking(a) ? 0 : 1;
  const blockB = isIssueBlocking(b) ? 0 : 1;
  if (blockA !== blockB) return blockA - blockB;
  const bySystem = a.systemId.localeCompare(b.systemId);
  if (bySystem !== 0) return bySystem;
  const group = (a.groupKey ?? a.code ?? a.id).localeCompare(b.groupKey ?? b.code ?? b.id);
  if (group !== 0) return group;
  return a.id.localeCompare(b.id);
}
