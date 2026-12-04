/**
 * The loop around the providers: what is the same for every turn whatever the provider behind it. Moved out of
 * `src/agent/host/agent-host.ts` (where it sat mixed into Codex's own handling) with its behaviour unchanged:
 *
 *  - one turn at a time per conversation, and per house: a second `turn.start` is refused in words;
 *  - a `turn.start` that arrives twice runs once, and one that arrives after its stop is dropped;
 *  - a stop that arrives before its turn (the window sent the prompt and the stop in a breath) is remembered, and the late start is dropped;
 *  - the house a turn works on is put on its `turn.started` and its `tool.call`s;
 *  - every event of a conversation is written, in order, to the journal;
 *  - a house tool's request waits for the window's answer, for a bounded time, unless a `HouseToolRunner` (the house service, where the host has one) runs it where the house is kept.
 *
 * The providers are adapters, asked in order until one takes the command.
 */
import type { AgentCommand, AgentEvent, ToolResult, TurnStatus } from "./contract";
import type { CallId, ThreadId, TurnId } from "./ids";
import type { ActiveTurn, ProviderAdapter, TurnControl } from "./adapter";
import { Journal, openTurnIds, type JournalCursor, type JournalEntry, type JournalPage } from "./journal";

/** How long a house tool waits for the window before the AI is told the window did not answer. */
export const DEFAULT_TOOL_TIMEOUT_MS = 90_000;
const PRE_CANCELLED_LIMIT = 512;

interface PendingTool {
  event?: Extract<AgentEvent, { type: "tool.call" }>;
  resolve: (result: ToolResult) => void;
}

/**
 * Where the house is kept, running the house's tools for the turns it holds: the host sends a tool call there instead of to the window, and tells it when the turn is over. The loop does not know what a
 * house is; it asks, and a call that is not the runner's (`run` answers null) goes to the window as it always did.
 */
export interface HouseTurnControl {
  start(command: Extract<AgentCommand, { type: "turn.start" }>): Promise<void>;
  stop(thread: ThreadId, turn: TurnId): Promise<boolean>;
  say(thread: ThreadId, turn: TurnId, text: string): void;
}

export interface HouseToolRunner {
  /** The house service must have opened this turn on its own house before the provider starts it. */
  admits?(turn: TurnId, house: string | undefined): boolean;
  /** The provider settings and conversation needed to continue a request the service holds. */
  bind?(command: Extract<AgentCommand, { type: "turn.start" }>, control: HouseTurnControl): void;
  /**
   * Run this call, or null where its turn is not one the runner holds. The event's `houseId` is the house the turn was stamped with. `signal` is aborted when the loop gives up on the call (the time
   * allowed ran out and the AI was told so): the runner must then undo what the call did and do nothing more of it, so that nothing the AI was told did not happen stays on the house.
   */
  run(event: Extract<AgentEvent, { type: "tool.call" }>, signal: AbortSignal): Promise<ToolResult> | null;
  /**
   * The host has accepted a turn on this house and it is beginning. Whatever else the runner still holds for the house is dead (the host runs one turn on a house at a time): it is set aside, and the answer
   * is what the person is told in the chat about it (null where nothing was set aside).
   */
  started?(turnId: TurnId, houseId: string | undefined): string | null;
  /** The turn is over (the host calls this before it tells anyone). Synchronous: what the turn did is on the house, or thrown away, by the time a window hears the turn ended. */
  ended(turnId: TurnId, status: TurnStatus): void;
}

export interface SupervisorOptions {
  adapters?: ProviderAdapter[];
  /** Runs the house's tools where the house is kept. */
  houseTools?: HouseToolRunner;
  journal?: Journal;
  /** Every event, after it has been journaled; `entry` is null for an event that is live-only. */
  onEvent?: (event: AgentEvent, entry: JournalEntry | null) => void;
  toolTimeoutMs?: number;
}

