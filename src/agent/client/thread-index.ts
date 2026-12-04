import { isProviderId } from "@hearth/ai-loop";
import type { AgentCommand, AgentEvent, AgentSettings, ProviderRef, ThreadId, TurnStatus } from "@/agent/contracts";
import { studioProviderOfModel } from "@/agent/providers";

/**
 * The provider's handle on a conversation, from a saved row or event. What was saved before the contract named no provider
 * says `codexThreadId` and no `providerThread`: a `hearth:<provider>:<id>` value was a partner's handle (an AI other than
 * Codex), and any other non-empty value was Codex's. A row that says `providerThread` at all, `null` included, says what it
 * means: a copied house's conversation is saved with `null` so that it does not resume the original's.
 */
export function providerThreadOf(row: { providerThread?: ProviderRef | null; codexThreadId?: unknown } | null | undefined): ProviderRef | null {
  if (!row) return null;
  if (row.providerThread !== undefined) return row.providerThread;
  const legacy = typeof row.codexThreadId === "string" ? row.codexThreadId.trim() : "";
  if (!legacy) return null;
  const partner = /^hearth:([^:]+):([\s\S]+)$/.exec(legacy);
  if (partner && isProviderId(partner[1])) return { provider: partner[1], id: partner[2]! };
  return { provider: "codex", id: legacy };
}

export interface ThreadIndexEntry {
  threadId: ThreadId;
  /** The provider's own handle on this conversation, kept to resume it; null until a session exists. */
  providerThread: ProviderRef | null;
  model?: string;
  effort?: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  lastStatus: TurnStatus | "idle";
  /** Timestamp of the latest failed turn/error, used to clear its sidebar alert once viewed. */
  errorAt?: number;
  turnCount: number;
  /** Turn ids already dropped from the count, so a second discard is a no-op. */
  discardedTurnIds: string[];
  projectId?: string;
  projectName?: string;
  /** Entry dir holding the log (desktop). Used to target deletes precisely. */
  projectPath?: string;
}

export function emptyThreadEntry(
  threadId: ThreadId,
  atMs = Date.now(),
  project?: { projectId: string; projectName: string },
): ThreadIndexEntry {
  return {
    threadId,
    providerThread: null,
    title: "",
    createdAt: atMs,
    updatedAt: atMs,
    lastStatus: "idle",
    turnCount: 0,
    discardedTurnIds: [],
    projectId: project?.projectId,
    projectName: project?.projectName,
  };
}

export function sameIndexThread(
  entry: Pick<ThreadIndexEntry, "threadId" | "projectId">,
  threadId: ThreadId,
  projectId?: string,
): boolean {
  if (entry.threadId !== threadId) return false;
  if (!projectId || !entry.projectId) return true;
  return entry.projectId === projectId;
}

export function upsertThreadEntry(
  entries: ThreadIndexEntry[],
  next: ThreadIndexEntry,
): ThreadIndexEntry[] {
  const index = entries.findIndex((entry) =>
    sameIndexThread(entry, next.threadId, next.projectId),
  );
  if (index < 0) return [...entries, next];
  const copy = entries.slice();
  copy[index] = next;
  return copy;
}

export function findThreadEntry(
  entries: ThreadIndexEntry[],
  threadId: ThreadId,
  projectId?: string,
): ThreadIndexEntry | undefined {
  return entries.find((entry) => sameIndexThread(entry, threadId, projectId));
}

/** A conversation has started once a session exists or a turn has been sent. */
export function threadDiscussionStarted(
  entry: (Pick<ThreadIndexEntry, "turnCount"> & { providerThread?: ProviderRef | null; codexThreadId?: unknown }) | null | undefined,
): boolean {
  if (!entry) return false;
  return entry.turnCount > 0 || Boolean(providerThreadOf(entry)?.id.trim());
}

/** Title, turn boundaries, and failures — not token deltas. */
export function isThreadIndexEvent(event: AgentEvent): boolean {
  switch (event.type) {
    case "thread.started":
    case "thread.title":
    case "turn.started":
    case "turn.completed":
    case "turn.discarded":
    case "error":
      return true;
    default:
      return false;
  }
}

/** Sidebar / running / questions — not token deltas or per-item streams. */
export function isThreadChromeEvent(event: AgentEvent): boolean {
  switch (event.type) {
    case "thread.started":
    case "thread.title":
    case "turn.started":
    case "turn.completed":
    case "turn.discarded":
    case "question.asked":
    case "error":
      return true;
    default:
      return false;
  }
}

