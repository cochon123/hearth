import { classifyRuntimeNotice } from "@/core/validation";
import type {
  AgentEvent,
  AgentItem,
  ItemId,
  TurnId,
  TurnStatus,
  UserInputPart,
} from "@/agent/contracts";
import { visibleUserParts, withoutHouseContext } from "@/agent/prompt";
import { hydrateMentionParts } from "@/editor/chat/mention-chip";
import { isPlanCheckItemId } from "@/service/completion-rules";
import { THINKING, THINKING_IT_THROUGH, workGroupSummary } from "./copy";
import { isWallClockMs } from "./format";
import { isCommandExecutionItem, itemKind, isLookTool, mergeToolCallItems, toToolRow, toolMutates } from "./tool-label";
import type { PlanStep, TimelineRow, ThreadView, ToolRow, TurnView } from "./types";

export type { ThreadView } from "./types";

interface MutableTurn {
  turnId: TurnId;
  status: TurnStatus;
  durationMs?: number;
  startedAtMs: number;
  error?: { message: string; code?: string };
  items: AgentItem[];
  itemIndex: Map<ItemId, number>;
  plan?: PlanStep[];
  questionRequestId?: string;
  threadId?: string;
  discarded?: boolean;
}

const LOAD_EARLIER_ID = "load-earlier";
/** Stable id so thinking and the latest tool share one live activity slot. */
export const LIVE_ACTIVITY_ROW_ID = "live-activity-row";

export function projectThread(events: AgentEvent[]): ThreadView {
  const turns = reduceTurns(events);
  const running = turns.some((turn) => turn.status === "inProgress");
  const changeCount = turns.reduce((sum, turn) => sum + turn.changeCount, 0);
  const truncated = isTruncatedHistory(events);
  const rows = latestPanelRowsOnly(quietContradictoryChangeLines(coalesceProjectedErrors(buildRows(turns, truncated))));
  return { turns, rows, running, changeCount };
}

function coalesceProjectedErrors(rows: TimelineRow[]): TimelineRow[] {
  const out: TimelineRow[] = [];
  for (const row of rows) {
    if (row.kind !== "error") {
      out.push(row);
      continue;
    }
    const prevIndex = lastCoalescableErrorIndex(out, row.fingerprint);
    if (prevIndex >= 0) {
      const prev = out[prevIndex]!;
      if (prev.kind === "error") {
        out.splice(prevIndex, 1);
        out.push({ ...row, repeats: (prev.repeats ?? 1) + 1 });
        continue;
      }
    }
    out.push(row);
  }
  return out;
}

/** A positive change count and "No changes on the plan" cannot share one thread. */
function quietContradictoryChangeLines(rows: TimelineRow[]): TimelineRow[] {
  const landed = rows.some((row) => row.kind === "turn-footer" && row.changeCount > 0);
  if (!landed) return rows;
  return rows.map((row) =>
    row.kind === "turn-footer" && row.changeCount <= 0 ? { ...row, announceChanges: false } : row,
  );
}

/** A panel the AI shows again or updates later moves down to that later turn. */
function latestPanelRowsOnly(rows: TimelineRow[]): TimelineRow[] {
  const last = new Map<string, number>();
  rows.forEach((row, index) => {
    if (row.kind === "panel") last.set(row.panelId, index);
  });
  if (last.size === 0) return rows;
  return rows.filter((row, index) => row.kind !== "panel" || last.get(row.panelId) === index);
}

function isConversationBeat(row: TimelineRow): boolean {
  return row.kind === "user" || row.kind === "assistant" || row.kind === "question" || row.kind === "error";
}

function lastCoalescableErrorIndex(rows: readonly TimelineRow[], fingerprint: string | undefined): number {
  if (!fingerprint) return -1;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]!;
    if (row.kind === "error" && row.fingerprint === fingerprint) return index;
    if (isConversationBeat(row)) return -1;
  }
  return -1;
}

function isTruncatedHistory(events: AgentEvent[]): boolean {
  const sawThreadStart = events.some((event) => event.type === "thread.started");
  const sawTurn = events.some((event) => event.type === "turn.started" || event.type === "item.started");
  return !sawThreadStart && sawTurn;
}

