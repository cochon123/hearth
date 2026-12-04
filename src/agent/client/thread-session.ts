import type {
  AgentCommand,
  AgentEvent,
  AgentSettings,
  ThreadId,
  TurnId,
  TurnStatus,
  UserInputPart,
} from "@/agent/contracts";
import { newTurnId } from "@/agent/ids";
import { noteWorkingCheck } from "./working-check";
import { ThreadProjector, type ThreadView } from "@/editor/chat/timeline/project";
import { mergeToolCallItems } from "@/editor/chat/timeline/tool-label";
import type { AgentClient } from "./agent-client";
import { AGENT_FIRST_RESPONSE_TIMEOUT_MS } from "./constants";
import {
  olderThreadWindow,
  initialThreadWindow,
  type ThreadLogStore,
} from "./thread-log";
import { isThreadChromeEvent, nextHostThreadCommand, providerThreadOf, settingsForConversation, type ThreadIndexEntry } from "./thread-index";

interface ThreadSessionOptions {
  threadId: ThreadId;
  ownerId?: string;
  client: AgentClient;
  log: ThreadLogStore;
  getSettings: () => AgentSettings;
  getDeveloperInstructions: () => string;
  getHouseContext: () => string;
  getModelId?: () => string;
  onTurnInput?: (turnId: TurnId, input: UserInputPart[]) => void;
  onTurnInputCancelled?: (turnId: TurnId) => void;
  onTurnStarted?: (turnId: TurnId, label: string, modelId?: string) => void;
  /** Awaited after the conversation is ready and before the host is asked to start the turn: where the turn's branch is made in the house service, which must have it before the AI's first action. */
  beforeTurnStart?: (turnId: TurnId, label: string, modelId: string | undefined, input: UserInputPart[]) => Promise<void>;
  /** `status` is how the turn ended; "failed" where it never ran (it was abandoned before the host had it). */
  onTurnCompleted?: (turnId: TurnId, status?: import("@/agent/contracts").TurnStatus, abandoned?: boolean) => void;
  onRevert?: (turnId: TurnId) => void;
  canReceiveEvent?: (event: AgentEvent) => boolean;
  responseTimeoutMs?: number;
}

interface ThreadSessionState {
  threadId: ThreadId;
  events: AgentEvent[];
  view: ThreadView;
  hasEarlier: boolean;
  stopping: boolean;
}

function labelFromInput(input: UserInputPart[]): string {
  const text = input.find((part) => part.type === "text")?.text.trim();
  if (!text) return "Hearth";
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
}

export class ThreadSession {
  private readonly opts: ThreadSessionOptions;
  private allEvents: AgentEvent[] = [];
  private startIndex = 0;
  private hasEarlier = false;
  private boundGeneration = -1;
  private bound = new Set<ThreadId>();
  private pendingLabel = "Hearth";
  private pendingModelByTurn = new Map<TurnId, string>();
  private lastInput: UserInputPart[] = [];
  private listeners = new Set<() => void>();
  private metaListeners = new Set<() => void>();
  private projector = new ThreadProjector();
  private viewDirty = true;
  private mergeIndex = createMergeIndex([]);
  private cachedWindow: AgentEvent[] = this.allEvents;
  private cachedWindowStart = 0;
  private cachedWindowSource: AgentEvent[] | null = null;
  private cachedView: ThreadView | null = null;
  private responseListeners = new Map<TurnId, () => void>();
  private responseTimers = new Map<TurnId, ReturnType<typeof setTimeout>>();
  private pendingTurns = new Set<TurnId>();
  private sentTurns = new Set<TurnId>();
  private cancelledTurns = new Set<TurnId>();
  /** Steering this window sent, until its pass ends; and messages to send once a pass ends. */
  private readonly sentSteers = new Map<string, { turnId?: TurnId; input: UserInputPart[]; atMs: number }>();
  private readonly heldSteers = new Map<TurnId, UserInputPart[]>();
  /** Turns the person stopped: nothing held for them is sent afterwards. */
  private readonly stoppedTurns = new Set<TurnId>();
  private hydrated = false;
  private readonly reconciledTurns = new Set<TurnId>();
  private stoppingTurnId: TurnId | null = null;
  private logCursor = 0;
  private liveCursor = 0;
  private hydration: Promise<void> | null = null;

