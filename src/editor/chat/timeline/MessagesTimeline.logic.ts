import { DOUBLE_CHECKING, WORKING_ON_IT } from "./copy";
import type { TimelineRow } from "./types";

export const TIMELINE_FOLLOW_REARM_THRESHOLD_PX = 40;

interface TimelineEndState {
  readonly isAtEnd?: boolean;
  readonly contentLength?: number;
  readonly scroll?: number;
  readonly scrollLength?: number;
}

/**
 * Follow re-arm band above the hard bottom. LegendList's isNearEnd fires
 * within half a viewport, which re-armed live-follow while the user was
 * reading history. A small pixel band keeps re-arming reliable while
 * streaming content is still growing under the viewport.
 */
export function resolveTimelineIsAtEnd(state: TimelineEndState | undefined): boolean | undefined {
  if (!state) {
    return undefined;
  }
  const { contentLength, scroll, scrollLength } = state;
  if (contentLength === undefined || scroll === undefined || scrollLength === undefined) {
    return state.isAtEnd;
  }
  return contentLength - scroll - scrollLength <= TIMELINE_FOLLOW_REARM_THRESHOLD_PX;
}

export type ScrollFollowStep = "rearm" | "keep" | "show-jump";

/**
 * What a scroll event means for live-follow (T3 Code ChatView
 * `onIsAtEndChange`). Only a user gesture turns following off. A scroll
 * event that lands away from the end while following is the list catching
 * up with content that just grew (a streamed paragraph, a picture that
 * finished loading, a row that expanded) and must not strand the view.
 */
export function scrollFollowStep(following: boolean, atEnd: boolean | undefined): ScrollFollowStep {
  if (atEnd === undefined) return "keep";
  if (atEnd) return following ? "keep" : "rearm";
  return following ? "keep" : "show-jump";
}

/** The turn the newest row belongs to; a change means a turn just started. */
export function latestRowTurnId(rows: readonly TimelineRow[]): string | undefined {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const turnId = rowTurnId(rows[index]!);
    if (turnId) return turnId;
  }
  return undefined;
}

/** Rows shown while the AI is still at work. */
export function timelineIsLive(rows: readonly TimelineRow[]): boolean {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const kind = rows[index]!.kind;
    if (kind === "working" || kind === "thinking" || kind === "progress") return true;
    if (kind === "tool-live" && (rows[index] as Extract<TimelineRow, { kind: "tool-live" }>).active) return true;
    if (kind === "turn-footer") return false;
  }
  return false;
}

/** A row of the visible timeline. Steps of an opened "Worked for…" fold carry the fold's id. */
export type DisplayRow = TimelineRow & { readonly foldedIn?: string };

const foldedRowCache = new WeakMap<TimelineRow, DisplayRow>();

function foldedRow(row: TimelineRow, foldId: string): DisplayRow {
  const cached = foldedRowCache.get(row);
  if (cached?.foldedIn === foldId) return cached;
  const next = { ...row, foldedIn: foldId } as DisplayRow;
  foldedRowCache.set(row, next);
  return next;
}

/**
 * An opened "Worked for…" fold lists its steps as rows of the timeline
 * itself, right under its header (T3 Code's turn fold). Each step is then
 * virtualized like any message, and nothing of a closed fold is mounted.
 */
export function expandFoldedWork(
  rows: readonly TimelineRow[],
  openFoldIds: ReadonlySet<string>,
): DisplayRow[] {
  if (openFoldIds.size === 0) return rows as DisplayRow[];
  const out: DisplayRow[] = [];
  for (const row of rows) {
    out.push(row);
    if (row.kind === "worked-summary" && openFoldIds.has(row.id)) {
      for (const inner of row.foldedRows) out.push(foldedRow(inner, row.id));
    }
  }
  return out;
}

type WorkedSummary = Extract<TimelineRow, { kind: "worked-summary" }>;
type TurnFooter = Extract<TimelineRow, { kind: "turn-footer" }>;

const mergedMetaCache = new WeakMap<TimelineRow, TimelineRow>();

/**
 * A finished turn that shows its work says what it did to the plan on the "Worked for…" header, once, and its footer
 * keeps only what belongs to the message (copy, the time). A turn without work keeps the line on its footer.
 * Rows are replaced by cached copies, so a settled turn keeps the same row objects from one render to the next.
 */
export function mergeTurnMeta(rows: readonly TimelineRow[]): TimelineRow[] {
  const footers = new Map<string, TurnFooter>();
  const summarised = new Set<string>();
  for (const row of rows) {
    if (row.kind === "turn-footer") footers.set(row.turnId, row);
    if (row.kind === "worked-summary") summarised.add(row.turnId);
  }
  if (summarised.size === 0) return rows as TimelineRow[];
  return rows.map((row) => {
    if (row.kind === "worked-summary") {
      const footer = footers.get(row.turnId);
      if (!footer?.announceChanges) return row;
      const cached = mergedMetaCache.get(row) as WorkedSummary | undefined;
      if (cached?.changes === footer.changeCount) return cached;
      const next: WorkedSummary = { ...row, changes: footer.changeCount };
      mergedMetaCache.set(row, next);
      return next;
    }
    if (row.kind === "turn-footer" && row.announceChanges && summarised.has(row.turnId)) {
      const cached = mergedMetaCache.get(row);
      if (cached) return cached;
      const next: TurnFooter = { ...row, announceChanges: false };
      mergedMetaCache.set(row, next);
      return next;
    }
    return row;
  });
}

