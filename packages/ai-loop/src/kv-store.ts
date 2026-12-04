/**
 * A journal store over a key-value store: IndexedDB in a browser worker (through `idb-keyval`, see `kv-idb.ts`), a `Map` in tests.
 *
 * A conversation is kept as chunks of entries (a write rewrites only the last chunk, so a long conversation does not cost a
 * long write per event) and a small record that says how many chunks there are and the last sequence number. Writes of one
 * conversation go one after another, in the order they were made.
 */
import type { JournalEntry, JournalStore } from "./journal";
import type { ThreadId } from "./ids";

export interface JournalKv {
  /** Every key kept (for the age limit); a store that cannot list has no age limit. */
  keys?(): Promise<string[]>;
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
}

/** Entries per chunk. */
export const KV_CHUNK_SIZE = 32;

interface Meta {
  v: 1;
  chunks: number;
  lastSeq: number;
  epoch: string;
  /** When the last entry was written (ms since 1970): what the age limit goes by. */
  touchedAt?: number;
}

const metaKey = (threadId: ThreadId) => `hearth.journal.${threadId}.meta`;
const chunkKey = (threadId: ThreadId, chunk: number) => `hearth.journal.${threadId}.c${chunk}`;

export class KvJournalStore implements JournalStore {
  private readonly queues = new Map<ThreadId, Promise<unknown>>();
  /** What has been written but is not yet certain to be in the store, so `lastSeq` and `read` never go backwards. */
  private readonly lastKnown = new Map<ThreadId, number>();

  constructor(private readonly kv: JournalKv) {}

  private enqueue<T>(threadId: ThreadId, work: () => Promise<T>): Promise<T> {
    const run = (this.queues.get(threadId) ?? Promise.resolve()).catch(() => undefined).then(work);
    this.queues.set(threadId, run);
    void run.finally(() => { if (this.queues.get(threadId) === run) this.queues.delete(threadId); }).catch(() => undefined);
    return run;
  }

  write(threadId: ThreadId, entries: JournalEntry[], epoch: string): Promise<void> {
    if (entries.length === 0) return Promise.resolve();
    this.lastKnown.set(threadId, Math.max(this.lastKnown.get(threadId) ?? 0, entries[entries.length - 1]!.seq));
    return this.enqueue(threadId, async () => {
      let meta = await this.kv.get<Meta>(metaKey(threadId));
      if (meta && meta.epoch !== epoch) {
        // what is kept belongs to another beginning of this conversation's journal: that beginning is over
        for (let chunk = 0; chunk < meta.chunks; chunk += 1) await this.kv.del(chunkKey(threadId, chunk));
        meta = undefined;
      }
      meta ??= { v: 1 as const, chunks: 0, lastSeq: 0, epoch };
      let chunks = meta.chunks;
      let tail = chunks > 0 ? (await this.kv.get<JournalEntry[]>(chunkKey(threadId, chunks - 1))) ?? [] : [];
      for (const entry of entries) {
        if (entry.seq <= meta.lastSeq) continue; // already kept: a retried write never doubles an entry
        if (chunks === 0 || tail.length >= KV_CHUNK_SIZE) {
          if (chunks > 0) await this.kv.set(chunkKey(threadId, chunks - 1), tail);
          chunks += 1;
          tail = [];
        }
        tail.push(entry);
        meta.lastSeq = entry.seq;
      }
      if (chunks === 0) return;
      await this.kv.set(chunkKey(threadId, chunks - 1), tail);
      await this.kv.set(metaKey(threadId), { v: 1, chunks, lastSeq: meta.lastSeq, epoch, touchedAt: Date.now() } satisfies Meta);
    });
  }

  async lastSeq(threadId: ThreadId): Promise<number> {
    await (this.queues.get(threadId) ?? Promise.resolve()).catch(() => undefined);
    const meta = await this.kv.get<Meta>(metaKey(threadId));
    return Math.max(meta?.lastSeq ?? 0, this.lastKnown.get(threadId) ?? 0);
  }

  async epoch(threadId: ThreadId): Promise<string | null> {
    await (this.queues.get(threadId) ?? Promise.resolve()).catch(() => undefined);
    return (await this.kv.get<Meta>(metaKey(threadId)))?.epoch ?? null;
  }

  async read(threadId: ThreadId, afterSeq: number, limit: number): Promise<JournalEntry[]> {
    await (this.queues.get(threadId) ?? Promise.resolve()).catch(() => undefined);
    const meta = await this.kv.get<Meta>(metaKey(threadId));
    if (!meta || meta.lastSeq <= afterSeq) return [];
    const out: JournalEntry[] = [];
    // Chunk n holds entries n*KV_CHUNK_SIZE+1 ..., so the first chunk to read follows from the cursor.
    for (let chunk = Math.floor(afterSeq / KV_CHUNK_SIZE); chunk < meta.chunks && out.length < limit; chunk += 1) {
      const entries = (await this.kv.get<JournalEntry[]>(chunkKey(threadId, chunk))) ?? [];
      for (const entry of entries) {
        if (entry.seq > afterSeq) out.push(entry);
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  /** Remove the conversations nothing has been written to for longer than `maxAgeMs`. Says how many went. */
  async sweep(maxAgeMs: number, now = Date.now()): Promise<number> {
    if (!this.kv.keys) return 0;
    let removed = 0;
    for (const key of await this.kv.keys()) {
      if (!key.startsWith("hearth.journal.") || !key.endsWith(".meta")) continue;
      const threadId = key.slice("hearth.journal.".length, -".meta".length);
      const meta = await this.kv.get<Meta>(key);
      if (!meta || now - (meta.touchedAt ?? 0) <= maxAgeMs) continue;
      await this.remove(threadId);
      removed += 1;
    }
    return removed;
  }

  async remove(threadId: ThreadId): Promise<void> {
    await this.enqueue(threadId, async () => {
      const meta = await this.kv.get<Meta>(metaKey(threadId));
      for (let chunk = 0; chunk < (meta?.chunks ?? 0); chunk += 1) await this.kv.del(chunkKey(threadId, chunk));
      await this.kv.del(metaKey(threadId));
      this.lastKnown.delete(threadId);
    });
  }
}
