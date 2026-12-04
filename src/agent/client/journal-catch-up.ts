/**
 * A window catching up with the host's journal.
 *
 * Every event the host journals carries its place in the conversation's journal (`journalSeq`). A window that was away (reloaded,
 * opened late, its connection dropped and came back) has seen the conversation up to some place; it asks the host for what came
 * after, and the host answers from its journal, so the chat shows the turn that went on without it, step for step, and how it
 * ended. Before this, what the host said while the window was away was lost, and a turn that had finished in the meantime was
 * shown as "lost its connection".
 *
 * While a conversation is being caught up, the events that arrive live for it are held, then let through after the journal's
 * entries, in order, less any the journal already gave.
 */
import type { AgentCommand, AgentEvent, ThreadId } from "@/agent/contracts";

type Entries = Extract<AgentEvent, { type: "journal.entries" }>;

/** How long a window waits for the host's answer before it goes on without. A host that does not know the question never answers. */
export const JOURNAL_REPLY_TIMEOUT_MS = 3_000;
/** Pages a catch-up reads at most: a conversation that long is the host's to page, not the window's to read at once. */
const MAX_PAGES = 200;

/** A place in a conversation's journal: a number, and the beginning of the journal it belongs to. */
export interface Place { epoch?: string; seq: number }

interface Io {
  send(command: AgentCommand): boolean;
  /** Deliver an event as if it had come live. */
  deliver(event: AgentEvent): void;
  /** The last journal place this window kept for a conversation, from its own saved copy (seq 0 when it has none). */
  savedCursor(threadId: ThreadId): Promise<Place>;
  connected(): boolean;
  newRequestId(): string;
  timeoutMs?: number;
}

/**
 * What the journal tells a window is history, to be shown, never to be done: a `tool.call` is the host asking the studio to change the
 * house now, and a `question.asked` asks the person now. A call from the journal is one the host has long since answered (or given up on:
 * "Hearth did not answer in time"), and running it would put a change on the house that the AI was told did not happen. The host
 * re-sends the calls and questions it is still waiting on when a window connects; the chat shows the steps from their `item` events.
 */
const ASKS_FOR_ACTION: ReadonlySet<AgentEvent["type"]> = new Set(["tool.call", "question.asked"]);

export class JournalCatchUp {
  /** The last journal place delivered for each conversation. */
  private readonly cursors = new Map<ThreadId, Place>();
  private readonly running = new Map<ThreadId, Promise<void>>();
  private readonly done = new Set<ThreadId>();
  private readonly held = new Map<ThreadId, AgentEvent[]>();
  private readonly waiters = new Map<string, (answer: Entries | null) => void>();
  /** Each new connection is a new generation: a catch-up of an earlier one that finishes late changes nothing. */
  private generation = 0;

  constructor(private readonly io: Io) {}

  /**
   * A new connection: what was caught up before may have moved on, and a catch-up still waiting on the old connection never gets its
   * answer. It is dropped, so the conversation is read afresh on this one.
   */
  reset(): void {
    this.generation += 1;
    this.done.clear();
    this.running.clear();
    // events held for a catch-up that is dropped go on their way: the new catch-up holds what arrives after it starts
    const held = [...this.held.values()].flat();
    this.held.clear();
    for (const event of held) this.io.deliver(event);
    const waiting = [...this.waiters.values()];
    this.waiters.clear();
    for (const answer of waiting) answer(null);
  }

  /** Note an event delivered to the window, so the next catch-up starts after it. */
  noteDelivered(event: AgentEvent): void {
    if (event.journalSeq === undefined || !("threadId" in event) || !event.threadId) return;
    this.cursors.set(event.threadId, { epoch: event.journalEpoch, seq: event.journalSeq });
  }

  /**
   * Look at an event on its way in. Returns true when it was taken: the answer to a read (handed to whoever asked), or an event of
   * a conversation being caught up (held until the catch-up is done).
   */
  intercept(event: AgentEvent): boolean {
    if (event.type === "journal.entries") {
      const waiter = this.waiters.get(event.requestId);
      if (waiter) {
        this.waiters.delete(event.requestId);
        waiter(event);
      }
      return true;
    }
    const threadId = "threadId" in event ? event.threadId : undefined;
    if (threadId && this.held.has(threadId)) {
      this.held.get(threadId)!.push(event);
      return true;
    }
    return false;
  }

  /** Catch up one conversation, once per connection; resolves when its entries are delivered (or the host did not answer). */
  catchUp(threadId: ThreadId): Promise<void> {
    if (!this.io.connected()) return Promise.resolve();
    const running = this.running.get(threadId);
    if (running) return running;
    if (this.done.has(threadId)) return Promise.resolve();
    this.held.set(threadId, []);
    const generation = this.generation;
    const run = this.read(threadId, generation)
      .catch(() => undefined)
      .then((through) => {
        if (generation !== this.generation) return; // a connection ago: the new one has its own catch-up
        this.done.add(threadId);
        this.running.delete(threadId);
        const held = this.held.get(threadId) ?? [];
        this.held.delete(threadId);
        for (const event of held) {
          // an event the journal already gave is not delivered twice (a number only means something within its epoch)
          // (a call or a question held from live is the host asking now: it is never the journal's copy)
          if (!ASKS_FOR_ACTION.has(event.type) && event.journalSeq !== undefined && through && event.journalEpoch === through.epoch && event.journalSeq <= through.seq) continue;
          this.io.deliver(event);
        }
      });
    this.running.set(threadId, run);
    return run;
  }

  catchUpAll(threadIds: Iterable<ThreadId>): Promise<void> {
    return Promise.all([...threadIds].map((threadId) => this.catchUp(threadId))).then(() => undefined);
  }

  /** Read the journal from this window's place to its end, delivering each entry. Returns the last place delivered. */
  private async read(threadId: ThreadId, generation: number): Promise<Place | undefined> {
    const delivered = this.cursors.get(threadId);
    const saved = await this.io.savedCursor(threadId);
    // The place this window is at: what it has delivered in this life, or else what it saved.
    let after: Place = delivered ?? saved;
    let through: Place | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const answer = await this.ask(threadId, after);
      if (!answer || generation !== this.generation) return through;
      // A place from another beginning of the journal reads from the start: what comes is all of the conversation the host has.
      const from = answer.reset ? 0 : after.seq;
      for (const entry of answer.entries) {
        if (entry.seq <= from) continue;
        through = { epoch: answer.epoch ?? undefined, seq: entry.seq };
        if (ASKS_FOR_ACTION.has(entry.event.type)) continue; // history is shown, not done (see above)
        this.io.deliver({ ...entry.event, journalSeq: entry.seq, ...(answer.epoch ? { journalEpoch: answer.epoch } : {}) } as AgentEvent);
      }
      const reached = answer.entries.length > 0 ? answer.entries[answer.entries.length - 1]!.seq : from;
      if (!answer.more || reached <= from) return through;
      after = { epoch: answer.epoch ?? undefined, seq: reached };
    }
    return through;
  }

  private ask(threadId: ThreadId, place: Place): Promise<Entries | null> {
    const requestId = this.io.newRequestId();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(requestId);
        resolve(null);
      }, this.io.timeoutMs ?? JOURNAL_REPLY_TIMEOUT_MS);
      this.waiters.set(requestId, (answer) => {
        clearTimeout(timer);
        resolve(answer);
      });
      if (!this.io.send({ type: "journal.read", requestId, threadId, afterSeq: place.seq, ...(place.epoch ? { epoch: place.epoch } : {}) })) {
        clearTimeout(timer);
        this.waiters.delete(requestId);
        resolve(null);
      }
    });
  }
}
