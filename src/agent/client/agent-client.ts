import { PRACTICE_ADDRESS, practiceSocket } from "./practice-socket";
import type { ActiveAgentTurn, AgentCommand, AgentEvent, ThreadId, TurnId, WireFromClient, WireFromHost } from "@/agent/contracts";
import { AGENT_BACKOFF_MS, AGENT_HEARTBEAT_MS } from "./constants";
import { buildAgentWsUrl, type AgentEndpoint } from "./endpoint";
import type { ThreadLogStore } from "./thread-log";
import { shouldPersistEvent } from "./thread-log";
import { JournalCatchUp } from "./journal-catch-up";

export type AgentClientStatus = "idle" | "connecting" | "ready" | "error";
/** Each conversation with a pass under way, and the houses those passes work on ("" when unknown). */
export type WorkingThreads = ReadonlyMap<ThreadId, ReadonlySet<string>>;

interface AgentClientSnapshot {
  status: AgentClientStatus;
  generation: number;
  lastSeq: number;
  gapCount: number;
  hostActiveTurn?: ActiveAgentTurn | null;
  hostActiveTurns?: ActiveAgentTurn[];
  hostSnapshotAtMs?: number;
}

export interface AgentSocket {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((ev?: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev?: unknown) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
}

interface AgentClientOptions {
  socketFactory?: (url: string) => AgentSocket;
  sleep?: (ms: number) => Promise<void>;
  heartbeatMs?: number;
  backoffMs?: readonly number[];
  log?: ThreadLogStore;
}

function parseWireFromHost(raw: string): WireFromHost | null {
  try {
    const parsed = JSON.parse(raw) as Partial<WireFromHost>;
    if (typeof parsed.seq !== "number" || !Number.isFinite(parsed.seq) || !parsed.event) return null;
    if (typeof parsed.event !== "object" || typeof parsed.event.type !== "string") return null;
    return parsed as WireFromHost;
  } catch {
    return null;
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function defaultSocket(url: string): AgentSocket {
  if (new URL(url).hostname === new URL(PRACTICE_ADDRESS).hostname) return practiceSocket();
  return new WebSocket(url) as unknown as AgentSocket;
}

export class AgentClient {
  private ws: AgentSocket | null = null;
  private lastSeq = 0;
  private status: AgentClientStatus = "idle";
  private backoffIndex = 0;
  private heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  private readonly listeners = new Set<(event: AgentEvent, seq: number) => void>();
  private readonly statusListeners = new Set<(status: AgentClientStatus) => void>();
  private closed = false;
  private endpoint: AgentEndpoint | null = null;
  private generation = 0;
  private gapCount = 0;
  private hostActiveTurn: { threadId: ThreadId; turnId: TurnId } | null | undefined;
  private hostActiveTurns: ActiveAgentTurn[] | undefined;
  private hostSnapshotAtMs: number | undefined;
  private received: AgentEvent[] = [];
  private receivedOffsets: number[] = [];
  private nextReceivedOffset = 0;
  private static readonly RECEIVED_CAP = 512;
  /** Deleted conversations. Late host events must not persist or re-list them. */
  private readonly forgotten = new Set<ThreadId>();
  /** Deleted conversations the host has not been told of yet (there was no connection). */
  private readonly pendingForgets = new Set<ThreadId>();
  private readyWaiters: Array<() => void> = [];
  private log: ThreadLogStore | undefined;
  private allowFallbackForUnmappedThreads = true;
  private readonly threadLogOwners = new Map<ThreadId, ThreadLogStore>();
  private readonly activeThreadOwners = new Set<ThreadId>();
  private readonly activeTurnsByThread = new Map<ThreadId, Set<TurnId>>();
  private readonly terminalTurnEvents = new Set<string>();
  private readonly settledTurns = new Set<string>();
  /**
   * Design passes under way, in every house, with the house each one works on
   * ("" when the host did not say). Unlike the log bookkeeping above, this
   * settles the moment a pass ends, not once its log row is saved.
   */
  private readonly workingTurns = new Map<ThreadId, Map<TurnId, string>>();
  private readonly endedTurns = new Set<string>();
  private working: WorkingThreads = new Map();
  private readonly workingListeners = new Set<() => void>();
  private activeThreadLogId: ThreadId | null = null;
  private persistChain: Promise<void> = Promise.resolve();
  private inbound: Promise<void> = Promise.resolve();
  private readonly opts: Required<Pick<AgentClientOptions, "sleep" | "heartbeatMs" | "backoffMs">> &
    AgentClientOptions;
  private opening = false;
  /** What the window reads from the host's journal after it was away. */
  private readonly journal: JournalCatchUp;

  constructor(opts: AgentClientOptions = {}) {
    this.opts = {
      sleep: opts.sleep ?? defaultSleep,
      heartbeatMs: opts.heartbeatMs ?? AGENT_HEARTBEAT_MS,
      backoffMs: opts.backoffMs ?? AGENT_BACKOFF_MS,
      ...opts,
    };
    this.log = opts.log;
    this.journal = new JournalCatchUp({
      send: (command) => this.send(command),
      deliver: (event) => this.dispatch(event, this.lastSeq),
      savedCursor: (threadId) => this.savedJournalCursor(threadId),
      connected: () => this.status === "ready" && this.ws?.readyState === 1,
      newRequestId: () => crypto.randomUUID(),
    });
  }

  /**
   * Catch one conversation up with the host's journal (once per connection) and resolve when its entries have been delivered. A
   * conversation that was away from this window (a reload, a dropped connection) is told how the turn went on without it.
   */
  catchUp(threadId: ThreadId): Promise<void> {
    return this.journal.catchUp(threadId);
  }

  /** The last journal place this window kept for a conversation, read from its own saved copy. */
  private async savedJournalCursor(threadId: ThreadId): Promise<{ epoch?: string; seq: number }> {
    const log = this.threadLogOwners.get(threadId) ?? (this.allowFallbackForUnmappedThreads ? this.log : undefined);
    if (!log) return { seq: 0 };
    try {
      const lines = await log.readAll(threadId);
      for (let index = lines.length - 1; index >= 0; index -= 1) {
        const event = lines[index]!.event;
        if (event.journalSeq !== undefined) return { epoch: event.journalEpoch, seq: event.journalSeq };
      }
    } catch {
      /* start from the beginning */
    }
    return { seq: 0 };
  }

  /** The conversations this window has a session for, which the journal tells about a turn they missed. */
  private knownThreads(): ThreadId[] {
    const ids = new Set<ThreadId>([...this.threadLogOwners.keys(), ...this.activeThreadOwners]);
    if (this.activeThreadLogId) ids.add(this.activeThreadLogId);
    return [...ids].filter((id) => !this.forgotten.has(id));
  }

  private receive(event: AgentEvent, seq: number): void {
    if (this.journal.intercept(event)) return;
    this.dispatch(event, seq);
  }

  setLog(
    log: ThreadLogStore | undefined,
    options: { fallbackForUnmappedThreads?: boolean } = {},
  ): void {
    this.log = log;
    this.allowFallbackForUnmappedThreads = options.fallbackForUnmappedThreads ?? true;
  }

  setThreadLog(threadId: ThreadId, log: ThreadLogStore): void {
    const previous = this.threadLogOwners.get(threadId);
    if (previous) this.threadLogOwners.delete(threadId);
    this.threadLogOwners.set(threadId, log);
    this.trimThreadLogOwners();
  }

  activateThreadLog(threadId: ThreadId): void {
    this.activeThreadLogId = threadId;
    void this.journal.catchUp(threadId);
    const owner = this.threadLogOwners.get(threadId);
    if (owner) {
      this.threadLogOwners.delete(threadId);
      this.threadLogOwners.set(threadId, owner);
    }
    this.trimThreadLogOwners();
  }

  private trimThreadLogOwners(): void {
    const cap = 256;
    while (this.threadLogOwners.size > cap) {
      const oldest = this.threadLogOwners.keys().next().value;
      if (oldest === undefined) break;
      if (oldest === this.activeThreadLogId || this.activeThreadOwners.has(oldest)) {
        const owner = this.threadLogOwners.get(oldest);
        this.threadLogOwners.delete(oldest);
        this.threadLogOwners.set(oldest, owner!);
        // Every retained owner is active; do not churn their paths.
        if ([...this.threadLogOwners.keys()].every((id) => id === this.activeThreadLogId || this.activeThreadOwners.has(id))) {
          break;
        }
        continue;
      }
      this.threadLogOwners.delete(oldest);
    }
  }

  onEvent(listener: (event: AgentEvent, seq: number) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onStatus(listener: (status: AgentClientStatus) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => this.statusListeners.delete(listener);
  }

  getStatus(): AgentClientStatus {
    return this.status;
  }

  /** Conversations with a design pass under way, whichever house is open, and their houses. Same map until it changes. */
  workingThreads(): WorkingThreads {
    return this.working;
  }

  onWorkingChange(listener: () => void): () => void {
    this.workingListeners.add(listener);
    return () => this.workingListeners.delete(listener);
  }

  snapshot(): AgentClientSnapshot {
    return {
      status: this.status,
      generation: this.generation,
      lastSeq: this.lastSeq,
      gapCount: this.gapCount,
      hostActiveTurn: this.hostActiveTurn,
      hostActiveTurns: this.hostActiveTurns,
      hostSnapshotAtMs: this.hostSnapshotAtMs,
    };
  }

  eventsFor(threadId: ThreadId): AgentEvent[] {
    return this.received.filter((event) => !("threadId" in event) || event.threadId === threadId);
  }

  /** Monotonic local cursor for replaying buffered events after a session was inactive. */
  eventCursor(): number {
    return this.nextReceivedOffset;
  }

  eventsForSince(threadId: ThreadId, afterOffset: number): AgentEvent[] {
    return this.received.flatMap((event, index) => {
      if ((this.receivedOffsets[index] ?? 0) <= afterOffset) return [];
      if ("threadId" in event && event.threadId && event.threadId !== threadId) return [];
      return [event];
    });
  }

  isOfflinePractice(): boolean {
    return this.endpoint?.url === PRACTICE_ADDRESS && !this.closed;
  }

  connect(endpoint: AgentEndpoint): void {
    if (
      !this.closed &&
      this.endpoint?.url === endpoint.url &&
      this.endpoint?.token === endpoint.token &&
      (this.status === "ready" || this.status === "connecting")
    ) {
      return;
    }
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.onmessage = null;
      this.ws.onopen = null;
      this.close();
    }
    this.closed = false;
    this.endpoint = endpoint;
    this.open();
  }

  send(command: AgentCommand, id?: string): boolean {
    if (!this.ws || this.ws.readyState !== 1) return false;
    const frame: WireFromClient = { id, command };
    this.ws.send(JSON.stringify(frame));
    return true;
  }

  async sendWhenReady(
    command: AgentCommand,
    id?: string,
    shouldSend?: () => boolean,
  ): Promise<boolean> {
    if (this.status !== "ready") await this.waitUntilReady();
    if (shouldSend && !shouldSend()) return false;
    return this.send(command, id);
  }

  /** Tests and local notices share the same listener path. */
  injectEvent(event: AgentEvent, seq = this.lastSeq): void {
    this.dispatch(event, seq);
  }

  /**
   * Drop a deleted conversation: ignore late events for it, stop persisting
   * them, and release buffered events. Thread ids are never reused, so the
   * tombstone lives for the session. Storage removal happens via the log
   * store / desktop bridge at the call site, which knows the owning house.
   */
  forget(threadId: ThreadId): Promise<void> {
    this.forgotten.add(threadId);
    // The host keeps a journal of the conversation: it is told to delete it (when the connection is back, if it is not now).
    if (!this.send({ type: "journal.forget", threadId })) this.pendingForgets.add(threadId);
    this.threadLogOwners.delete(threadId);
    this.activeThreadOwners.delete(threadId);
    this.activeTurnsByThread.delete(threadId);
    if (this.workingTurns.delete(threadId)) this.publishWorking();
    if (this.activeThreadLogId === threadId) this.activeThreadLogId = null;
    if (this.received.some((event) => !("threadId" in event) || event.threadId === threadId)) {
      const retained = this.received.flatMap((event, index) =>
        "threadId" in event && event.threadId && event.threadId !== threadId
          ? [{ event, offset: this.receivedOffsets[index] ?? 0 }]
          : [],
      );
      this.received = retained.map((row) => row.event);
      this.receivedOffsets = retained.map((row) => row.offset);
    }
    // Let every append that was queued before the tombstone settle before the
    // owner removes its persisted log. Later queued callbacks check the
    // tombstone again immediately before writing.
    return this.persistChain.then(() => undefined, () => undefined);
  }

  isForgotten(threadId: ThreadId): boolean {
    return this.forgotten.has(threadId);
  }

  async flush(): Promise<void> {
    // Gap recovery can dispatch events that enqueue new persistence work.
    // Drain inbound first, then persistence, and repeat if either chain moved.
    for (;;) {
      const inbound = this.inbound;
      await inbound;
      const persistence = this.persistChain;
      await persistence;
      if (inbound === this.inbound && persistence === this.persistChain) return;
    }
  }

  close(): void {
    this.closed = true;
    this.opening = false;
    this.hostActiveTurn = undefined;
    this.hostActiveTurns = undefined;
    this.hostSnapshotAtMs = undefined;
    clearInterval(this.heartbeatTimer);
    this.ws?.close();
    this.ws = null;
    this.setStatus("idle");
  }

  private waitUntilReady(): Promise<void> {
    if (this.status === "ready") return Promise.resolve();
    return new Promise((resolve) => {
      this.readyWaiters.push(resolve);
    });
  }

  private setStatus(status: AgentClientStatus): void {
    this.status = status;
    for (const listener of this.statusListeners) listener(status);
    if (status === "ready") {
      const waiters = this.readyWaiters.splice(0);
      for (const waiter of waiters) waiter();
    }
  }

  private open(): void {
    if (!this.endpoint || this.closed || this.opening) return;
    this.opening = true;
    this.setStatus("connecting");
    const url = new URL(buildAgentWsUrl(this.endpoint));
    const factory = this.opts.socketFactory ?? defaultSocket;
    const ws = factory(url.toString());
    this.ws = ws;
    ws.onopen = () => {
      this.opening = false;
      this.backoffIndex = 0;
      this.generation += 1;
      this.lastSeq = 0;
      this.journal.reset();
      for (const threadId of this.pendingForgets) this.send({ type: "journal.forget", threadId });
      this.pendingForgets.clear();
      this.setStatus("ready");
      // A connection that came back: every conversation this window has open reads what the host did while it was away.
      void this.journal.catchUpAll(this.knownThreads());
      this.send({ type: "models.list" });
      clearInterval(this.heartbeatTimer);
      if (this.opts.heartbeatMs > 0) {
        this.heartbeatTimer = setInterval(() => {
          if (ws.readyState === 1) this.send({ type: "models.list" });
        }, this.opts.heartbeatMs);
      }
    };
    ws.onmessage = (ev) => {
      const frame = parseWireFromHost(String(ev.data));
      if (!frame) return;
      const gap = this.lastSeq > 0 && frame.seq > this.lastSeq + 1;
      this.lastSeq = frame.seq;
      if (gap && frame.event.type !== "journal.entries") {
        this.gapCount += 1;
        this.inbound = this.persistChain
          .catch(() => undefined)
          .then(() => this.refetchFromLog(frame.event))
          .then(() => this.receive(frame.event, frame.seq));
        return;
      }
      this.receive(frame.event, frame.seq);
    };
    ws.onclose = () => {
      this.opening = false;
      clearInterval(this.heartbeatTimer);
      this.ws = null;
      this.hostActiveTurn = undefined;
      this.hostActiveTurns = undefined;
      this.hostSnapshotAtMs = undefined;
      if (this.closed) return;
      this.setStatus("error");
      const wait =
        this.opts.backoffMs[Math.min(this.backoffIndex, this.opts.backoffMs.length - 1)] ?? 16_000;
      this.backoffIndex += 1;
      void this.opts.sleep(wait).then(() => {
        if (!this.closed) this.open();
      });
    };
    ws.onerror = () => {
      /* close handler reconnects */
    };
  }

  private trimReceived(): void {
    if (this.received.length <= AgentClient.RECEIVED_CAP) return;
    this.received = this.received.slice(-AgentClient.RECEIVED_CAP);
    this.receivedOffsets = this.receivedOffsets.slice(-AgentClient.RECEIVED_CAP);
  }

  private dispatch(event: AgentEvent, seq: number): void {
    if (event.type === "host.ready") {
      this.hostActiveTurn = event.activeTurn;
      this.hostActiveTurns = event.activeTurns ?? (event.activeTurn ? [event.activeTurn] : []);
      this.hostSnapshotAtMs = "activeTurn" in event || "activeTurns" in event ? Date.now() : undefined;
    }
    const threadId = "threadId" in event ? event.threadId : undefined;
    if (threadId && this.forgotten.has(threadId)) return;
    if (event.type === "turn.completed" || event.type === "turn.discarded") {
      const key = `${event.type}\u0000${event.threadId}\u0000${event.turnId}`;
      if (this.terminalTurnEvents.has(key)) return;
      this.terminalTurnEvents.add(key);
      this.rememberSettledTurn(event.threadId, event.turnId);
      if (this.terminalTurnEvents.size > 1024) {
        const oldest = this.terminalTurnEvents.values().next().value;
        if (oldest !== undefined) this.terminalTurnEvents.delete(oldest);
      }
    } else if (
      (event.type === "turn.started" || event.type === "tool.call" || event.type === "question.asked") &&
      this.settledTurns.has(`${event.threadId}\u0000${event.turnId}`)
    ) {
      // Native IPC and the agent WebSocket are independent channels. A
      // completion can reach us before a delayed start, question, or tool
      // request. Suppress those control events after settlement; keep delayed
      // transcript items so the chat still fills in.
      return;
    }
    if (threadId && event.type === "turn.started") this.markTurnActive(threadId, event.turnId);
    this.noteWorking(event);
    this.received.push(event);
    this.receivedOffsets.push(++this.nextReceivedOffset);
    this.trimReceived();
    this.journal.noteDelivered(event);
    void this.persist(event);
    for (const listener of this.listeners) listener(event, seq);
  }

  private rememberSettledTurn(threadId: ThreadId, turnId: TurnId): void {
    const key = `${threadId}\u0000${turnId}`;
    if (this.settledTurns.has(key)) return;
    this.settledTurns.add(key);
    if (this.settledTurns.size > 1024) {
      const oldest = this.settledTurns.values().next().value;
      if (oldest !== undefined) this.settledTurns.delete(oldest);
    }
  }

  private noteWorking(event: AgentEvent): void {
    if (event.type === "host.ready") {
      if (!("activeTurn" in event || "activeTurns" in event)) return;
      // The host's own list wins: it drops passes lost while disconnected and
      // brings back ones still running after this window reloaded.
      const next = new Map<ThreadId, Map<TurnId, string>>();
      for (const { threadId, turnId, houseId } of this.hostActiveTurns ?? []) {
        if (this.forgotten.has(threadId) || this.endedTurns.has(`${threadId}\u0000${turnId}`)) continue;
        next.set(threadId, (next.get(threadId) ?? new Map<TurnId, string>()).set(turnId, houseId ?? ""));
      }
      this.workingTurns.clear();
      for (const [threadId, turns] of next) this.workingTurns.set(threadId, turns);
      this.publishWorking();
      return;
    }
    if (!("threadId" in event) || !event.threadId) return;
    const threadId = event.threadId;
    if (event.type === "turn.started") {
      if (this.endedTurns.has(`${threadId}\u0000${event.turnId}`)) return;
      const turns = this.workingTurns.get(threadId) ?? new Map<TurnId, string>();
      turns.set(event.turnId, event.houseId ?? "");
      this.workingTurns.set(threadId, turns);
      this.publishWorking();
      return;
    }
    const ends =
      event.type === "turn.completed" ||
      event.type === "turn.discarded" ||
      (event.type === "error" && !event.willRetry);
    if (!ends) return;
    const turnId = "turnId" in event ? event.turnId : undefined;
    if (turnId) {
      this.endedTurns.add(`${threadId}\u0000${turnId}`);
      if (this.endedTurns.size > 1024) {
        const oldest = this.endedTurns.values().next().value;
        if (oldest !== undefined) this.endedTurns.delete(oldest);
      }
    }
    const turns = this.workingTurns.get(threadId);
    if (!turns) return;
    if (turnId) turns.delete(turnId);
    // A failure without a turn ends the conversation's work, as markTurnFinished does.
    if (!turnId || turns.size === 0) this.workingTurns.delete(threadId);
    this.publishWorking();
  }

  private publishWorking(): void {
    const next: WorkingThreads = new Map(
      [...this.workingTurns].map(([threadId, turns]) => [threadId, new Set(turns.values())]),
    );
    const same =
      next.size === this.working.size &&
      [...next].every(([threadId, houses]) => {
        const was = this.working.get(threadId);
        return was !== undefined && was.size === houses.size && [...houses].every((house) => was.has(house));
      });
    if (same) return;
    this.working = next;
    for (const listener of this.workingListeners) listener();
  }

  private persist(event: AgentEvent): Promise<void> {
    const threadId = "threadId" in event ? event.threadId : undefined;
    if (!threadId) return Promise.resolve();
    const completesThread =
      event.type === "turn.completed" || (event.type === "error" && !event.willRetry);
    if (!shouldPersistEvent(event)) {
      if (completesThread) this.markTurnFinished(threadId, event.type === "error" ? event.turnId : undefined);
      return Promise.resolve();
    }
    if (this.forgotten.has(threadId)) return Promise.resolve();
    const log = this.threadLogOwners.get(threadId) ??
      (this.allowFallbackForUnmappedThreads ? this.log : undefined);
    const settle = () => {
      if (completesThread) {
        const turnId = event.type === "turn.completed" || event.type === "error" ? event.turnId : undefined;
        this.markTurnFinished(threadId, turnId);
        this.trimThreadLogOwners();
      }
    };
    if (!log) {
      settle();
      return Promise.resolve();
    }
    this.persistChain = this.persistChain
      .catch(() => undefined)
      .then(() => this.forgotten.has(threadId) ? undefined : log.append(threadId, [event]))
      .finally(settle);
    return this.persistChain;
  }

  private markTurnActive(threadId: ThreadId, turnId: TurnId): void {
    const turns = this.activeTurnsByThread.get(threadId) ?? new Set<TurnId>();
    turns.add(turnId);
    this.activeTurnsByThread.set(threadId, turns);
    this.activeThreadOwners.delete(threadId);
    this.activeThreadOwners.add(threadId);
    while (this.activeThreadOwners.size > 64) {
      const oldest = this.activeThreadOwners.values().next().value;
      if (oldest === undefined) break;
      this.activeThreadOwners.delete(oldest);
      this.activeTurnsByThread.delete(oldest);
    }
  }

  private markTurnFinished(threadId: ThreadId, turnId?: TurnId): void {
    if (turnId) {
      const turns = this.activeTurnsByThread.get(threadId);
      turns?.delete(turnId);
      if (turns && turns.size > 0) return;
    }
    this.activeTurnsByThread.delete(threadId);
    this.activeThreadOwners.delete(threadId);
  }

  private async refetchFromLog(gapEvent?: AgentEvent): Promise<void> {
    const targets = new Set<ThreadId>();
    if (gapEvent && "threadId" in gapEvent && gapEvent.threadId) targets.add(gapEvent.threadId);
    if (this.activeThreadLogId) targets.add(this.activeThreadLogId);
    for (const threadId of this.activeThreadOwners) targets.add(threadId);

    const recovered = new Set<ThreadId>();
    const next: AgentEvent[] = [];
    if (targets.size > 0) {
      for (const threadId of targets) {
        if (this.forgotten.has(threadId)) continue;
        const log = this.threadLogOwners.get(threadId) ??
          (this.allowFallbackForUnmappedThreads ? this.log : undefined);
        if (!log) continue;
        const lines = await log.readAll(threadId);
        recovered.add(threadId);
        for (const line of lines) next.push(line.event);
      }
    } else if (this.threadLogOwners.size === 0 && this.log?.list) {
      // Preserve the original one-log recovery path for clients that have not
      // registered per-thread owners.
      const ids = await this.log.list();
      for (const threadId of ids) {
        if (this.forgotten.has(threadId)) continue;
        const lines = await this.log.readAll(threadId);
        recovered.add(threadId);
        for (const line of lines) next.push(line.event);
      }
      if (ids.length === 0) {
        const seen = new Set<ThreadId>();
        for (const event of this.received) {
          if ("threadId" in event && event.threadId) seen.add(event.threadId);
        }
        for (const threadId of seen) {
          if (this.forgotten.has(threadId)) continue;
          const lines = await this.log.readAll(threadId);
          recovered.add(threadId);
          for (const line of lines) next.push(line.event);
        }
      }
    }
    const preserved = this.received.flatMap((event, index) => {
      if ("threadId" in event && event.threadId && recovered.has(event.threadId)) return [];
      return [{ event, offset: this.receivedOffsets[index] ?? 0 }];
    });
    this.received = [...preserved.map((row) => row.event), ...next];
    this.receivedOffsets = [
      ...preserved.map((row) => row.offset),
      ...next.map(() => ++this.nextReceivedOffset),
    ];
    this.trimReceived();
  }
}

let singleton: AgentClient | undefined;

export function getSharedAgentClient(): AgentClient {
  singleton ??= new AgentClient();
  return singleton;
}