  constructor(opts: ThreadSessionOptions) {
    this.opts = opts;
    this.activateLogOwner();
  }

  activateLogOwner(): void {
    this.opts.client.setThreadLog?.(this.opts.threadId, this.opts.log);
    this.opts.client.activateThreadLog?.(this.opts.threadId);
  }

  setEventFilter(filter: ((event: AgentEvent) => boolean) | undefined): void {
    this.opts.canReceiveEvent = filter;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeMeta(listener: () => void): () => void {
    this.metaListeners.add(listener);
    return () => this.metaListeners.delete(listener);
  }

  state(): ThreadSessionState {
    const events = this.windowedEvents();
    if (this.viewDirty || !this.cachedView) {
      this.cachedView = this.projector.project(events);
      this.viewDirty = false;
    }
    return {
      threadId: this.opts.threadId,
      events,
      view: this.cachedView,
      hasEarlier: this.hasEarlier,
      stopping: this.stoppingTurnId !== null,
    };
  }

  async hydrate(): Promise<void> {
    if (this.hydration) return this.hydration;
    // The saved conversation shows at once. What the host did while this window was away arrives after it, through the same events
    // as everything else, and a turn is judged lost only once the journal has said how it went (`reconcileAfterCatchUp`).
    const pending = this.refreshFromLog();
    this.hydration = pending;
    try {
      await pending;
    } finally {
      if (this.hydration === pending) this.hydration = null;
    }
  }

  async loadEarlier(): Promise<void> {
    if (!this.hasEarlier) return;
    const window = olderThreadWindow(this.allEvents, this.startIndex);
    this.startIndex = window.startIndex;
    this.hasEarlier = window.hasEarlier;
    this.invalidateWindow();
    this.emit("all");
  }

  pushEvent(event: AgentEvent): void {
    if ("threadId" in event && event.threadId && event.threadId !== this.opts.threadId) return;
    if (this.opts.canReceiveEvent && !this.opts.canReceiveEvent(event)) return;
    if (event.type === "host.ready" || event.type === "host.auth.changed" || event.type === "host.login.pending") {
      if (event.type === "host.ready") this.reconcileAfterCatchUp();
      return;
    }
    this.noteTurnResponse(event);
    noteWorkingCheck(event);
    this.allEvents = mergeEvents(this.allEvents, [event], this.mergeIndex, {
      // A delayed stream fragment must not append onto text that the agent
      // has already completed. A fresh item.started event opens a new cycle.
      dropCompletedDeltas: true,
    });
    const liveCursor = this.opts.client.eventCursor?.();
    if (typeof liveCursor === "number") this.liveCursor = liveCursor;
    this.viewDirty = true;
    if (event.type === "turn.started") {
      const ownerId = this.pendingModelByTurn.get(event.turnId) ?? event.houseId ?? this.opts.ownerId ?? this.opts.getModelId?.();
      this.pendingModelByTurn.delete(event.turnId);
      this.opts.onTurnStarted?.(event.turnId, this.pendingLabel, ownerId);
    }
    if (event.type === "error" && event.code === "steerMissed" && event.steerId) this.steerMissed(event.steerId);
    if (event.type === "turn.completed") {
      this.sendHeldSteers(event.turnId, event.status);
      if (this.stoppingTurnId === event.turnId) this.stoppingTurnId = null;
      this.pendingTurns.delete(event.turnId);
      if (this.sentTurns.delete(event.turnId)) this.cancelledTurns.delete(event.turnId);
      this.pendingModelByTurn.delete(event.turnId);
      this.opts.onTurnCompleted?.(event.turnId, event.status);
    }
    this.emit(isThreadChromeEvent(event) ? "all" : "stream");
  }

  async send(
    input: UserInputPart[],
    turnId: TurnId = newTurnId(),
    rollbackTurnIds?: TurnId[],
  ): Promise<TurnId> {
    this.pendingLabel = labelFromInput(input);
    this.lastInput = input;
    // Capture the owning house before the first await. The person can switch
    // houses while the provider thread is being prepared; this turn must keep
    // the context it was started with.
    const houseContext = this.opts.getHouseContext();
    const ownerId = this.opts.getModelId?.();
    this.pendingTurns.add(turnId);
    if (ownerId) this.pendingModelByTurn.set(turnId, ownerId);
    // Stamp the editor before any await so a project switch cannot lose the owner.
    this.opts.onTurnStarted?.(turnId, this.pendingLabel, ownerId);
    this.armResponseTimeout(turnId);
    if (this.opts.client.isForgotten(this.opts.threadId)) {
      this.pendingTurns.delete(turnId);
      this.pendingModelByTurn.delete(turnId);
      this.opts.onTurnCompleted?.(turnId, "failed");
      return turnId;
    }
    this.opts.onTurnInput?.(turnId, input);
    try {
      const hostThreadReady = await this.ensureHostThread();
      if (!hostThreadReady) {
        this.abandonPendingTurn(turnId);
        return turnId;
      }
      await this.opts.beforeTurnStart?.(turnId, this.pendingLabel, ownerId, input);
      if (this.cancelledTurns.has(turnId) || this.opts.client.isForgotten(this.opts.threadId)) {
        this.abandonPendingTurn(turnId);
        return turnId;
      }
      const settings = settingsForConversation(this.opts.getSettings(), this.entryFromEvents());
      const command: AgentCommand = {
        type: "turn.start",
        threadId: this.opts.threadId,
        turnId,
        input,
        houseContext,
        houseId: ownerId,
        settings,
        ...(rollbackTurnIds?.length ? { rollbackTurnIds } : {}),
      };
      const sent = await this.opts.client.sendWhenReady(
        command,
        undefined,
        () => !this.cancelledTurns.has(turnId) && !this.opts.client.isForgotten(this.opts.threadId),
      );
      if (sent) this.sentTurns.add(turnId);
      else this.abandonPendingTurn(turnId);
    } catch (error) {
      this.abandonPendingTurn(turnId);
      throw error;
    }
    return turnId;
  }

  private abandonPendingTurn(turnId: TurnId): void {
    this.pendingTurns.delete(turnId);
    if (this.stoppingTurnId === turnId) {
      this.stoppingTurnId = null;
      this.emit("all");
    }
    this.pendingModelByTurn.delete(turnId);
    const timeout = this.responseTimers.get(turnId);
    if (timeout) clearTimeout(timeout);
    this.responseTimers.delete(turnId);
    this.cancelledTurns.delete(turnId);
    this.opts.onTurnInputCancelled?.(turnId);
    this.opts.onTurnCompleted?.(turnId, "failed", true);
  }

  async steer(input: UserInputPart[]): Promise<void> {
    const turnId = [...this.pendingTurns].at(-1) ?? this.latestOpenTurn()?.turnId;
    const steerId = `steer_${newTurnId()}`;
    // The host only answers when a message misses, which can come after the pass ends; forget old ones.
    const now = Date.now();
    for (const [id, steer] of this.sentSteers) if (now - steer.atMs > 30 * 60_000 || this.sentSteers.size > 64) this.sentSteers.delete(id);
    this.sentSteers.set(steerId, { turnId, input, atMs: now });
    const sent = await this.opts.client.sendWhenReady({
      type: "turn.steer",
      threadId: this.opts.threadId,
      ...(turnId ? { turnId } : {}),
      steerId,
      input,
    });
    if (!sent) this.steerMissed(steerId);
  }

  /** A steering message the AI never got goes out as the next message, once the pass ends. */
  private steerMissed(steerId: string): void {
    const steer = this.sentSteers.get(steerId);
    if (!steer) return;
    this.sentSteers.delete(steerId);
    if (steer.turnId && this.wasStopped(steer.turnId)) return;
    const open = this.latestOpenTurn()?.turnId;
    const turnId = steer.turnId && (steer.turnId === open || this.pendingTurns.has(steer.turnId)) ? steer.turnId : open;
    if (!turnId) {
      void this.send(steer.input).catch(() => undefined);
      return;
    }
    this.heldSteers.set(turnId, [...(this.heldSteers.get(turnId) ?? []), ...steer.input]);
  }

  private sendHeldSteers(turnId: TurnId, status: TurnStatus): void {
    const held = this.heldSteers.get(turnId);
    if (!held) return;
    this.heldSteers.delete(turnId);
    // Stop means stop, even if the pass finished on its own first.
    if (status === "interrupted" || this.wasStopped(turnId)) return;
    void this.send(held).catch(() => undefined);
  }

  private wasStopped(turnId: TurnId): boolean {
    return this.stoppedTurns.has(turnId) || this.allEvents.some((event) =>
      event.type === "turn.completed" && event.turnId === turnId && event.status === "interrupted");
  }

  async stop(): Promise<void> {
    await this.hydrate();
    const turnId = [...this.pendingTurns].at(-1) ?? this.latestOpenTurn()?.turnId;
    if (!turnId) return;
    this.clearResponseTimeout(turnId);
    this.cancelledTurns.add(turnId);
    this.stoppedTurns.add(turnId);
    if (this.stoppedTurns.size > 64) this.stoppedTurns.delete(this.stoppedTurns.values().next().value!);
    this.stoppingTurnId = turnId;
    this.emit("all");
    const sent = await this.opts.client.sendWhenReady({
      type: "turn.interrupt",
      threadId: this.opts.threadId,
      turnId,
    });
    if (!sent && this.pendingTurns.has(turnId) && !this.sentTurns.has(turnId)) {
      this.abandonPendingTurn(turnId);
    }
  }

  async answer(requestId: string, answers: Record<string, { answers: string[] }>): Promise<void> {
    await this.opts.client.sendWhenReady({
      type: "question.answer",
      requestId,
      answers,
    });
  }

  revert(turnId: TurnId): void {
    this.opts.onRevert?.(turnId);
  }

  forgetTurns(turnIds: readonly TurnId[]): TurnId[] {
    const ids = discardTurnSuffix(this.allEvents, new Set(turnIds));
    if (ids.length === 0) return [];
    const atMs = Date.now();
    for (const turnId of ids) {
      const event: AgentEvent = {
        type: "turn.discarded",
        threadId: this.opts.threadId,
        turnId,
        atMs,
      };
      this.pushEvent(event);
      this.opts.client.injectEvent(event);
    }
    return ids;
  }

  async retry(turnId?: TurnId, rollbackTurnIds?: TurnId[]): Promise<TurnId | null> {
    const parts = this.userPartsFor(turnId) ?? this.lastInput;
    if (parts.length === 0) return null;
    return this.send(parts, newTurnId(), rollbackTurnIds);
  }

  hostThreadCommand(): AgentCommand | null {
    this.refreshBound();
    return nextHostThreadCommand({
      threadId: this.opts.threadId,
      entry: this.entryFromEvents(),
      alreadyBound: this.bound.has(this.opts.threadId),
      settings: this.opts.getSettings(),
      developerInstructions: this.opts.getDeveloperInstructions(),
    });
  }

  private userPartsFor(turnId?: TurnId): UserInputPart[] | null {
    let found: UserInputPart[] | null = null;
    for (const event of this.allEvents) {
      if (event.type !== "item.started" && event.type !== "item.completed") continue;
      if (event.item.type !== "userMessage") continue;
      if (turnId && event.turnId !== turnId) continue;
      found = event.item.parts;
    }
    return found && found.length > 0 ? found : null;
  }

  private async ensureHostThread(): Promise<boolean> {
    const command = this.hostThreadCommand();
    if (!command) return true;
    const sent = await this.opts.client.sendWhenReady(command);
    if (sent) this.bound.add(this.opts.threadId);
    return sent;
  }

  private async refreshFromLog(): Promise<void> {
    const initial = !this.hydrated;
    const allLines = initial ? await this.opts.log.readAll(this.opts.threadId) : null;
    let lines = allLines;
    if (!initial) {
      if (this.opts.log.readAfter) {
        lines = await this.opts.log.readAfter(this.opts.threadId, this.logCursor);
      } else {
        const all = await this.opts.log.readAll(this.opts.threadId);
        lines = all.filter((line, index) => (line.seq ?? index + 1) > this.logCursor);
      }
    }
    const current = this.allEvents;
    const persisted = initial ? inJournalOrder((lines ?? []).map((line) => line.event)) : current;
    const bufferedLive = initial
      ? this.opts.client.eventsFor(this.opts.threadId)
      : this.opts.client.eventsForSince?.(this.opts.threadId, this.liveCursor) ??
        this.opts.client.eventsFor(this.opts.threadId);
    const live = this.opts.canReceiveEvent
      ? bufferedLive.filter((event) => this.opts.canReceiveEvent!(event))
      : bufferedLive;
    const mergeBase = initial ? persisted : current;
    const index = initial ? createMergeIndex(persisted) : this.mergeIndex;
    const next = mergeEvents(
      mergeBase,
      [...(initial ? current : (lines ?? []).map((line) => line.event)), ...live],
      index,
      // Persisted completions are authoritative over buffered deltas. This
      // also handles the small window between a log append and its live event.
      { dropCompletedDeltas: true },
    );
    const changed = next !== current || live.length > 0;
    this.allEvents = next;
    this.mergeIndex = createMergeIndex(next);
    const lastLine = (allLines ?? lines ?? []).at(-1);
    if (lastLine) this.logCursor = lastLine.seq ?? this.logCursor + (lines?.length ?? 0);
    else if (initial) this.logCursor = 0;
    const liveCursor = this.opts.client.eventCursor?.();
    if (typeof liveCursor === "number") this.liveCursor = liveCursor;
    this.hydrated = true;
    this.reconcileAfterCatchUp();
    const openTurn = this.latestOpenTurn();
    if (openTurn) this.opts.onTurnStarted?.(openTurn.turnId, "Hearth", openTurn.houseId ?? this.opts.ownerId ?? this.opts.getModelId?.());
    if (!changed && !initial) return;
    const window = initialThreadWindow(this.allEvents);
    this.startIndex = window.startIndex;
    this.hasEarlier = window.hasEarlier;
    this.invalidateWindow();
    this.emit("all");
  }

  private armResponseTimeout(turnId: TurnId): void {
    this.clearResponseTimeout(turnId);
    const timeoutMs = this.opts.responseTimeoutMs ?? AGENT_FIRST_RESPONSE_TIMEOUT_MS;
    if (timeoutMs <= 0) return;
    const timer = setTimeout(() => {
      this.clearResponseTimeout(turnId);
      this.cancelledTurns.add(turnId);
      const event: AgentEvent = {
        type: "turn.completed",
        threadId: this.opts.threadId,
        turnId,
        status: "failed",
        durationMs: timeoutMs,
        error: {
          message: "Hearth did not receive a response after 30 seconds.",
          code: "timeout",
        },
      };
      // Settle this session immediately; injecting also persists and shares the
      // result with the rest of the studio through the normal event path.
      this.pushEvent(event);
      this.opts.client.injectEvent(event);
      void this.opts.client.sendWhenReady({
        type: "turn.interrupt",
        threadId: this.opts.threadId,
        turnId,
      }).catch(() => undefined);
    }, timeoutMs);
    this.responseTimers.set(turnId, timer);
    this.responseListeners.set(turnId, this.opts.client.onEvent?.((event) => {
      if ("threadId" in event && event.threadId === this.opts.threadId) this.noteTurnResponse(event);
    }) ?? (() => {}));
  }

  private noteTurnResponse(event: AgentEvent): void {
    if (!("turnId" in event) || !event.turnId) return;
    const isResponse =
      event.type === "turn.completed" ||
      (event.type === "error" && !event.willRetry) ||
      event.type === "turn.plan" ||
      event.type === "item.delta" ||
      event.type === "tool.call" ||
      event.type === "question.asked" ||
      event.type === "usage" ||
      ((event.type === "item.started" || event.type === "item.completed") &&
        event.item.type !== "userMessage");
    if (isResponse) this.clearResponseTimeout(event.turnId);
  }

  private clearResponseTimeout(turnId: TurnId): void {
    const timer = this.responseTimers.get(turnId);
    this.responseListeners.get(turnId)?.();
    this.responseListeners.delete(turnId);
    if (!timer) return;
    clearTimeout(timer);
    this.responseTimers.delete(turnId);
  }

  private latestOpenTurn(): Extract<AgentEvent, { type: "turn.started" }> | undefined {
    const completed = new Set<TurnId>();
    for (let index = this.allEvents.length - 1; index >= 0; index -= 1) {
      const event = this.allEvents[index]!;
      if (event.type === "turn.completed" || event.type === "turn.discarded") completed.add(event.turnId);
      if (event.type === "turn.started" && !completed.has(event.turnId)) return event;
    }
    return undefined;
  }

  /** A turn is judged lost only after the journal has told this window how it went. */
  private reconcileAfterCatchUp(): void {
    const caughtUp = this.opts.client.catchUp?.(this.opts.threadId);
    if (!caughtUp) {
      this.reconcileOrphanedTurn();
      return;
    }
    void caughtUp.then(() => this.reconcileOrphanedTurn());
  }

  private reconcileOrphanedTurn(): void {
    if (!this.hydrated) return;
    const turn = this.latestOpenTurn();
    if (!turn || this.pendingTurns.has(turn.turnId) || this.reconciledTurns.has(turn.turnId)) return;
    const { hostActiveTurn, hostActiveTurns, hostSnapshotAtMs } = this.opts.client.snapshot();
    if (hostSnapshotAtMs === undefined || turn.atMs > hostSnapshotAtMs) return;
    if ((hostActiveTurns ?? (hostActiveTurn ? [hostActiveTurn] : [])).some((active) => active.threadId === turn.threadId && active.turnId === turn.turnId)) return;
    this.reconciledTurns.add(turn.turnId);
    const event: AgentEvent = {
      type: "turn.completed",
      threadId: turn.threadId,
      turnId: turn.turnId,
      status: "failed",
      durationMs:
        turn.atMs >= 1_000_000_000_000 && hostSnapshotAtMs >= turn.atMs
          ? hostSnapshotAtMs - turn.atMs
          : 0,
      error: { message: "This design pass lost its connection. You can try again.", code: "network" },
    };
    this.pushEvent(event);
    this.opts.client.injectEvent(event);
  }

  private entryFromEvents(): ThreadIndexEntry | undefined {
    let providerThread: ThreadIndexEntry["providerThread"] = null;
    // the AI the conversation was started with, as `thread.started` said it (what a message in it goes with, and what it is resumed with)
    let model: string | undefined;
    let effort: string | undefined;
    let title = "";
    let createdAt = 0;
    let updatedAt = 0;
    let lastStatus: ThreadIndexEntry["lastStatus"] = "idle";
    let turnCount = 0;
    const discardedTurnIds: string[] = [];
    const discarded = new Set<string>();
    for (const event of this.allEvents) {
      if (event.type === "thread.started") {
        providerThread = providerThreadOf(event);
        model = event.model;
        effort = event.effort;
        createdAt = createdAt || Date.now();
      }
      if (event.type === "thread.title") title = event.title;
      if (event.type === "turn.started") {
        turnCount += 1;
        lastStatus = "inProgress";
      }
      if (event.type === "turn.completed") lastStatus = event.status;
      if (event.type === "turn.discarded") {
        if (!discarded.has(event.turnId)) {
          discarded.add(event.turnId);
          discardedTurnIds.push(event.turnId);
          turnCount = Math.max(0, turnCount - 1);
          lastStatus = turnCount === 0 ? "idle" : "completed";
        }
      }
      updatedAt = "atMs" in event && typeof event.atMs === "number" ? event.atMs : updatedAt;
    }
    if (!providerThread && turnCount === 0 && !title) return undefined;
    return {
      threadId: this.opts.threadId,
      providerThread,
      ...(model ? { model, ...(effort ? { effort } : {}) } : {}),
      title,
      createdAt,
      updatedAt,
      lastStatus,
      turnCount,
      discardedTurnIds,
    };
  }

  private refreshBound(): void {
    const generation = this.opts.client.snapshot().generation;
    if (generation === this.boundGeneration) return;
    this.bound.clear();
    this.boundGeneration = generation;
  }

  private windowedEvents(): AgentEvent[] {
    if (this.cachedWindowSource === this.allEvents && this.cachedWindowStart === this.startIndex) {
      return this.cachedWindow;
    }
    this.cachedWindow = this.startIndex === 0 ? this.allEvents : this.allEvents.slice(this.startIndex);
    this.cachedWindowSource = this.allEvents;
    this.cachedWindowStart = this.startIndex;
    return this.cachedWindow;
  }

  private invalidateWindow(): void {
    this.cachedWindowSource = null;
    this.viewDirty = true;
  }

  private emit(kind: "all" | "stream"): void {
    for (const listener of this.listeners) listener();
    if (kind === "all") {
      for (const listener of this.metaListeners) listener();
    }
  }
}

export function discardTurnSuffix(
  events: readonly AgentEvent[],
  revertedIds: ReadonlySet<string>,
): TurnId[] {
  if (revertedIds.size === 0) return [];
  const started: TurnId[] = [];
  const discarded = new Set<string>();
  for (const event of events) {
    if (event.type === "turn.started") started.push(event.turnId);
    if (event.type === "turn.discarded") discarded.add(event.turnId);
  }
  const live = started.filter((turnId) => !discarded.has(turnId));
  let start = -1;
  for (let index = 0; index < live.length; index += 1) {
    if (revertedIds.has(live[index]!)) {
      start = index;
      break;
    }
  }
  if (start < 0) return [];
  return live.slice(start);
}

/**
 * A saved conversation in the order of the host's journal, each place in it once. The desktop app used to write a pass's answers and its end
 * beside the window's own rows, often ahead of them, and a pass whose start is read after its end is shown as still at work. The window's own
 * rows (they have no place in the journal) stay where they are.
 */
export function inJournalOrder(events: AgentEvent[]): AgentEvent[] {
  const epochs = new Map<string, number>();
  const places = new Set<string>();
  const out: AgentEvent[] = [];
  const slots: number[] = [];
  const journaled: AgentEvent[] = [];
  const rank = (event: AgentEvent) => epochs.get(event.journalEpoch ?? "")!;
  let changed = false;
  for (const event of events) {
    if (event.journalSeq === undefined) {
      out.push(event);
      continue;
    }
    const epoch = event.journalEpoch ?? "";
    if (!epochs.has(epoch)) epochs.set(epoch, epochs.size);
    const place = `${epoch}\u0000${event.journalSeq}`;
    if (places.has(place)) {
      changed = true;
      continue;
    }
    places.add(place);
    const previous = journaled.at(-1);
    if (previous && (rank(previous) > rank(event) || (rank(previous) === rank(event) && previous.journalSeq! > event.journalSeq))) changed = true;
    slots.push(out.length);
    out.push(event);
    journaled.push(event);
  }
  if (!changed) return events;
  journaled.sort((a, b) => rank(a) - rank(b) || a.journalSeq! - b.journalSeq!);
  slots.forEach((slot, index) => {
    out[slot] = journaled[index]!;
  });
  return out;
}

interface EventMergeIndex {
  seen: Set<string>;
  completedAt: Map<string, number>;
}

export function createMergeIndex(events: AgentEvent[]): EventMergeIndex {
  const seen = new Set<string>();
  const completedAt = new Map<string, number>();
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i]!;
    seen.add(eventKey(event));
    if (event.type === "item.started") completedAt.delete(itemStreamKey(event.turnId, event.item.id));
    if (event.type === "item.completed") completedAt.set(itemStreamKey(event.turnId, event.item.id), i);
  }
  return { seen, completedAt };
}