function reduceTurns(events: AgentEvent[]): TurnView[] {
  const turns: MutableTurn[] = [];
  const byId = new Map<TurnId, MutableTurn>();
  let currentTurnId: TurnId | null = null;
  const orphanErrors: Array<{ turnId?: TurnId; message: string; willRetry: boolean }> = [];

  for (const event of events) {
    switch (event.type) {
      case "turn.started": {
        currentTurnId = event.turnId;
        const startedAtMs = isWallClockMs(event.atMs) ? event.atMs : Date.now();
        const existing = byId.get(event.turnId);
        if (existing) {
          existing.status = "inProgress";
          if (isWallClockMs(event.atMs) || !isWallClockMs(existing.startedAtMs)) {
            existing.startedAtMs = startedAtMs;
          }
          existing.threadId = event.threadId;
          break;
        }
        const turn: MutableTurn = {
          turnId: event.turnId,
          status: "inProgress",
          startedAtMs,
          items: [],
          itemIndex: new Map(),
          threadId: event.threadId,
        };
        byId.set(event.turnId, turn);
        turns.push(turn);
        break;
      }
      case "turn.completed": {
        const turn = byId.get(event.turnId) ?? ensureTurn(turns, byId, event.turnId, event.threadId);
        turn.status = event.status;
        turn.durationMs = event.durationMs;
        if (event.error) turn.error = event.error;
        currentTurnId = event.turnId;
        break;
      }
      case "turn.discarded": {
        const turn = byId.get(event.turnId);
        if (turn) turn.discarded = true;
        break;
      }
      case "turn.plan": {
        const turn = byId.get(event.turnId) ?? ensureTurn(turns, byId, event.turnId, event.threadId);
        turn.plan = event.steps.map((step) => ({ ...step }));
        break;
      }
      case "item.started": {
        const turn = byId.get(event.turnId) ?? ensureTurn(turns, byId, event.turnId, event.threadId);
        upsertItem(turn, cloneItem(event.item));
        currentTurnId = event.turnId;
        break;
      }
      case "item.delta": {
        const turn = byId.get(event.turnId) ?? ensureTurn(turns, byId, event.turnId, event.threadId);
        applyDelta(turn, event.itemId, event.stream, event.delta);
        currentTurnId = event.turnId;
        break;
      }
      case "item.completed": {
        const turn = byId.get(event.turnId) ?? ensureTurn(turns, byId, event.turnId, event.threadId);
        const incoming = cloneItem(event.item);
        if (incoming.type === "agentMessage") {
          // Providers may reuse one message id for commentary and then the
          // final answer. A completion carrying new text is the latest
          // activity, so it moves to the end — otherwise the final answer
          // stays stuck at the first position and a stale message is shown.
          const index = turn.itemIndex.get(incoming.id);
          const prev = index === undefined ? undefined : turn.items[index];
          if (prev?.type === "agentMessage" && prev.text !== incoming.text) {
            turn.items.splice(index!, 1);
            turn.itemIndex.delete(incoming.id);
            for (let i = index!; i < turn.items.length; i += 1) {
              turn.itemIndex.set(turn.items[i]!.id, i);
            }
          }
        }
        upsertItem(turn, incoming);
        currentTurnId = event.turnId;
        break;
      }
      case "tool.call": {
        const turn = byId.get(event.turnId) ?? ensureTurn(turns, byId, event.turnId, event.threadId);
        const existing = findItem(turn, event.itemId);
        if (existing?.type === "toolCall") {
          upsertItem(turn, {
            ...existing,
            callId: event.callId,
            tool: event.tool,
            args: event.args,
            status: existing.status === "done" || existing.status === "failed" ? existing.status : "running",
          });
        } else {
          upsertItem(turn, {
            type: "toolCall",
            id: event.itemId,
            callId: event.callId,
            tool: event.tool,
            args: event.args,
            status: "running",
            startedAtMs: Date.now(),
          });
        }
        currentTurnId = event.turnId;
        break;
      }
      case "question.asked": {
        const turn = byId.get(event.turnId) ?? ensureTurn(turns, byId, event.turnId, event.threadId);
        turn.questionRequestId = event.requestId;
        upsertItem(turn, cloneItem(event.item));
        currentTurnId = event.turnId;
        break;
      }
      case "error": {
        if (event.willRetry) break;
        if (event.turnId) {
          const turn = byId.get(event.turnId) ?? ensureTurn(turns, byId, event.turnId, event.threadId);
          turn.error = { message: event.message, code: event.code };
          if (turn.status === "inProgress") turn.status = "failed";
        } else {
          orphanErrors.push({ turnId: event.turnId, message: event.message, willRetry: event.willRetry });
        }
        break;
      }
      default:
        break;
    }
    void currentTurnId;
    void orphanErrors;
  }

  return turns.filter((turn) => !turn.discarded).map(toTurnView);
}

