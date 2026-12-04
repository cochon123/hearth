import type { ToolResult } from "@/agent/contracts";
import { PLAN_CHECK, STEP_ADDED, STEP_CHANGED, STEP_REMOVED, STEP_SIZE } from "./copy";
import type { ToolRow } from "./types";

/** One line of an opened step: a lead word ("Added") on the first line of each part, then plain text. */
export interface StepDetailLine {
  lead: string;
  text: string;
}

/** Labels longer than this may be cut off in the row, so an opened step shows them whole. */
export const LONG_LABEL_CHARS = 44;

function part(lead: string, lines: readonly string[] | undefined): StepDetailLine[] {
  return (lines ?? []).map((text, index) => ({ lead: index === 0 ? lead : "", text }));
}

/** What the label already says ("Added Toilet · Main bath") is not said twice. */
function changePart(lead: string, label: string, lines: readonly string[] | undefined): StepDetailLine[] {
  const said = `${lead} ${lines?.[0]}`;
  if (lines?.length === 1 && (label === said || label.startsWith(`${said} · `))) return [];
  return part(lead, lines);
}

/** The plan check's counts, in the words the plan check itself uses. */
function checkCounts(issues: NonNullable<ToolResult["issues"]>): string {
  const parts: string[] = [];
  if (issues.errors) parts.push(issues.errors === 1 ? "1 needs a fix" : `${issues.errors} need a fix`);
  if (issues.warnings) parts.push(issues.warnings === 1 ? "1 worth a look" : `${issues.warnings} worth a look`);
  if (issues.info) parts.push(issues.info === 1 ? "1 note" : `${issues.info} notes`);
  return parts.length ? parts.join(" · ") : "The plan looks clear";
}

function roomSizes(data: unknown): string[] | undefined {
  const sizes = (data as { roomSizes?: unknown } | null | undefined)?.roomSizes;
  return Array.isArray(sizes) ? sizes.filter((line): line is string => typeof line === "string") : undefined;
}

/**
 * What an opened step shows, like T3 Code's opened work row but in plain
 * words: what it added, changed and removed, the rooms' new sizes, and what
 * the plan check came back with. A failed step's own text is written for the
 * design partner, so it shows nothing more than its label.
 */
export function stepDetail(tool: ToolRow): StepDetailLine[] {
  const result = tool.result;
  if (!result || tool.status !== "done") return [];
  const changes = result.changes;
  const lines = [
    ...changePart(STEP_ADDED, tool.label, changes?.added),
    ...changePart(STEP_CHANGED, tool.label, changes?.changed),
    ...changePart(STEP_REMOVED, tool.label, changes?.removed),
    ...part(STEP_SIZE, roomSizes(result.data)),
  ];
  if (result.issues) {
    const counts = checkCounts(result.issues);
    const clear = !result.issues.errors && !result.issues.warnings && !result.issues.info;
    const said = tool.label.includes(counts) || (clear && tool.label.includes("all clear"));
    // Group titles already count their findings ("2 rooms without supply air"); the sample adds "(2)" for the design partner.
    const found = result.issues.groups?.map((group) => group.title) ?? result.issues.sample;
    lines.push(...part(PLAN_CHECK, [...(said ? [] : [counts]), ...found]));
  }
  return lines;
}
