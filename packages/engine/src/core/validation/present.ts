import { countBySeverity } from "./run";
import { groupIssues } from "./group";
import type { Issue, IssueGroup, IssueSeverity } from "./types";

export function severityLabel(severity: IssueSeverity): string {
  if (severity === "error") return "Needs a fix";
  if (severity === "warning") return "Worth a look";
  return "Note";
}

export function findingsSummary(issues: readonly Issue[]): string {
  const counts = countBySeverity(issues);
  const total = counts.error + counts.warning + counts.info;
  if (total === 0) return "The plan looks clear";
  const parts: string[] = [];
  if (counts.error) parts.push(counts.error === 1 ? "1 needs a fix" : `${counts.error} need a fix`);
  if (counts.warning) parts.push(counts.warning === 1 ? "1 worth a look" : `${counts.warning} worth a look`);
  if (counts.info) parts.push(counts.info === 1 ? "1 note" : `${counts.info} notes`);
  return parts.join(" · ");
}

/**
 * Something that stops a build without being a plan finding, e.g. "There is
 * no lot". `short` is how it reads inside a one-line summary.
 */
export interface HeadlineGap {
  kind: "problem" | "context" | "review";
  title: string;
  short?: string;
}

export type HeadlineTone = "problem" | "context" | "review" | "clear";

function capitalize(text: string): string {
  return text ? text[0]!.toUpperCase() + text.slice(1) : text;
}

function listGaps(gaps: readonly HeadlineGap[]): string {
  const phrases = gaps.map((gap) => gap.short ?? gap.title);
  if (phrases.length <= 2) return capitalize(phrases.join(" and "));
  return capitalize(`${phrases[0]}, ${phrases[1]} and ${phrases.length - 2} more`);
}

/**
 * One line for the closed plan check. What stops the build leads (problems,
 * then what Hearth was never told), and findings that do not stop it follow.
 */
export function collapsedHeadline(issues: readonly Issue[], gaps: readonly HeadlineGap[] = []): string {
  const groups = groupIssues(issues);
  const problems = gaps.filter((gap) => gap.kind === "problem");
  const context = gaps.filter((gap) => gap.kind === "context");
  if (!problems.length && !context.length) {
    const first = groups[0];
    if (!first) return "The plan looks clear";
    if (groups.length === 1 && first.count === 1) return first.title;
    return findingsSummary(issues);
  }
  if (!groups.length && gaps.length === 1) return gaps[0]!.title;
  const counts = countBySeverity(issues);
  const parts: string[] = [];
  if (counts.error) parts.push(counts.error === 1 ? "1 needs a fix" : `${counts.error} need a fix`);
  if (problems.length) parts.push(listGaps(problems));
  if (context.length) parts.push(listGaps(context));
  if (counts.warning) parts.push(counts.warning === 1 ? "1 worth a look" : `${counts.warning} worth a look`);
  if (counts.info) parts.push(counts.info === 1 ? "1 note" : `${counts.info} notes`);
  return parts.join(" · ");
}

/** How worried the closed plan check should look. */
export function headlineTone(issues: readonly Issue[], gaps: readonly HeadlineGap[] = []): HeadlineTone {
  const counts = countBySeverity(issues);
  if (counts.error || gaps.some((gap) => gap.kind === "problem")) return "problem";
  if (gaps.some((gap) => gap.kind === "context")) return "context";
  if (counts.warning) return "review";
  return "clear";
}

export function askAboutFindingsPrompt(issues: readonly Issue[]): string {
  const groups = groupIssues(issues);
  if (groups.length === 0) {
    return "There are no current plan problems. Summarise the house instead.";
  }
  const blocking = groups.filter((group) => group.blocking);
  const rest = groups.filter((group) => !group.blocking);
  const lines = ["Please look at these plan problems and fix what you can."];
  const take = (list: IssueGroup[], n: number) => {
    for (const group of list.slice(0, n)) {
      const next = group.suggestion ? ` Next: ${group.suggestion}` : "";
      lines.push(`- ${group.title}${next}`);
    }
  };
  take(blocking.length > 0 ? blocking : groups, 8);
  if (blocking.length > 0 && rest.length > 0) {
    lines.push("Also worth a look:");
    take(rest, 6);
  }
  return lines.join("\n");
}

export function askAboutGroupPrompt(group: IssueGroup): string {
  const lines = [`Please fix this: ${group.title}`];
  if (group.suggestion) lines.push(group.suggestion);
  for (const issue of group.issues.slice(0, 8)) {
    lines.push(`- ${issue.message}`);
  }
  return lines.join("\n");
}

export function issueAgentLine(issue: Issue): string {
  const code = issue.code ?? issue.systemId;
  const title = issue.title ?? issue.message;
  const ids = issue.elementIds.length ? ` [${issue.elementIds.join(",")}]` : "";
  const next = issue.suggestion ? ` next=${issue.suggestion}` : "";
  return `${issue.severity} ${code}: ${title}${ids}${next}`;
}