function ensureTurn(
  turns: MutableTurn[],
  byId: Map<TurnId, MutableTurn>,
  turnId: TurnId,
  threadId?: string,
): MutableTurn {
  const existing = byId.get(turnId);
  if (existing) return existing;
  const turn: MutableTurn = {
    turnId,
    status: "inProgress",
    startedAtMs: 0,
    items: [],
    itemIndex: new Map(),
    threadId,
  };
  byId.set(turnId, turn);
  turns.push(turn);
  return turn;
}

function findItem(turn: MutableTurn, itemId: ItemId): AgentItem | undefined {
  const index = turn.itemIndex.get(itemId);
  return index === undefined ? undefined : turn.items[index];
}

function upsertItem(turn: MutableTurn, item: AgentItem): void {
  const index = turn.itemIndex.get(item.id);
  if (index === undefined) {
    turn.itemIndex.set(item.id, turn.items.length);
    turn.items.push(item);
    return;
  }
  const existing = turn.items[index];
  turn.items[index] =
    existing?.type === "toolCall" && item.type === "toolCall"
      ? mergeToolCallItems(existing, item)
      : item;
}

function cloneItem(item: AgentItem): AgentItem {
  if (item.type === "userMessage") return { ...item, parts: item.parts.map((part) => ({ ...part })) };
  if (item.type === "reasoning") return { ...item, summary: [...item.summary], content: [...item.content] };
  if (item.type === "question") {
    return {
      ...item,
      questions: item.questions.map((question) => ({
        ...question,
        options: question.options?.map((option) => ({ ...option })),
      })),
    };
  }
  if (item.type === "toolCall") return { ...item, result: item.result ? { ...item.result } : undefined };
  return { ...item };
}

function applyDelta(
  turn: MutableTurn,
  itemId: ItemId,
  stream: "text" | "reasoning" | "reasoningSummary" | "plan",
  delta: string,
): void {
  const existing = findItem(turn, itemId);
  if (!existing) {
    if (stream === "text") {
      upsertItem(turn, { type: "agentMessage", id: itemId, text: delta });
    } else if (stream === "plan") {
      upsertItem(turn, { type: "plan", id: itemId, text: delta });
    } else {
      upsertItem(turn, {
        type: "reasoning",
        id: itemId,
        summary: stream === "reasoningSummary" ? [delta] : [],
        content: stream === "reasoning" ? [delta] : [],
      });
    }
    return;
  }
  if (existing.type === "agentMessage" && stream === "text") {
    upsertItem(turn, { ...existing, text: `${existing.text}${delta}` });
    return;
  }
  if (existing.type === "reasoning") {
    if (stream === "reasoningSummary") {
      upsertItem(turn, { ...existing, summary: appendChunk(existing.summary, delta) });
    } else if (stream === "reasoning") {
      upsertItem(turn, { ...existing, content: appendChunk(existing.content, delta) });
    }
    return;
  }
  if (existing.type === "plan" && (stream === "plan" || stream === "text")) {
    upsertItem(turn, { ...existing, text: `${existing.text}${delta}` });
    return;
  }
}

function appendChunk(parts: string[], delta: string): string[] {
  if (parts.length === 0) return [delta];
  const next = [...parts];
  next[next.length - 1] = `${next[next.length - 1]}${delta}`;
  return next;
}

function toolCountedAsChange(item: Extract<AgentItem, { type: "toolCall" }>): boolean {
  if (item.status !== "done") return false;
  if (item.result?.ok === false) return false;
  return true;
}

function turnHasVisibleReply(turn: TurnView): boolean {
  return turn.items.some(
    (item) =>
      item.type === "agentMessage" &&
      !isPlanCheckItemId(item.id) &&
      withoutHouseContext(item.text).trim().length > 0,
  );
}

