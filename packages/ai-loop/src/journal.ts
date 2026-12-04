// The idea (every event of a conversation in one ordered log with a sequence number, read after a cursor) is T3 Code's event store
// (MIT, licenses/T3-Code.txt): `apps/server/src/orchestration-v2/EventStore.ts` at T3 commit
// 72dde22b6f092491fac4ddc480bc609bb8092bfd is SQLite over Effect SQL; this is plain TypeScript over a store. See docs/rebuild/t3-copied-files.md.
import type { AgentEvent, JournalLine } from "./contract";
import type { ThreadId } from "./ids";

/** One event of a conversation, with its place in the log. `seq` starts at 1 on each beginning of a conversation's journal and has no gaps. */
export type JournalEntry = JournalLine;

/**
 * Where a journal keeps what it has recorded, beyond memory: a file per conversation on the desktop and the daemon, a key-value
 * store (IndexedDB) in a browser worker. The loop never waits for `write`: an entry can be read the moment it is appended, and
 * is handed to the store after, in order. What a store keeps is the entry with its pictures by reference (see `Journal`).
 */
export interface JournalStore {
  /** Keep these entries of a conversation, after the ones already kept, under this epoch. */
  write(threadId: ThreadId, entries: JournalEntry[], epoch: string): void | Promise<void>;
  /** The sequence number of the last entry kept for a conversation, 0 when it has none. */
  lastSeq(threadId: ThreadId): number | Promise<number>;
  /** The epoch the conversation's kept entries belong to, or null when none are kept. */
  epoch(threadId: ThreadId): string | null | Promise<string | null>;
  /** Up to `limit` entries kept after `afterSeq`, oldest first. */
  read(threadId: ThreadId, afterSeq: number, limit: number): JournalEntry[] | Promise<JournalEntry[]>;
  /** Drop a conversation (the person deleted it). */
  remove?(threadId: ThreadId): void | Promise<void>;
  /** Drop the conversations nothing was written to for longer than `maxAgeMs`; says how many went. */
  sweep?(maxAgeMs: number, now: number): number | Promise<number>;
}

/**
 * A place in a conversation's journal. Numbering starts at 1 each time a conversation's journal begins: with a conversation's first
 * event, and again after the conversation is forgotten, and, in a host with no store, with each new life of the host. The `epoch`
 * says which beginning the number belongs to, so a window holding place 40 of a journal that has since begun again is told to
 * start over, and is not left waiting for entries 41 and on. A store carries the epoch across a restart, so a restart that kept
 * the journal keeps every place valid.
 */
export interface JournalCursor {
  epoch?: string;
  seq: number;
}

/** What a read of a journal gives back. `reset` means the cursor was not a place in this journal (another epoch, or past its end): `entries` are then from the start. */
export interface JournalPage {
  entries: JournalEntry[];
  epoch: string | null;
  lastSeq: number;
  more: boolean;
  reset: boolean;
}

export const DEFAULT_PAGE_LIMIT = 500;

/** Token deltas are live-only (a completed item carries the whole text), and an event with no conversation is not part of one. */
export function isJournaled(event: AgentEvent): boolean {
  if (event.type === "item.delta") return false;
  if (event.type === "host.ready" || event.type === "host.auth.changed" || event.type === "host.login.pending") return false;
  if (event.type === "visual.review.completed" || event.type === "journal.entries") return false;
  return "threadId" in event && typeof event.threadId === "string" && event.threadId.length > 0;
}

export interface JournalOptions {
  store?: JournalStore;
  now?: () => number;
  /** Entries kept in memory per conversation; the oldest go first (a store still has them). Default 500. */
  memoryLimit?: number;
  /** Conversations kept in memory at once; the least recently used one that is not pinned goes first. Default 24. */
  maxThreads?: number;
  /** An estimate of the memory the entries may take together, in bytes. Default 24 MB. */
  maxBytes?: number;
  /** A conversation nothing has appended to or read for this long is let go, unless pinned. Default 10 minutes. */
  idleMs?: number;
  /** Bytes of pictures kept for reading back. Default 24 MB. */
  pictureBytes?: number;
}

interface ThreadJournal {
  epoch: string;
  entries: JournalEntry[];
  last: number;
  bytes: number;
  touchedAt: number;
}

const PICTURE_REF = "hearth-picture:";
/** A data URL shorter than this stays where it is. */
const PICTURE_MIN_LENGTH = 2_048;