export class TurnSupervisor implements TurnControl {
  readonly journal: Journal;
  readonly adapters: ProviderAdapter[];
  /** The house tool calls waiting for an answer, by call id. A window that reconnects is shown these again. */
  readonly pendingTools = new Map<CallId, PendingTool>();
  private readonly active = new Map<ThreadId, ActiveTurn>();
  private readonly starting = new Set<TurnId>();
  /** Each adapter waits until an earlier open or resume has reached it, even when a previous adapter takes time to decline. */
  private readonly opening = new Map<ThreadId, Promise<void>[]>();
  private readonly cancelled = new Set<TurnId>();
  /** Stops for turns that have not reached this host yet. */
  private readonly preCancelled = new Set<TurnId>();
  private readonly started = new Set<TurnId>();
  /** The conversations whose journal was checked for turns an earlier life of the host left open. */
  private readonly swept = new Set<ThreadId>();
  private readonly preparing = new Map<ThreadId, Promise<void>>();
  /** Events of a conversation that is being opened again, in the order they were made. */
  private readonly deferred = new Map<ThreadId, AgentEvent[]>();
  private readonly prepared = new Set<ThreadId>();
  private asideNote: { threadId: ThreadId; turnId: TurnId; text: string } | null = null;
  private readonly toolTimeoutMs: number;
  private readonly houseTools: HouseToolRunner | undefined;
  private readonly onEventHook: ((event: AgentEvent, entry: JournalEntry | null) => void) | undefined;

  constructor(options: SupervisorOptions = {}) {
    this.adapters = options.adapters ?? [];
    this.journal = options.journal ?? new Journal();
    // A conversation with a turn running stays in the journal's memory however long it has been quiet.
    this.journal.pinWhen((threadId) => this.active.has(threadId));
    this.onEventHook = options.onEvent;
    this.houseTools = options.houseTools;
    this.toolTimeoutMs = options.toolTimeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS;
  }

  // --- what an adapter is lent -------------------------------------------------------------------------------------

  emit(event: AgentEvent): void {
    if (event.type === "turn.started") {
      const active = this.active.get(event.threadId);
      this.active.set(event.threadId, { ...active, threadId: event.threadId, turnId: event.turnId });
      this.started.add(event.turnId);
      if (active?.houseId) event.houseId = active.houseId;
      // (the host has accepted the turn: the work an earlier, stopped request left unmerged on this house is set aside now, and the chat says so)
      let aside: string | null = null;
      try {
        aside = this.houseTools?.started?.(event.turnId, active?.houseId ?? event.houseId) ?? null;
      } catch {
        /* the house could not be told; the turn begins */
      }
      if (aside) this.asideNote = { threadId: event.threadId, turnId: event.turnId, text: aside };
    } else if (event.type === "turn.completed") {
      if (this.active.get(event.threadId)?.turnId === event.turnId) this.active.delete(event.threadId);
      try {
        this.houseTools?.ended(event.turnId, event.status);
      } catch {
        /* the house could not be told; the turn still ends */
      }
    } else if (event.type === "tool.call") {
      const active = this.active.get(event.threadId);
      if (active?.turnId === event.turnId && active.houseId) event.houseId = active.houseId;
    }
    this.record(event);
    const note = this.asideNote;
    if (note && event.type === "turn.started" && note.turnId === event.turnId) {
      this.asideNote = null;
      this.record({
        type: "item.completed",
        threadId: note.threadId,
        turnId: note.turnId,
        item: { type: "agentMessage", id: `aside_${note.turnId}`, text: note.text, phase: "commentary" },
        atMs: Date.now(),
      });
    }
  }

  /**
   * Write an event to the journal and send it on. A conversation the journal has let go of from memory (it was idle for long) is opened again
   * first, and its events wait for that, in order, so its numbering goes on where it was and no stored entry is lost. Everything else is at once.
   */
  private record(event: AgentEvent): void {
    const threadId = "threadId" in event && typeof event.threadId === "string" && event.threadId ? event.threadId : undefined;
    if (threadId && this.journal.persistent) {
      const waiting = this.deferred.get(threadId);
      if (waiting) {
        waiting.push(event);
        return;
      }
      if (!this.journal.resident(threadId)) {
        this.deferred.set(threadId, [event]);
        this.prepared.delete(threadId);
        void (this.readying(threadId) ?? Promise.resolve()).then(() => {
          const queued = this.deferred.get(threadId) ?? [];
          this.deferred.delete(threadId);
          for (const next of queued) this.send(next);
        });
        return;
      }
    }
    this.send(event);
  }