function turnAttemptedMutation(turn: TurnView): boolean {
  return turn.items.some(
    (item) => item.type === "toolCall" && toolMutates(item.tool) && item.status !== "running",
  );
}

/**
 * "No changes" under a reply that already described the work, or beside another
 * turn that did change the plan, is a contradiction. Say it only for a quiet
 * turn that tried to edit and landed nothing.
 */
function footerAnnouncesChanges(turn: TurnView, changeCount: number): boolean {
  if (changeCount > 0) return true;
  if (turnHasVisibleReply(turn)) return false;
  return turnAttemptedMutation(turn);
}

function toTurnView(turn: MutableTurn): TurnView {
  let changeCount = 0;
  let lookCount = 0;
  for (const item of turn.items) {
    if (item.type !== "toolCall") continue;
    if (!toolCountedAsChange(item)) continue;
    if (toolMutates(item.tool)) changeCount += 1;
    if (isLookTool(item.tool)) lookCount += 1;
  }
  return {
    turnId: turn.turnId,
    status: turn.status,
    durationMs: turn.durationMs,
    startedAtMs: turn.startedAtMs,
    items: turn.items,
    plan: turn.plan ?? planStepsFromItems(turn.items),
    changeCount,
    lookCount,
    error: turn.error,
    questionRequestId: turn.questionRequestId,
  };
}

function planStepsFromItems(items: AgentItem[]): PlanStep[] | undefined {
  const plan = items.find((item) => item.type === "plan");
  if (!plan || plan.type !== "plan" || !plan.text.trim()) return undefined;
  const steps = parsePlanText(plan.text);
  return steps.length > 0 ? steps : [{ step: plan.text.trim(), status: "pending" }];
}

export function parsePlanText(text: string): PlanStep[] {
  const steps: PlanStep[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const match = /^(?:[-*]|\d+[.)])\s+(?:\[( |x|X)\]\s+)?(.+)$/.exec(line);
    if (!match) continue;
    const checked = match[1]?.toLowerCase() === "x";
    steps.push({ step: match[2]!.trim(), status: checked ? "completed" : "pending" });
  }
  return steps;
}

function buildRows(turns: TurnView[], truncated: boolean): TimelineRow[] {
  const rows: TimelineRow[] = [];
  if (truncated) {
    rows.push({ kind: "load-earlier", id: LOAD_EARLIER_ID });
  }
  for (const turn of turns) {
    rows.push(...rowsForTurn(turn));
  }
  return rows;
}

