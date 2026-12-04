import type { HouseModel } from "../model/types";
import { compareIssues } from "./code";
import { normalizeIssue } from "./issue";
import type { Issue } from "./types";

export interface ValidatableSystem {
  id: string;
  validate: (model: HouseModel) => Issue[];
}

export function collectIssues(
  model: HouseModel,
  systems: readonly ValidatableSystem[],
): Issue[] {
  const raw: Issue[] = [];
  for (const system of systems) {
    for (const found of system.validate(model)) {
      raw.push({ ...found, systemId: found.systemId || system.id });
    }
  }
  return finalizeIssues(raw);
}

/** Normalize, dedupe and sort raw validator output (the finalize half of collectIssues). */
export function finalizeIssues(raw: readonly Issue[]): Issue[] {
  const issues: Issue[] = [];
  const seen = new Set<string>();
  for (const found of raw) {
    const issue = normalizeIssue(found);
    if (seen.has(issue.id)) continue;
    seen.add(issue.id);
    issues.push(issue);
  }
  issues.sort(compareIssues);
  return issues;
}

export function countBySeverity(issues: readonly Issue[]): {
  error: number;
  warning: number;
  info: number;
} {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const issue of issues) counts[issue.severity] += 1;
  return counts;
}