  private send(event: AgentEvent): void {
    const entry = this.journal.append(event);
    // The event carries its place in the journal to every window that hears it, so each can say what it has seen.
    if (entry) {
      event.journalSeq = entry.seq;
      event.journalEpoch = this.journal.epochOf((event as { threadId: ThreadId }).threadId) ?? undefined;
    }
    this.onEventHook?.(event, entry);
  }

  activeTurn(threadId: ThreadId): ActiveTurn | undefined {
    return this.active.get(threadId);
  }
  activeTurns(): ActiveTurn[] {
    return [...this.active.values()];
  }
  setActiveTurn(threadId: ThreadId, turn: ActiveTurn): void {
    this.active.set(threadId, turn);
  }
  isStarting(turnId: TurnId): boolean {
    return this.starting.has(turnId);
  }
  markStarting(turnId: TurnId): void {
    this.starting.add(turnId);
  }
  clearStarting(turnId: TurnId): void {
    this.starting.delete(turnId);
  }
  isCancelled(turnId: TurnId): boolean {
    return this.cancelled.has(turnId);
  }
  markCancelled(turnId: TurnId): void {
    this.cancelled.add(turnId);
  }
  clearCancelled(turnId: TurnId): void {
    this.cancelled.delete(turnId);
  }
  hasStarted(turnId: TurnId): boolean {
    return this.started.has(turnId);
  }
  isPreCancelled(turnId: TurnId): boolean {
    return this.preCancelled.has(turnId);
  }