function rowsForTurn(turn: TurnView): TimelineRow[] {
  const rows: TimelineRow[] = [];
  const live = turn.status === "inProgress";
  let userEmitted = false;
  let workingEmitted = false;
  let flushedPlan = false;
  let pendingTools: Extract<AgentItem, { type: "toolCall" }>[] = [];

  const flushTools = (trailingLive = false) => {
    if (pendingTools.length === 0) return;
    rows.push(...toolRows(turn, pendingTools, live, trailingLive));
    pendingTools = [];
  };

  const emitWorkingOnce = () => {
    if (!live || workingEmitted) return;
    rows.push({
      kind: "working",
      id: `working:${turn.turnId}`,
      turnId: turn.turnId,
      startedAtMs: turn.startedAtMs || Date.now(),
      // Hearth's own follow-up check starts a turn the person never typed.
      followUp: !rows.some((row) => row.kind === "user" && row.turnId === turn.turnId),
    });
    workingEmitted = true;
  };

  const emitPlan = () => {
    if (flushedPlan) return;
    if (!turn.plan || turn.plan.length === 0) return;
    rows.push({
      kind: "plan",
      id: `plan:${turn.turnId}`,
      turnId: turn.turnId,
      steps: turn.plan,
    });
    flushedPlan = true;
  };

  for (const item of turn.items) {
    if (item.type === "userMessage") {
      const parts = hydrateMentionParts(visibleUserParts(item.parts));
      if (parts.length === 0) continue;
      flushTools();
      rows.push({
        kind: "user",
        id: `user:${turn.turnId}:${item.id}`,
        turnId: turn.turnId,
        parts,
        atMs: turn.startedAtMs,
      });
      userEmitted = true;
      emitWorkingOnce();
      continue;
    }

    if (!userEmitted) {
      userEmitted = true;
      emitWorkingOnce();
    } else {
      emitWorkingOnce();
    }

    // Thinking only drives the live activity row. Settled turns skip it too,
    // so opening a finished turn shows the same reply/work rhythm as live and
    // tool runs are not split at every reasoning step.
    if (item.type === "reasoning" || (item.type === "other" && isCommandExecutionItem(itemKind(item)))) {
      continue;
    }

    if (item.type === "plan") {
      flushTools();
      emitPlan();
      continue;
    }

    if (item.type === "toolCall") {
      emitPlan();
      pendingTools.push(item);
      continue;
    }

    if (item.type === "agentMessage" && isPlanCheckItemId(item.id)) {
      if (!item.text.trim()) continue;
      flushTools();
      rows.push({ kind: "plan-check", id: `plan-check:${turn.turnId}:${item.id}`, turnId: turn.turnId, text: item.text.trim() });
      continue;
    }

    if (item.type === "agentMessage") {
      const text = withoutHouseContext(item.text);
      if (!text.trim()) continue;
      flushTools();
      emitPlan();
      const stretches = live ? [text] : gluedStretches(turn, item.id, text);
      stretches.forEach((stretch, index) => {
        rows.push({
          kind: "assistant",
          // Turn-scoped: providers and replays can reuse an item id in a later turn,
          // and a repeated row key makes the list drop and overlap rows.
          id: index === 0 ? `assistant:${turn.turnId}:${item.id}` : `assistant:${turn.turnId}:${item.id}:${index}`,
          turnId: turn.turnId,
          itemId: item.id,
          text: stretch,
          streaming: live && isLatestAssistant(turn, item.id),
        });
      });
      continue;
    }

    if (item.type === "question") {
      flushTools();
      emitPlan();
      rows.push({
        kind: "question",
        id: `question:${turn.turnId}:${item.id}`,
        turnId: turn.turnId,
        requestId: turn.questionRequestId ?? item.id,
        item,
      });
    }
  }

  flushTools(live);

  for (const panelId of panelIdsShownIn(turn)) {
    rows.push({ kind: "panel", id: `panel:${turn.turnId}:${panelId}`, turnId: turn.turnId, panelId });
  }

  if (live) {
    emitWorkingOnce();
    const hasLiveTool = rows.some((row) => row.kind === "tool-live" && row.active);
    const hasQuestion = rows.some((row) => row.kind === "question");
    if (!hasLiveTool && !hasQuestion) {
      rows.push({
        kind: "thinking",
        id: LIVE_ACTIVITY_ROW_ID,
        turnId: turn.turnId,
        label: liveThinkingLabel(turn),
      });
    }
    emitPlan();
  } else {
    emitPlan();
    const copyText = turn.items
      .filter((item): item is Extract<AgentItem, { type: "agentMessage" }> =>
        item.type === "agentMessage" && !isPlanCheckItemId(item.id))
      .map((item) => withoutHouseContext(item.text))
      .filter(Boolean)
      .join("\n\n")
      .trim();
    rows.push({
      kind: "turn-footer",
      id: `footer:${turn.turnId}`,
      turnId: turn.turnId,
      durationMs: turn.durationMs ?? 0,
      changeCount: turn.changeCount,
      announceChanges: footerAnnouncesChanges(turn, turn.changeCount),
      copyText,
      atMs: turnFinishedAtMs(turn),
    });
  }

  if (turn.error) {
    const notice = classifyRuntimeNotice({
      message: turn.error.message,
      code: turn.error.code,
      willRetry: turn.status === "inProgress",
    });
    rows.push({
      kind: "error",
      id: `error:${turn.turnId}`,
      turnId: turn.turnId,
      message: notice.body,
      code: turn.error.code,
      willRetry: turn.status === "inProgress",
      title: notice.title,
      suggestion: notice.suggestion,
      fingerprint: notice.fingerprint,
      repeats: 1,
    });
  } else if (turn.status === "failed") {
    const notice = classifyRuntimeNotice({
      message: "Something went wrong on this step.",
      willRetry: false,
    });
    rows.push({
      kind: "error",
      id: `error:${turn.turnId}`,
      turnId: turn.turnId,
      message: notice.body,
      willRetry: false,
      title: notice.title,
      suggestion: notice.suggestion,
      fingerprint: notice.fingerprint,
      repeats: 1,
    });
  }

  return live ? rows : foldSettledWork(turn, rows);
}