export function mergeEvents(
  base: AgentEvent[],
  extra: AgentEvent[],
  index: EventMergeIndex = createMergeIndex(base),
  opts?: { dropCompletedDeltas?: boolean },
): AgentEvent[] {
  if (extra.length === 0) return base;
  let next = base;
  let copied = false;
  const ensureCopy = () => {
    if (!copied) {
      next = base.slice();
      copied = true;
    }
  };

  for (const event of extra) {
    if (event.type === "item.delta") {
      // A completed item already carries the full text. A delayed fragment
      // would append that text again, so ignore it until a new item.started
      // opens another stream cycle for this item id.
      if (opts?.dropCompletedDeltas && index.completedAt.has(itemStreamKey(event.turnId, event.itemId))) continue;
      const last = next.at(-1);
      if (
        last?.type === "item.delta" &&
        last.itemId === event.itemId &&
        last.stream === event.stream &&
        last.threadId === event.threadId &&
        last.turnId === event.turnId
      ) {
        next[next.length - 1] = { ...last, delta: `${last.delta}${event.delta}` };
        continue;
      }
      ensureCopy();
      next.push(event);
      index.seen.add(eventKey(event));
      continue;
    }

    const key = eventKey(event);
    if (event.type === "item.completed" && event.item.type === "toolCall") {
      // Tool updates merge into the existing row so a local failure label
      // survives a later host overwrite of the same call.
      const completedIndex = index.completedAt.get(itemStreamKey(event.turnId, event.item.id));
      if (completedIndex != null) {
        ensureCopy();
        next[completedIndex] = mergeCompletedEvent(next[completedIndex]!, event);
        continue;
      }
    }
    if (index.seen.has(key)) continue;
    index.seen.add(key);
    if (event.type === "item.started") index.completedAt.delete(itemStreamKey(event.turnId, event.item.id));
    ensureCopy();
    next.push(event);
    if (event.type === "item.completed") {
      index.completedAt.set(itemStreamKey(event.turnId, event.item.id), next.length - 1);
    }
  }
  return next;
}