const SIMPLE_HIDDEN_KINDS = new Set<TimelineRow["kind"]>([
  "working",
  "thinking",
  "tool-live",
  "work-group",
  "plan",
  "plan-check",
  "worked-summary",
]);

const simpleBringBackCache = new WeakMap<TimelineRow, TimelineRow>();

/**
 * Simple mode shows the conversation and the house changing. Every step of
 * the work, the AI's to-do list and Hearth's own checks collapse into one
 * plain line while a turn runs, and are gone once it is done.
 */
export function simplifyRows(rows: readonly TimelineRow[]): TimelineRow[] {
  const out: TimelineRow[] = [];
  const working = new Map<string, Extract<TimelineRow, { kind: "working" }>>();
  for (const row of rows) {
    if (row.kind === "working") working.set(row.turnId, row);
  }
  for (const row of rows) {
    if (row.kind === "bring-back") {
      let simple = simpleBringBackCache.get(row);
      if (!simple) {
        simple = { ...row, foldedRows: row.foldedRows.filter((inner) => !SIMPLE_HIDDEN_KINDS.has(inner.kind)) };
        simpleBringBackCache.set(row, simple);
      }
      out.push(simple);
      continue;
    }
    const live = row.kind === "thinking" || (row.kind === "tool-live" && row.active);
    if (live) {
      const turn = working.get(row.turnId);
      out.push({
        kind: "progress",
        id: row.id,
        turnId: row.turnId,
        label: simpleProgressLabel(row, turn?.followUp ?? false),
        startedAtMs: turn?.startedAtMs ?? 0,
      });
      continue;
    }
    if (SIMPLE_HIDDEN_KINDS.has(row.kind)) continue;
    out.push(row);
  }
  return out;
}

function simpleProgressLabel(
  row: Extract<TimelineRow, { kind: "thinking" | "tool-live" }>,
  followUp: boolean,
): string {
  if (followUp) return DOUBLE_CHECKING;
  if (row.kind === "tool-live") return row.tool.label;
  return WORKING_ON_IT;
}

const MAX_COLLAPSED_USER_MESSAGE_LINES = 8;
const MAX_COLLAPSED_USER_MESSAGE_LENGTH = 600;

/** Long messages open clipped with a "Show full message" control (T3 Code). */
export function shouldCollapseUserMessage(text: string): boolean {
  const visible = text.trim();
  if (!visible) return false;
  return (
    visible.length > MAX_COLLAPSED_USER_MESSAGE_LENGTH ||
    visible.split("\n").length > MAX_COLLAPSED_USER_MESSAGE_LINES
  );
}

export function shouldFollowWorkGroupAppend(
  previous: ReadonlyArray<{ readonly id: string }>,
  entries: ReadonlyArray<{ readonly id: string }>,
  distanceFromEnd: number,
): boolean {
  return (
    previous.length > 0 &&
    entries.length > previous.length &&
    distanceFromEnd <= 1 &&
    previous.every((entry, index) => entry.id === entries[index]?.id)
  );
}

interface WorkGroupScrollAnchor {
  readonly entryId: string;
  readonly offset: number;
}

export function resolveWorkGroupScrollIndex(
  entries: ReadonlyArray<{ readonly id: string }>,
  anchor: WorkGroupScrollAnchor | undefined,
): { index: number; viewOffset: number } | undefined {
  if (!anchor) return undefined;
  const index = entries.findIndex((entry) => entry.id === anchor.entryId);
  return index < 0 ? undefined : { index, viewOffset: -anchor.offset };
}

function rowTurnId(row: TimelineRow): string | undefined {
  return "turnId" in row ? row.turnId : undefined;
}

function foldedContent(row: TimelineRow): TimelineRow[] {
  if (row.kind === "worked-summary" || row.kind === "bring-back") {
    return row.foldedRows.filter((inner) => inner.kind !== "turn-footer" && inner.kind !== "bring-back");
  }
  if (row.kind === "turn-footer") return [];
  return [row];
}

/** Fold a reverted turn's rows into a leftover Bring it back control. */
export function collapseRevertedRows(
  rows: readonly TimelineRow[],
  revertedTurnIds: ReadonlySet<string>,
): TimelineRow[] {
  if (revertedTurnIds.size === 0) return rows as TimelineRow[];
  const out: TimelineRow[] = [];
  let index = 0;
  while (index < rows.length) {
    const row = rows[index]!;
    const turnId = rowTurnId(row);
    if (turnId && revertedTurnIds.has(turnId)) {
      const folded: TimelineRow[] = [];
      while (index < rows.length) {
        const next = rows[index]!;
        const nextTurnId = rowTurnId(next);
        if (nextTurnId !== turnId && (!nextTurnId || next.kind === "user" || !revertedTurnIds.has(nextTurnId))) break;
        folded.push(...foldedContent(next));
        index += 1;
      }
      out.push({
        kind: "bring-back",
        id: `bring-back:${turnId}`,
        turnId,
        foldedRows: folded,
      });
      continue;
    }
    out.push(row);
    index += 1;
  }
  return out;
}

export function lastSettledTurnId(rows: readonly TimelineRow[]): string | undefined {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]!;
    if (row.kind === "bring-back") return row.turnId;
    if (row.kind !== "turn-footer") continue;
    // A check can make a follow-up pass without a new user message. Its
    // footer belongs to the same request as the last prompt before it.
    for (let before = index - 1; before >= 0; before -= 1) {
      const prompt = rows[before]!;
      if (prompt.kind === "user") return prompt.turnId;
    }
    return row.turnId;
  }
  return undefined;
}