const PANEL_TOOLS = new Set(["explore_show_panel", "explore_update_panel"]);

/** Panels the AI showed or updated in this turn, in the order it touched them. */
function panelIdsShownIn(turn: TurnView): string[] {
  const ids: string[] = [];
  for (const item of turn.items) {
    if (item.type !== "toolCall" || !PANEL_TOOLS.has(item.tool)) continue;
    if (item.status !== "done" || item.result?.ok === false) continue;
    const id = shownPanelId(item);
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

function shownPanelId(item: Extract<AgentItem, { type: "toolCall" }>): string | null {
  const data = item.result?.data;
  if (data && typeof data === "object" && typeof (data as { panelId?: unknown }).panelId === "string") {
    return (data as { panelId: string }).panelId;
  }
  const args = item.args;
  if (args && typeof args === "object" && typeof (args as { id?: unknown }).id === "string") {
    return (args as { id: string }).id;
  }
  return null;
}

/** Sentence end glued straight onto the next update ("…in one go.That format works."). */
// Two word characters before the stop, so initials like "U.S.A" or "e.g.The" stay whole.
const GLUED_UPDATE = /(?<=[\p{L}\d)"'”’]{2}[.!?])(?=\p{Lu})/u;

/**
 * Claude turns saved before each update became its own message hold the
 * whole turn's narration in one message, updates glued together. Split them
 * back so the earlier updates fold into the work and only the last one, the
 * actual answer, stays visible.
 */
function gluedStretches(turn: TurnView, itemId: ItemId, text: string): string[] {
  if (itemId !== `msg_${turn.turnId}`) return [text];
  const stretches = text.split(GLUED_UPDATE).map((part) => part.trim()).filter(Boolean);
  return stretches.length > 1 ? stretches : [text];
}

const FOLDABLE_KINDS = new Set<TimelineRow["kind"]>([
  "thinking",
  "work-group",
  "plan",
  "working",
  "tool-live",
]);

function foldSettledWork(turn: TurnView, rows: TimelineRow[]): TimelineRow[] {
  let lastAssistant = -1;
  let lastWork = -1;
  for (let index = 0; index < rows.length; index += 1) {
    if (rows[index]?.kind === "assistant") lastAssistant = index;
    if (FOLDABLE_KINDS.has(rows[index]!.kind)) lastWork = index;
  }
  const finalAssistant = lastAssistant > lastWork ? lastAssistant : -1;

  const out: TimelineRow[] = [];
  let index = 0;
  while (index < rows.length) {
    const row = rows[index]!;
    if (row.kind !== "user" && row.kind !== "load-earlier") break;
    out.push(row);
    index += 1;
  }

  const folded: TimelineRow[] = [];
  const visibleMid: TimelineRow[] = [];
  while (index < rows.length) {
    const row = rows[index]!;
    const midAssistant = row.kind === "assistant" && index !== finalAssistant;
    if (FOLDABLE_KINDS.has(row.kind) || midAssistant) {
      // Keep each inner work group closed when the finished turn is opened.
      folded.push(row.kind === "work-group" ? { ...row, collapsed: true } : row);
    } else {
      visibleMid.push(row);
    }
    index += 1;
  }

  if (folded.length > 0) {
    out.push({
      kind: "worked-summary",
      id: `worked:${turn.turnId}`,
      turnId: turn.turnId,
      durationMs: turn.durationMs ?? 0,
      atMs: turnFinishedAtMs(turn),
      foldedRows: folded,
    });
  }
  out.push(...visibleMid);
  return out;
}

function turnFinishedAtMs(turn: TurnView): number {
  if (!isWallClockMs(turn.startedAtMs)) return 0;
  const end = turn.startedAtMs + Math.max(0, turn.durationMs ?? 0);
  return isWallClockMs(end) ? end : 0;
}

function isLatestAssistant(turn: TurnView, itemId: ItemId): boolean {
  const assistants = turn.items.filter((item) => item.type === "agentMessage" && !isPlanCheckItemId(item.id));
  return assistants.at(-1)?.id === itemId;
}

function liveThinkingLabel(turn: TurnView): string {
  for (let index = turn.items.length - 1; index >= 0; index -= 1) {
    const item = turn.items[index]!;
    if (item.type === "other" && isCommandExecutionItem(itemKind(item))) return THINKING_IT_THROUGH;
    if (item.type === "reasoning" || item.type === "toolCall" || item.type === "agentMessage") break;
  }
  return THINKING;
}

function toolGroupId(turnId: TurnView["turnId"], firstToolId: string): string {
  return `work-group:${turnId}:${firstToolId}`;
}

function liveToolGroupId(turnId: TurnView["turnId"], firstToolId: string): string {
  return `live-work-group:${turnId}:${firstToolId}`;
}

function makeWorkGroup(turn: TurnView, tools: ToolRow[], collapsed: boolean): TimelineRow {
  const changeCount = tools.filter((tool) => tool.mutates && tool.status === "done").length;
  const lookCount = tools.filter((tool) => tool.look && tool.status === "done").length;
  return {
    kind: "work-group",
    id: collapsed
      ? liveToolGroupId(turn.turnId, tools[0]!.id)
      : toolGroupId(turn.turnId, tools[0]!.id),
    turnId: turn.turnId,
    tools,
    collapsed,
    summary: workGroupSummary(changeCount, lookCount),
    changeCount,
    lookCount,
  };
}

function makeToolLiveRow(
  turn: TurnView,
  tools: ToolRow[],
  latest: ToolRow,
  active: boolean,
): TimelineRow {
  const groupId = liveToolGroupId(turn.turnId, tools[0]!.id);
  return {
    kind: "tool-live",
    id: active ? LIVE_ACTIVITY_ROW_ID : `tool:${turn.turnId}:${latest.id}`,
    turnId: turn.turnId,
    tool: latest,
    tools,
    groupId,
    active,
  };
}

function toolRows(
  turn: TurnView,
  items: Extract<AgentItem, { type: "toolCall" }>[],
  live: boolean,
  trailingLive: boolean,
): TimelineRow[] {
  const tools = items.map((item) =>
    toToolRow({
      id: item.id,
      callId: item.callId,
      tool: item.tool,
      args: item.args,
      status: item.status,
      result: item.result,
    }),
  );
  if (tools.length === 0) return [];

  if (live && trailingLive) {
    const running = [...tools].reverse().find((tool) => tool.status === "running");
    const latest = running ?? tools.at(-1)!;
    if (latest.status === "failed") return [];
    return [makeToolLiveRow(turn, tools, latest, true)];
  }

  if (live && tools.length === 1) {
    return [makeToolLiveRow(turn, tools, tools[0]!, false)];
  }

  return [makeWorkGroup(turn, tools, live)];
}

export class ThreadProjector {
  private rowsById = new Map<string, TimelineRow>();
  private lastRows: TimelineRow[] = [];

  project(events: AgentEvent[]): ThreadView {
    const view = projectThread(events);
    const rows = internRowList(view.rows, this.rowsById);
    if (sameIdentityList(this.lastRows, rows)) {
      return { ...view, rows: this.lastRows };
    }
    this.lastRows = rows;
    return { ...view, rows };
  }
}

function internRowList(rows: TimelineRow[], cache: Map<string, TimelineRow>): TimelineRow[] {
  return rows.map((row) => internRow(internNested(row, cache), cache));
}

function internNested(row: TimelineRow, cache: Map<string, TimelineRow>): TimelineRow {
  if (row.kind === "worked-summary" || row.kind === "bring-back") {
    const foldedRows = internRowList(row.foldedRows, cache);
    if (sameIdentityList(row.foldedRows, foldedRows)) return row;
    return { ...row, foldedRows };
  }
  return row;
}

function internRow(row: TimelineRow, cache: Map<string, TimelineRow>): TimelineRow {
  const prev = cache.get(row.id);
  if (prev && sameRow(prev, row)) return prev;
  cache.set(row.id, row);
  return row;
}

function sameIdentityList<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameParts(a: UserInputPart[], b: UserInputPart[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!samePart(a[i]!, b[i]!)) return false;
  }
  return true;
}

/**
 * Runs on every streamed frame for every message in view. Pictures carry
 * their whole data URL, so serialising parts to compare them copied
 * megabytes per frame; field-by-field comparison costs nothing.
 */
function samePart(a: UserInputPart, b: UserInputPart): boolean {
  if (a === b) return true;
  const left = a as unknown as Record<string, unknown>;
  const right = b as unknown as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  for (const key of keys) {
    const x = left[key];
    const y = right[key];
    if (x === y) continue;
    if (Array.isArray(x) && Array.isArray(y) && sameIdentityList(x, y)) continue;
    return false;
  }
  return true;
}

function sameTool(a: ToolRow, b: ToolRow): boolean {
  if (a === b) return true;
  if (
    a.id !== b.id ||
    a.callId !== b.callId ||
    a.tool !== b.tool ||
    a.args !== b.args ||
    a.label !== b.label ||
    a.status !== b.status ||
    a.look !== b.look ||
    a.mutates !== b.mutates ||
    a.result !== b.result
  ) {
    return false;
  }
  return sameIdentityList(a.ids, b.ids);
}

function sameTools(a: ToolRow[], b: ToolRow[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (!left || !right || !sameTool(left, right)) return false;
  }
  return true;
}

function sameSteps(a: PlanStep[], b: PlanStep[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]?.step !== b[i]?.step || a[i]?.status !== b[i]?.status) return false;
  }
  return true;
}

