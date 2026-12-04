/** User-facing timeline copy. Keep free of coding vocabulary. */

export const THINKING = "Thinking";
export const THINKING_IT_THROUGH = "Thinking it through";
export const WORKED_FOR = "Worked for";

export function workedFor(durationLabel: string): string {
  return `${WORKED_FOR} ${durationLabel}`;
}
export const EDIT_FROM_HERE = "Edit from here";
export const BRING_IT_BACK = "Bring it back";
export const COPY_LABEL = "Copy";
export const COPY_TO_CLIPBOARD = "Copy to clipboard";
export const RETRY_LABEL = "Retry";

export function switchToLabel(name: string): string {
  return `Switch to ${name}`;
}
export const JUMP_TO_LATEST = "Jump to latest";
export const WORKING = "Working";
export const WORKING_ON_IT = "Working on it";
export const DOUBLE_CHECKING = "Double-checking the plan";
export const SHOW_FULL_MESSAGE = "Show full message";
export const SHOW_LESS = "Show less";
export const STEPS_REGION = "Steps";
export const LOAD_EARLIER = "Load earlier";
const LOOKED_AROUND = "Looked around";
export const FALLBACK_TOOL_LABEL = "Looking at the plan";
export const SHOW_WORK = "Show what changed";
export const HIDE_WORK = "Hide what changed";
export const PLAN_CHECK = "Plan check";
export const MESSAGE_ACTIONS = "Message actions";

/** "Plan check · 7 need a fix · 6 worth a look", read out of the check's own sentence; just "Plan check" when it has no counts. */
export function planCheckSummary(text: string): string {
  const fix = /(\d+)\s+(?:needs?)\s+a fix/.exec(text);
  const look = /(\d+)\s+(?:is|are)\s+worth a look/.exec(text);
  const parts = [
    fix ? `${fix[1]} ${fix[1] === "1" ? "needs" : "need"} a fix` : "",
    look ? `${look[1]} worth a look` : "",
  ].filter(Boolean);
  return [PLAN_CHECK, ...parts].join(" · ");
}
export const STEP_ADDED = "Added";
export const STEP_CHANGED = "Changed";
export const STEP_REMOVED = "Removed";
export const STEP_SIZE = "Size";
export const SHOW_STEP = "Show what this step did";
export const HIDE_STEP = "Hide what this step did";
export const WAITING_FOR_YOU = "Waiting for you";
export const DRAFT_TAGLINE = "Say it simply — we'll draw it with you.";

function madeChanges(count: number): string {
  if (count <= 0) return "";
  return count === 1 ? "Made 1 change" : `Made ${count} changes`;
}

function lookCountLabel(count: number): string {
  if (count <= 0) return "";
  return count === 1 ? "1 look" : `${count} looks`;
}

export function workGroupSummary(changes: number, looks: number): string {
  const made = madeChanges(changes);
  const looksLabel = lookCountLabel(looks);
  if (made && looksLabel) return `${made} · ${looksLabel}`;
  if (made) return made;
  if (looksLabel) return looksLabel;
  return LOOKED_AROUND;
}

export function changesOnThePlan(count: number): string {
  if (count <= 0) return "No changes on the plan";
  if (count === 1) return "1 change on the plan";
  return `${count} changes on the plan`;
}
