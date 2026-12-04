import { fallbackSuggestion, fixLabel as fallbackFixLabel } from "@hearth/words/findings";
import { countedLabel } from "../text";
import { diagnosticMeta } from "./catalog";
import { diagnosticCode, isIssueBlocking } from "./code";
import type { Issue, IssueDraft, IssueScope } from "./types";

function firstSentence(message: string): string {
  const trimmed = message.trim();
  const cut = trimmed.search(/(?<=\.)\s/);
  return (cut > 0 ? trimmed.slice(0, cut) : trimmed).replace(/\.$/, "").trim();
}

function titleFromMessage(message: string, max = 72): string {
  const first = firstSentence(message);
  if (first.length <= max) return first;
  return `${first.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function inferRoomId(issue: Pick<Issue, "id" | "code" | "elementIds" | "roomId">, scope: IssueScope): string | undefined {
  if (issue.roomId) return issue.roomId;
  if (scope !== "room") return undefined;
  const code = issue.code;
  if (!code) return issue.elementIds[0];
  if (issue.id === code) return issue.elementIds[0];
  if (!issue.id.startsWith(`${code}.`)) return issue.elementIds[0];
  const rest = issue.id.slice(code.length + 1);
  const first = rest.split(".")[0];
  if (first && issue.elementIds.includes(first)) return first;
  return issue.elementIds[0];
}

function groupKeyFor(
  issue: Pick<Issue, "code" | "levelId" | "roomId">,
  scope: IssueScope,
): string {
  const code = issue.code ?? "finding";
  if (scope === "house") return code;
  if (scope === "room" && issue.roomId) return `${code}:${issue.roomId}`;
  if (issue.levelId) return `${code}:${issue.levelId}`;
  return code;
}

export function normalizeIssue(raw: Issue): Issue {
  const code = diagnosticCode(raw);
  const meta = diagnosticMeta(code);
  const scope: IssueScope = meta?.scope ?? (raw.levelId ? "level" : "house");
  const roomId = inferRoomId({ ...raw, code }, scope);
  const title = raw.title?.trim() || meta?.title || titleFromMessage(raw.message);
  const suggestion = raw.suggestion?.trim() || meta?.suggestion || fallbackSuggestion(raw.severity, "en");
  const fixLabel = raw.fix ? raw.fixLabel?.trim() || meta?.fixLabel || fallbackFixLabel(undefined, "en") : raw.fixLabel;
  const blocking = typeof raw.blocking === "boolean" ? raw.blocking : (meta?.blocking ?? isIssueBlocking(raw));
  const withLocality: Issue = {
    ...raw,
    code,
    title,
    suggestion,
    roomId: raw.roomId ?? roomId,
    blocking,
    fixLabel,
  };
  const groupKey = raw.groupKey?.trim() || groupKeyFor(withLocality, scope);
  return { ...withLocality, groupKey };
}

export function defineIssue(draft: IssueDraft): Issue {
  const subject = draft.elementIds[0];
  const id = draft.id ?? (subject ? `${draft.code}.${subject}` : draft.code);
  return normalizeIssue({
    id,
    systemId: draft.systemId,
    severity: draft.severity,
    message: draft.message,
    elementIds: draft.elementIds,
    levelId: draft.levelId,
    roomId: draft.roomId,
    fix: draft.fix,
    code: draft.code,
    title: draft.title,
    suggestion: draft.suggestion,
    groupKey: draft.groupKey,
    fixLabel: draft.fixLabel,
    blocking: draft.blocking,
  });
}

function countedPhrase(count: number, phrase: string): string {
  if (count <= 1) return phrase;
  const lead = phrase.charAt(0);
  const rest = phrase.slice(1);
  const lowered = lead && lead !== lead.toLowerCase() ? `${lead.toLowerCase()}${rest}` : phrase;
  return `${count} ${lowered}`;
}

export function groupedTitle(code: string, count: number, fallback: string): string {
  const meta = diagnosticMeta(code);
  if (!meta) return count <= 1 ? fallback : countedLabel(count, fallback);
  if (count <= 1) return meta.title;
  return countedPhrase(count, meta.titleMany ?? meta.title);
}

export function groupedSuggestion(code: string, count: number, fallback?: string): string | undefined {
  const meta = diagnosticMeta(code);
  if (count > 1 && meta?.suggestionMany) return meta.suggestionMany;
  return meta?.suggestion ?? fallback;
}