function itemStreamKey(turnId: string, itemId: string): string {
  return `${turnId}\u0000${itemId}`;
}

function mergeCompletedEvent(existing: AgentEvent, incoming: AgentEvent): AgentEvent {
  if (existing.type !== "item.completed" || incoming.type !== "item.completed") return incoming;
  if (existing.item.type !== "toolCall" || incoming.item.type !== "toolCall") return incoming;
  return { ...incoming, item: mergeToolCallItems(existing.item, incoming.item) };
}

function eventKey(event: AgentEvent): string {
  if (event.type === "item.completed" || event.type === "item.started") {
    // Assistant text may be re-emitted on a reused id (commentary, then the
    // final answer). Key those by content so a new message appends to the
    // history instead of collapsing onto the first one. Tool calls keep the
    // bare id key so updates still merge into one row.
    if (event.item.type === "agentMessage") {
      const startAt = event.type === "item.started" ? `:${event.atMs}` : "";
      return `${event.type}:${event.turnId}:${event.item.id}:${event.item.phase ?? ""}:${event.item.text.length}:${hashText(event.item.text)}${startAt}`;
    }
    return `${event.type}:${event.item.id}`;
  }
  if (event.type === "turn.started" || event.type === "turn.completed" || event.type === "turn.discarded") {
    return `${event.type}:${event.turnId}`;
  }
  if (event.type === "item.delta") {
    return `${event.type}:${event.itemId}:${event.stream}`;
  }
  if (event.type === "tool.call") return `tool.call:${event.callId}`;
  if (event.type === "thread.started") return `thread.started:${event.threadId}:${providerThreadOf(event)?.id ?? ""}`;
  if ("atMs" in event) return `${event.type}:${"threadId" in event ? event.threadId : ""}:${event.atMs}`;
  return `${event.type}:${JSON.stringify(event)}`;
}

/** Small non-crypto hash so equal texts dedup and new texts diverge. */
function hashText(text: string): string {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  }
  return (hash >>> 0).toString(36);
}