  requestTool(event: Extract<AgentEvent, { type: "tool.call" }>): Promise<ToolResult> {
    const local = this.runHere(event);
    if (local) return local;
    if (this.houseTools) return Promise.resolve({ ok: false, text: "This design pass is not available on that house." });
    const result = new Promise<ToolResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingTools.delete(event.callId);
        resolve({ ok: false, text: "Hearth did not answer in time" });
      }, this.toolTimeoutMs);
      this.pendingTools.set(event.callId, {
        event,
        resolve: (answer) => {
          clearTimeout(timer);
          resolve(answer);
        },
      });
    });
    this.emit(event);
    return result;
  }

  /** A call the house service runs where the house is kept: no window is asked. What it did is told as the item's completion, which the journal keeps (the window does this itself for a call it ran). */
  private runHere(event: Extract<AgentEvent, { type: "tool.call" }>): Promise<ToolResult> | null {
    if (!this.houseTools) return null;
    const active = this.active.get(event.threadId);
    if (active?.turnId === event.turnId && active.houseId) event.houseId = active.houseId;
    const gaveUp = new AbortController();
    const running = this.houseTools.run(event, gaveUp.signal);
    if (!running) return null;
    const startedAtMs = Date.now();
    const bounded = new Promise<ToolResult>((resolve) => {
      const timer = setTimeout(() => {
        // the runner is told first, so that what the call did is taken back before anyone is told it did not happen
        gaveUp.abort();
        resolve({ ok: false, text: "Hearth did not answer in time" });
      }, this.toolTimeoutMs);
      running.then(
        (result) => {
          clearTimeout(timer);
          resolve(result);
        },
        () => {
          clearTimeout(timer);
          resolve({ ok: false, text: "That action could not be done." });
        },
      );
    });
    return bounded.then((result) => {
      // (a turn that ended while the call ran has nothing more to tell)
      if (this.active.get(event.threadId)?.turnId !== event.turnId) return result;
      this.emit({
        type: "item.completed",
        threadId: event.threadId,
        turnId: event.turnId,
        item: { type: "toolCall", id: event.itemId, callId: event.callId, tool: event.tool, args: event.args, status: result.ok ? "done" : "failed", result, startedAtMs, completedAtMs: Date.now() },
        atMs: Date.now(),
      });
      return result;
    });
  }

  // --- what the host asks of it ------------------------------------------------------------------------------------

  hasActiveTurn(): boolean {
    return this.active.size > 0;
  }

  /** Ask a turn to stop. A turn the host has not seen yet is remembered as stopped, so its late `turn.start` is dropped. */
  async interruptTurn(threadId: ThreadId, turnId: TurnId): Promise<boolean> {
    const activeTurn = this.active.get(threadId)?.turnId;
    if (activeTurn !== turnId) {
      // A prompt can be pending in the window before its turn.start reaches this host.
      addBounded(this.preCancelled, turnId);
      this.emit({ type: "turn.completed", threadId, turnId, status: "interrupted", durationMs: 0 });
      return true;
    }
    await this.handle({ type: "turn.interrupt", threadId, turnId });
    return true;
  }

  async interruptActiveTurns(): Promise<boolean> {
    const turns = [...this.active.values()];
    await Promise.all(turns.map(({ threadId, turnId }) => this.handle({ type: "turn.interrupt", threadId, turnId })));
    return turns.length > 0;
  }

  async handle(command: AgentCommand): Promise<void> {
    if (command.type === "tool.result") {
      this.pendingTools.get(command.callId)?.resolve(command.result);
      this.pendingTools.delete(command.callId);
      return;
    }
    // A conversation recorded by an earlier run goes on numbering where it left off, and a turn that run left open is ended.
    // (a journal with no store has nothing from an earlier run, so nothing here waits, and a turn is admitted in the order its command arrived)
    if (command.type === "journal.forget") {
      // The person deleted the conversation: its journal goes too. Not while a turn runs on it (that turn's events still have somewhere to go).
      if (this.active.has(command.threadId)) return;
      this.deferred.delete(command.threadId);
      this.swept.delete(command.threadId);
      this.prepared.delete(command.threadId);
      await this.journal.forget(command.threadId);
      return;
    }
    // Commands for a conversation that arrive while it is being got ready all wait on the same step, so they go on in the order they came.
    if (this.journal.persistent && "threadId" in command && command.threadId) {
      const ready = this.readying(command.threadId);
      if (ready) await ready;
    }
    if (command.type === "turn.start") {
      if (this.active.get(command.threadId)?.turnId === command.turnId) return;
      if (this.preCancelled.delete(command.turnId)) {
        this.cancelled.delete(command.turnId);
        return;
      }
      const houseBusy = command.houseId && [...this.active.values()].some((turn) => turn.houseId === command.houseId);
      if (this.active.has(command.threadId) || houseBusy) {
        this.emit({
          type: "error",
          threadId: command.threadId,
          turnId: command.turnId,
          message: "Wait for this house’s design pass to finish before starting another.",
          willRetry: false,
        });
        this.emit({ type: "turn.completed", threadId: command.threadId, turnId: command.turnId, status: "failed", durationMs: 0 });
        return;
      }
      if (this.houseTools?.admits?.(command.turnId, command.houseId) === false) {
        const message = "This design pass is not available on that house. Open the house and ask again.";
        this.record({ type: "error", threadId: command.threadId, turnId: command.turnId, message, willRetry: false });
        this.record({ type: "turn.completed", threadId: command.threadId, turnId: command.turnId, status: "failed", durationMs: 0 });
        return;
      }
      // Reserve this conversation and house before yielding to the provider's startup.
      this.active.set(command.threadId, { threadId: command.threadId, turnId: command.turnId, houseId: command.houseId });
      this.starting.add(command.turnId);
      this.houseTools?.bind?.(command, {
        start: (next) => this.handle(next),
        stop: (thread, turn) => this.interruptTurn(thread, turn),
        say: (threadId, turnId, text) => this.emit({
          type: "item.completed",
          threadId,
          turnId,
          item: { type: "agentMessage", id: `completion_check_${turnId}`, text, phase: "final_answer" },
          atMs: Date.now(),
        }),
      });
    }
    if (command.type === "turn.interrupt") {
      const activeTurn = this.active.get(command.threadId)?.turnId;
      if (command.turnId && activeTurn && command.turnId !== activeTurn) return;
      const interrupted = command.turnId ?? activeTurn;
      if (interrupted) {
        this.cancelled.add(interrupted);
        if (!this.starting.has(interrupted) && activeTurn !== interrupted) addBounded(this.preCancelled, interrupted);
      }
    }
    await this.dispatch(command);
  }

  private async dispatch(command: AgentCommand): Promise<void> {
    const threadId = "threadId" in command ? command.threadId : undefined;
    const earlier = threadId ? this.opening.get(threadId) : undefined;
    const reached: (() => void)[] = [];
    const opening = command.type === "thread.start" || command.type === "thread.resume"
      ? this.adapters.map(() => new Promise<void>((resolve) => reached.push(resolve)))
      : undefined;
    if (threadId && opening) this.opening.set(threadId, opening);

    try {
      for (const [index, adapter] of this.adapters.entries()) {
        const wait = earlier?.[index];
        if (wait) await wait;
        const handled = adapter.handle(command, this);
        reached[index]?.();
        if (await handled) return;
      }
    } finally {
      // No later adapter sees an open already accepted by another provider.
      for (const release of reached) release();
      if (threadId && opening && this.opening.get(threadId) === opening) this.opening.delete(threadId);
    }
  }

  /** The step that gets a conversation's journal ready (opened, and swept for turns an earlier life left open), or undefined once it is done. */
  private readying(threadId: ThreadId): Promise<void> | undefined {
    const pending = this.preparing.get(threadId);
    if (pending) return pending;
    // prepared once, and as long as the journal still has it in memory: one it has let go of is opened again
    if (this.prepared.has(threadId) && this.journal.resident(threadId)) return undefined;
    const run = this.journal.open(threadId)
      .then(() => this.closeDeadTurns(threadId))
      .catch(() => undefined)
      .finally(() => { this.prepared.add(threadId); this.preparing.delete(threadId); });
    this.preparing.set(threadId, run);
    return run;
  }

  /**
   * What a window reads when it came back (a reload, a second window, a dropped connection): a conversation's journal after the
   * last place it saw. A turn the journal leaves open that nothing is running (the app was closed on it) is ended first, as
   * interrupted, so the window is told the truth and not left waiting.
   */
  async readJournal(threadId: ThreadId, cursor: JournalCursor | number, limit?: number): Promise<JournalPage> {
    await this.readying(threadId);
    return this.journal.read(threadId, cursor, limit);
  }

  /**
   * End, as interrupted, every turn the journal of a conversation leaves open that this host is not running. Done once for a conversation
   * in each life of the host: a turn left open from an earlier life is dead, and every turn of this life is tracked as it runs.
   */
  async closeDeadTurns(threadId: ThreadId): Promise<void> {
    if (this.swept.has(threadId)) return;
    this.swept.add(threadId);
    const running = this.active.get(threadId)?.turnId;
    const open = openTurnIds(await this.journal.readAll(threadId)).filter((turnId) => turnId !== running && !this.starting.has(turnId));
    for (const turnId of open) {
      this.emit({
        type: "turn.completed",
        threadId,
        turnId,
        status: "interrupted",
        durationMs: 0,
        error: { message: "Hearth was closed while this request was being worked on. The changes it had made so far are shown, but they are not added to the house. Your next request starts from the house as it is.", code: "closed" },
      });
    }
  }

  /** Last-resort teardown. Every adapter stops, and every house tool still waiting is answered, so nothing hangs on it. */
  stop(): void {
    for (const adapter of this.adapters) {
      try { adapter.stop(); } catch { /* keep tearing down */ }
    }
    for (const pending of this.pendingTools.values()) pending.resolve({ ok: false, text: "Hearth is stopping." });
    this.pendingTools.clear();
  }
}

function addBounded<T>(set: Set<T>, value: T, limit = PRE_CANCELLED_LIMIT): void {
  set.add(value);
  if (set.size > limit) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) set.delete(oldest);
  }
}