export function applyIndexEvent(
  entries: ThreadIndexEntry[],
  event: AgentEvent,
  atMs = Date.now(),
  projectId?: string,
): ThreadIndexEntry[] {
  const threadId = "threadId" in event ? event.threadId : undefined;
  if (!threadId) return entries;
  if (!isThreadIndexEvent(event)) return entries;
  const current =
    findThreadEntry(entries, threadId, projectId) ??
    emptyThreadEntry(
      threadId,
      atMs,
      projectId ? { projectId, projectName: "" } : undefined,
    );
  const next: ThreadIndexEntry = {
    ...current,
    updatedAt: atMs,
    projectId: current.projectId || projectId,
    projectName: current.projectName,
    // Older indexes only recorded lastStatus. Preserve a stable failure time
    // before any later title or turn event advances updatedAt.
    ...(current.lastStatus === "failed" && current.errorAt === undefined
      ? { errorAt: current.updatedAt }
      : {}),
  };

  switch (event.type) {
    case "thread.started":
      next.providerThread = providerThreadOf(event);
      next.model = event.model;
      next.effort = event.effort;
      if (!next.title) next.title = "";
      break;
    case "thread.title":
      next.title = event.title;
      break;
    case "turn.started":
      next.lastStatus = "inProgress";
      next.turnCount = current.turnCount + 1;
      break;
    case "turn.completed":
      next.lastStatus = event.status;
      if (event.status === "failed") next.errorAt = atMs;
      break;
    case "turn.discarded": {
      const seen = current.discardedTurnIds ?? [];
      if (seen.includes(event.turnId)) return entries;
      next.discardedTurnIds = [...seen, event.turnId];
      next.turnCount = Math.max(0, current.turnCount - 1);
      next.lastStatus = next.turnCount === 0 ? "idle" : "completed";
      break;
    }
    case "error":
      if (event.threadId) {
        next.lastStatus = "failed";
        next.errorAt = atMs;
      }
      break;
    default:
      return entries;
  }

  if (shallowSame(current, next)) return entries;
  return upsertThreadEntry(entries, next);
}

/**
 * The settings a message in a conversation is sent with. A conversation stays with the AI it was started with: where the person's current default (what is picked for new conversations) is another provider's,
 * the message goes with the conversation's own provider, model and effort, as its index entry has them, and never with the default's.
 */
export function settingsForConversation(selected: AgentSettings, entry: ThreadIndexEntry | undefined): AgentSettings {
  const own = entry?.model?.trim();
  if (!own) return selected;
  const provider = providerThreadOf(entry)?.provider ?? studioProviderOfModel(own);
  if (studioProviderOfModel(selected.model) === provider) return selected;
  return { ...selected, model: own, effort: entry?.effort || selected.effort };
}

export function nextHostThreadCommand(input: {
  threadId: ThreadId;
  entry: ThreadIndexEntry | undefined;
  alreadyBound: boolean;
  settings: AgentSettings;
  developerInstructions: string;
}): AgentCommand | null {
  if (input.alreadyBound) return null;
  const providerThread = providerThreadOf(input.entry);
  if (providerThread?.id.trim()) {
    const settings = input.entry?.model
      ? {
          ...input.settings,
          model: input.entry.model,
          effort: input.entry.effort || input.settings.effort,
        }
      : input.settings;
    return {
      type: "thread.resume",
      threadId: input.threadId,
      providerThread,
      settings,
      developerInstructions: input.developerInstructions,
    };
  }
  return {
    type: "thread.start",
    threadId: input.threadId,
    settings: input.settings,
    developerInstructions: input.developerInstructions,
  };
}

function sameIds(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) return false;
  return left.every((id, index) => id === right[index]);
}

function shallowSame(a: ThreadIndexEntry, b: ThreadIndexEntry): boolean {
  return (
    a.threadId === b.threadId &&
    providerThreadOf(a)?.provider === providerThreadOf(b)?.provider &&
    providerThreadOf(a)?.id === providerThreadOf(b)?.id &&
    a.title === b.title &&
    a.createdAt === b.createdAt &&
    a.updatedAt === b.updatedAt &&
    a.lastStatus === b.lastStatus &&
    a.turnCount === b.turnCount &&
    a.projectId === b.projectId &&
    a.projectName === b.projectName &&
    a.projectPath === b.projectPath &&
    sameIds(a.discardedTurnIds, b.discardedTurnIds)
  );
}