function sameRow(a: TimelineRow, b: TimelineRow): boolean {
  if (a === b) return true;
  if (a.kind !== b.kind || a.id !== b.id) return false;
  switch (a.kind) {
    case "load-earlier":
      return true;
    case "user":
      return b.kind === "user" && a.turnId === b.turnId && a.atMs === b.atMs && sameParts(a.parts, b.parts);
    case "assistant":
      return (
        b.kind === "assistant" &&
        a.turnId === b.turnId &&
        a.itemId === b.itemId &&
        a.text === b.text &&
        a.streaming === b.streaming
      );
    case "thinking":
      return (
        b.kind === "thinking" &&
        a.turnId === b.turnId &&
        a.label === b.label
      );
    case "working":
      return b.kind === "working" && a.turnId === b.turnId && a.startedAtMs === b.startedAtMs && a.followUp === b.followUp;
    case "progress":
      return b.kind === "progress" && a.turnId === b.turnId && a.label === b.label && a.startedAtMs === b.startedAtMs;
    case "work-group":
      return (
        b.kind === "work-group" &&
        a.turnId === b.turnId &&
        a.collapsed === b.collapsed &&
        a.summary === b.summary &&
        a.changeCount === b.changeCount &&
        a.lookCount === b.lookCount &&
        sameTools(a.tools, b.tools)
      );
    case "tool-live":
      return (
        b.kind === "tool-live" &&
        a.turnId === b.turnId &&
        a.groupId === b.groupId &&
        a.active === b.active &&
        sameTool(a.tool, b.tool) &&
        sameTools(a.tools, b.tools)
      );
    case "plan":
      return b.kind === "plan" && a.turnId === b.turnId && sameSteps(a.steps, b.steps);
    case "plan-check":
      return b.kind === "plan-check" && a.turnId === b.turnId && a.text === b.text;
    case "panel":
      return b.kind === "panel" && a.turnId === b.turnId && a.panelId === b.panelId;
    case "question":
      return (
        b.kind === "question" &&
        a.turnId === b.turnId &&
        a.requestId === b.requestId &&
        a.item === b.item
      );
    case "turn-footer":
      return (
        b.kind === "turn-footer" &&
        a.turnId === b.turnId &&
        a.durationMs === b.durationMs &&
        a.changeCount === b.changeCount &&
        a.announceChanges === b.announceChanges &&
        a.copyText === b.copyText &&
        a.atMs === b.atMs
      );
    case "worked-summary":
      return (
        b.kind === "worked-summary" &&
        a.turnId === b.turnId &&
        a.durationMs === b.durationMs &&
        a.atMs === b.atMs &&
        sameIdentityList(a.foldedRows, b.foldedRows)
      );
    case "bring-back":
      return (
        b.kind === "bring-back" &&
        a.turnId === b.turnId &&
        sameIdentityList(a.foldedRows, b.foldedRows)
      );
    case "error":
      return (
        b.kind === "error" &&
        a.turnId === b.turnId &&
        a.message === b.message &&
        a.code === b.code &&
        a.willRetry === b.willRetry &&
        a.title === b.title &&
        a.fingerprint === b.fingerprint &&
        a.repeats === b.repeats
      );
  }
}