function newEpoch(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A short key for a string (cyrb53), with its length: for naming a picture, not for security. */
function pictureKey(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}-${text.length}`;
}

/**
 * The pictures of a journal, kept apart from its entries and by reference: an entry says `hearth-picture:<key>` where a picture was,
 * and the bytes live here once, whatever number of entries named them, up to a limit. A picture the limit let go (or one from before
 * a restart) reads back as its reference. The chat's own saved copy of a conversation keeps the pictures it was shown.
 */
class PictureCache {
  private readonly pictures = new Map<string, string>();
  private bytes = 0;
  constructor(private readonly limit: number) {}

  put(text: string): string {
    const key = pictureKey(text);
    if (this.pictures.has(key)) {
      this.pictures.delete(key);
      this.pictures.set(key, text);
      return key;
    }
    this.pictures.set(key, text);
    this.bytes += text.length;
    while (this.bytes > this.limit && this.pictures.size > 1) {
      const oldest = this.pictures.keys().next().value as string;
      this.bytes -= this.pictures.get(oldest)!.length;
      this.pictures.delete(oldest);
    }
    return key;
  }

  get(key: string): string | undefined {
    return this.pictures.get(key);
  }
}

/** The value with every large picture in it replaced by its reference. The same object when there is none. */
function slim(value: unknown, cache: PictureCache): unknown {
  if (typeof value === "string") {
    return value.length >= PICTURE_MIN_LENGTH && value.startsWith("data:") ? PICTURE_REF + cache.put(value) : value;
  }
  if (Array.isArray(value)) {
    let changed = false;
    const mapped = value.map((item) => {
      const next = slim(item, cache);
      if (next !== item) changed = true;
      return next;
    });
    return changed ? mapped : value;
  }
  if (value && typeof value === "object") {
    let copy: Record<string, unknown> | undefined;
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      const next = slim(item, cache);
      if (next !== item) (copy ??= { ...(value as Record<string, unknown>) })[key] = next;
    }
    return copy ?? value;
  }
  return value;
}

/** The value with the pictures that are still kept put back where their references are. */
function restore(value: unknown, cache: PictureCache): unknown {
  if (typeof value === "string") return value.startsWith(PICTURE_REF) ? cache.get(value.slice(PICTURE_REF.length)) ?? value : value;
  if (Array.isArray(value)) {
    let changed = false;
    const mapped = value.map((item) => {
      const next = restore(item, cache);
      if (next !== item) changed = true;
      return next;
    });
    return changed ? mapped : value;
  }
  if (value && typeof value === "object") {
    let copy: Record<string, unknown> | undefined;
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      const next = restore(item, cache);
      if (next !== item) (copy ??= { ...(value as Record<string, unknown>) })[key] = next;
    }
    return copy ?? value;
  }
  return value;
}

/** About how much memory an entry takes: its text, two bytes a character. Cheap, and only used to bound the journal. */
function estimateBytes(entry: JournalEntry): number {
  try {
    return JSON.stringify(entry.event).length * 2 + 64;
  } catch {
    return 1024;
  }
}

export class Journal {
  private readonly threads = new Map<ThreadId, ThreadJournal>();
  private readonly opening = new Map<ThreadId, Promise<void>>();
  private readonly store: JournalStore | undefined;
  private readonly now: () => number;
  private readonly memoryLimit: number;
  private readonly maxThreads: number;
  private readonly maxBytes: number;
  private readonly idleMs: number;
  private readonly pictures: PictureCache;
  private pinned: (threadId: ThreadId) => boolean = () => false;

  constructor(options: JournalOptions = {}) {
    this.store = options.store;
    this.now = options.now ?? Date.now;
    this.memoryLimit = options.memoryLimit ?? 500;
    this.maxThreads = options.maxThreads ?? 24;
    this.maxBytes = options.maxBytes ?? 24 * 1024 * 1024;
    this.idleMs = options.idleMs ?? 10 * 60 * 1000;
    this.pictures = new PictureCache(options.pictureBytes ?? 24 * 1024 * 1024);
  }

  /** Whether this journal keeps conversations beyond the life of the host (it has a store). A journal with none has nothing from an earlier life to find. */
  get persistent(): boolean {
    return this.store !== undefined;
  }

  /** Whether a conversation is in memory, so that an `append` to it goes on from where it was (a conversation let go of is not: it is opened again first). */
  resident(threadId: ThreadId): boolean {
    return this.threads.has(threadId) || !this.store;
  }

  /** The conversations that must stay in memory (the loop pins those with a turn running). */
  pinWhen(isPinned: (threadId: ThreadId) => boolean): void {
    this.pinned = isPinned;
  }

  /**
   * Make ready to record a conversation that may have been recorded before (by an earlier run of the app): numbering goes on from
   * the store's last entry, under its epoch. A store that answers at once (a file) is read on the first `append` anyway; one that
   * answers later (IndexedDB) needs this awaited first, which the loop does before it handles a command for the conversation.
   */
  open(threadId: ThreadId): Promise<void> {
    if (this.threads.has(threadId) || !this.store) return Promise.resolve();
    let pending = this.opening.get(threadId);
    if (!pending) {
      const store = this.store;
      pending = Promise.all([Promise.resolve(store.lastSeq(threadId)), Promise.resolve(store.epoch(threadId))])
        .then(([last, epoch]) => { if (!this.threads.has(threadId)) this.adopt(threadId, last, epoch); })
        .catch(() => { if (!this.threads.has(threadId)) this.adopt(threadId, 0, null); })
        .finally(() => this.opening.delete(threadId));
      this.opening.set(threadId, pending);
    }
    return pending;
  }

  private adopt(threadId: ThreadId, last: number, epoch: string | null): ThreadJournal {
    const thread: ThreadJournal = { epoch: epoch ?? newEpoch(), entries: [], last: epoch ? last : 0, bytes: 0, touchedAt: this.now() };
    this.threads.set(threadId, thread);
    return thread;
  }

  /**
   * A conversation that is not in memory, written to: with a store that answers at once (a file) its numbering goes on from the store; with
   * one that answers later (IndexedDB) it cannot be known here, and the entry is not recorded (null), rather than started again at 1 under a
   * new epoch, which would make the store throw the conversation away. The loop never gets here: it opens a conversation before it writes to it.
   */
  private begin(threadId: ThreadId): ThreadJournal | null {
    let last = 0;
    let epoch: string | null = null;
    if (this.store) {
      try {
        const kept = this.store.lastSeq(threadId);
        const keptEpoch = this.store.epoch(threadId);
        if (typeof kept !== "number" || (typeof keptEpoch !== "string" && keptEpoch !== null)) {
          if (kept instanceof Promise) void kept.catch(() => undefined);
          if (keptEpoch instanceof Promise) void keptEpoch.catch(() => undefined);
          return null;
        }
        if (typeof keptEpoch === "string") { last = kept; epoch = keptEpoch; }
      } catch { /* start from 0 */ }
    }
    return this.adopt(threadId, last, epoch);
  }

  /** Record an event of a conversation. Returns its entry (with the event as it was given), or null for an event that is live-only. */
  append(event: AgentEvent): JournalEntry | null {
    if (!isJournaled(event)) return null;
    const threadId = (event as { threadId: ThreadId }).threadId;
    const now = this.now();
    const thread = this.threads.get(threadId) ?? this.begin(threadId);
    if (!thread) return null;
    // Most recently used last: the map's order is the order of use.
    this.threads.delete(threadId);
    this.threads.set(threadId, thread);
    thread.touchedAt = now;
    const entry: JournalEntry = { seq: thread.last + 1, atMs: now, event };
    // What is kept (in memory and in the store) is the event with its pictures by reference; what the caller holds is the event itself.
    const kept: JournalEntry = { ...entry, event: slim(event, this.pictures) as AgentEvent };
    thread.last = entry.seq;
    thread.entries.push(kept);
    thread.bytes += estimateBytes(kept);
    if (thread.entries.length > this.memoryLimit) {
      for (const dropped of thread.entries.splice(0, thread.entries.length - this.memoryLimit)) thread.bytes -= estimateBytes(dropped);
    }
    this.enforceBounds(threadId, now);
    if (this.store) {
      try {
        const written = this.store.write(threadId, [kept], thread.epoch);
        if (written) void written.catch(() => undefined);
      } catch {
        /* a store that fails never stops the conversation; it is the store's to say so */
      }
    }
    return entry;
  }

  /** Let go of what nothing needs: conversations idle for long, then the least recently used while there are too many or they take too much. */
  private enforceBounds(current: ThreadId, now: number): void {
    for (const [id, thread] of this.threads) {
      if (id !== current && now - thread.touchedAt > this.idleMs && !this.pinned(id)) this.threads.delete(id);
    }
    let total = 0;
    for (const thread of this.threads.values()) total += thread.bytes;
    for (const [id, thread] of this.threads) {
      if (this.threads.size <= this.maxThreads && total <= this.maxBytes) break;
      if (id === current || this.pinned(id)) continue;
      total -= thread.bytes;
      this.threads.delete(id);
    }
  }

  /** The sequence number of the last entry of a conversation, 0 when it has none (or it is not in memory: ask `read`). */
  lastSeq(threadId: ThreadId): number {
    return this.threads.get(threadId)?.last ?? 0;
  }

  epochOf(threadId: ThreadId): string | null {
    return this.threads.get(threadId)?.epoch ?? null;
  }

  /**
   * Whether a read from this place is complete from memory: the place is in this journal, and nothing after it has gone from memory.
   * False for a place past the end, for one from another epoch, and for a conversation that is not in memory.
   */
  covers(threadId: ThreadId, cursor: JournalCursor | number): boolean {
    const place: JournalCursor = typeof cursor === "number" ? { seq: cursor } : cursor;
    const thread = this.threads.get(threadId);
    if (!thread) return false;
    if (place.seq > 0 && place.epoch !== thread.epoch) return false;
    if (place.seq > thread.last) return false;
    const oldest = thread.entries[0]?.seq ?? thread.last + 1;
    return place.seq >= oldest - 1;
  }

  /**
   * What was recorded after a place (`0` for all of it), oldest first, at most `limit` entries; what has gone from memory is read
   * from the store. A place from another epoch, or past the end, is not a place in this journal: the read says `reset` and begins
   * at the start. Pictures still kept are put back where they were.
   */
  async read(threadId: ThreadId, cursor: JournalCursor | number = 0, limit = DEFAULT_PAGE_LIMIT): Promise<JournalPage> {
    await this.open(threadId);
    const place: JournalCursor = typeof cursor === "number" ? { seq: cursor } : cursor;
    const thread = this.threads.get(threadId);
    if (!thread) return { entries: [], epoch: null, lastSeq: 0, more: false, reset: place.seq > 0 };
    thread.touchedAt = this.now();
    this.threads.delete(threadId);
    this.threads.set(threadId, thread);
    const valid = place.seq === 0 || (place.epoch === thread.epoch && place.seq <= thread.last);
    const after = valid ? place.seq : 0;
    if (after >= thread.last) return { entries: [], epoch: thread.epoch, lastSeq: thread.last, more: false, reset: !valid };
    const oldest = thread.entries[0]?.seq ?? thread.last + 1;
    let entries: JournalEntry[];
    if (after + 1 >= oldest) {
      entries = thread.entries.filter((entry) => entry.seq > after).slice(0, limit);
    } else if (this.store) {
      entries = [...(await this.store.read(threadId, after, limit))];
    } else {
      // Nothing but memory, and what was asked for has gone from it: begin where it begins.
      entries = thread.entries.slice(0, limit);
    }
    entries = entries.map((entry) => ({ ...entry, event: restore(entry.event, this.pictures) as AgentEvent }));
    const reached = entries.length > 0 ? entries[entries.length - 1]!.seq : after;
    return { entries, epoch: thread.epoch, lastSeq: thread.last, more: reached < thread.last, reset: !valid };
  }

  /** All of a conversation's entries, oldest first. */
  async readAll(threadId: ThreadId): Promise<JournalEntry[]> {
    const all: JournalEntry[] = [];
    let cursor: JournalCursor = { seq: 0 };
    for (;;) {
      const page = await this.read(threadId, cursor);
      all.push(...page.entries);
      const reached = page.entries.length > 0 ? page.entries[page.entries.length - 1]!.seq : cursor.seq;
      if (!page.more || reached === cursor.seq) return all;
      cursor = { epoch: page.epoch ?? undefined, seq: reached };
    }
  }

  threadIds(): ThreadId[] {
    return [...this.threads.keys()];
  }

  /**
   * Let go of what is old: the conversations nothing was written to for longer than `maxAgeMs` go from the store (a deleted conversation
   * the host was never told of, one long forgotten). A conversation with a turn running is never old. Says how many went.
   */
  async sweepOld(maxAgeMs: number): Promise<number> {
    if (!this.store?.sweep) return 0;
    try {
      return await this.store.sweep(maxAgeMs, this.now());
    } catch {
      return 0;
    }
  }

  /** Drop a conversation (the person deleted it), in its store too. Its journal begins again, under a new epoch, if it is written to later. */
  async forget(threadId: ThreadId): Promise<void> {
    this.threads.delete(threadId);
    await this.store?.remove?.(threadId);
  }
}

/** The turns a conversation's entries leave open: started, and neither completed nor discarded. */
export function openTurnIds(entries: readonly JournalEntry[]): string[] {
  const open = new Set<string>();
  for (const { event } of entries) {
    if (event.type === "turn.started") open.add(event.turnId);
    else if (event.type === "turn.completed" || event.type === "turn.discarded") open.delete(event.turnId);
  }
  return [...open];
}
