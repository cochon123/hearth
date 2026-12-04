import { del, get, keys, set } from "idb-keyval";
import type { AgentEvent, ThreadId } from "@/agent/contracts";
import { platform } from "@/platform";
import { applyIndexEvent, isThreadIndexEvent, type ThreadIndexEntry } from "./thread-index";
import {
  createMemoryLog,
  shouldPersistEvent,
  type ThreadLogLine,
  type ThreadLogStore,
} from "./thread-log";

export const IDB_LOG_CHUNK_SIZE = 32;

export interface PersistKv {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  keys?: () => Promise<IDBValidKey[]>;
}

const idbKv: PersistKv = {
  get: (key) => get(key),
  set: (key, value) => set(key, value),
  del: (key) => del(key),
  keys: () => keys(),
};

interface LogMeta {
  v: 1;
  chunks: number;
  count: number;
}

export function indexKey(houseId: string): string {
  return `hearth.threads.${houseId}`;
}

export function logKey(houseId: string, threadId: ThreadId): string {
  return `hearth.threadlog.${houseId}.${threadId}`;
}

export function logMetaKey(houseId: string, threadId: ThreadId): string {
  return `${logKey(houseId, threadId)}.meta`;
}

export function logChunkKey(houseId: string, threadId: ThreadId, chunk: number): string {
  return `${logKey(houseId, threadId)}.c${chunk}`;
}

function asEvent(value: unknown): AgentEvent | null {
  if (!value || typeof value !== "object") return null;
  const rec = value as { event?: AgentEvent; type?: string };
  if (rec.event && typeof rec.event === "object" && "type" in rec.event) return rec.event;
  if (typeof rec.type === "string") return rec as AgentEvent;
  return null;
}

function eventsFromUnknown(value: unknown): AgentEvent[] {
  if (!Array.isArray(value)) return [];
  return value.map((row) => asEvent(row)).filter((event): event is AgentEvent => event != null);
}

async function deleteIdbLogChunks(
  houseId: string,
  threadId: ThreadId,
  kv: PersistKv,
  metaHint?: LogMeta,
): Promise<void> {
  const root = logKey(houseId, threadId);
  let chunkKeys: string[] = [];
  if (kv.keys) {
    try {
      chunkKeys = (await kv.keys()).filter(
        (key): key is string => {
          if (typeof key !== "string" || !key.startsWith(`${root}.c`)) return false;
          return /^\d+$/.test(key.slice(root.length + 2));
        },
      );
    } catch {
      /* fall back to the saved chunk count */
    }
  }
  if (chunkKeys.length > 0) {
    await Promise.all(chunkKeys.map((key) => kv.del(key).catch(() => undefined)));
    return;
  }

  let meta = metaHint;
  if (!meta) {
    try {
      meta = await kv.get<LogMeta>(logMetaKey(houseId, threadId));
    } catch {
      /* no chunk metadata available */
    }
  }
  const chunks = meta?.v === 1 && Number.isSafeInteger(meta.chunks) && meta.chunks > 0
    ? meta.chunks
    : 0;
  for (let i = 0; i < chunks; i += 1) {
    try {
      await kv.del(logChunkKey(houseId, threadId, i));
    } catch {
      /* continue removing remaining chunks */
    }
  }
}

export function createIdbLog(houseId: string, kv: PersistKv = idbKv): ThreadLogStore {
  const eventCache = new Map<ThreadId, AgentEvent[]>();
  const metaCache = new Map<ThreadId, LogMeta>();
  let indexCache: ThreadIndexEntry[] | undefined;

  async function loadIndex(): Promise<ThreadIndexEntry[]> {
    if (indexCache) return indexCache;
    try {
      indexCache = ((await kv.get(indexKey(houseId))) as ThreadIndexEntry[] | undefined) ?? [];
    } catch {
      indexCache = [];
    }
    return indexCache;
  }

  async function loadEvents(threadId: ThreadId): Promise<AgentEvent[]> {
    const hit = eventCache.get(threadId);
    if (hit) return hit;
    const events = await readChunks(threadId);
    eventCache.set(threadId, events);
    return events;
  }

  async function readChunks(threadId: ThreadId): Promise<AgentEvent[]> {
    try {
      const meta = (await kv.get<LogMeta>(logMetaKey(houseId, threadId))) ?? undefined;
      if (meta?.v === 1 && meta.chunks > 0) {
        metaCache.set(threadId, meta);
        const chunks: AgentEvent[][] = [];
        for (let i = 0; i < meta.chunks; i += 1) {
          chunks.push(eventsFromUnknown(await kv.get(logChunkKey(houseId, threadId, i))));
        }
        return chunks.flat();
      }
      const legacy = eventsFromUnknown(await kv.get(logKey(houseId, threadId)));
      if (legacy.length > 0) {
        await writeChunks(threadId, legacy);
        try {
          await kv.del(logKey(houseId, threadId));
        } catch {
          /* ignore */
        }
        return legacy;
      }
      metaCache.set(threadId, { v: 1, chunks: 0, count: 0 });
      return [];
    } catch {
      return [];
    }
  }

  async function writeChunks(threadId: ThreadId, events: AgentEvent[], previousCount = 0): Promise<void> {
    const prevMeta = metaCache.get(threadId);
    const prevChunks = prevMeta?.chunks ?? 0;
    const nextChunks = events.length === 0 ? 0 : Math.ceil(events.length / IDB_LOG_CHUNK_SIZE);
    const firstDirty =
      events.length === previousCount && previousCount > 0
        ? Math.max(0, nextChunks - 1)
        : Math.max(0, Math.floor(previousCount / IDB_LOG_CHUNK_SIZE));

    for (let i = firstDirty; i < nextChunks; i += 1) {
      const slice = events.slice(i * IDB_LOG_CHUNK_SIZE, (i + 1) * IDB_LOG_CHUNK_SIZE);
      await kv.set(logChunkKey(houseId, threadId, i), slice);
    }
    for (let i = nextChunks; i < prevChunks; i += 1) {
      try {
        await kv.del(logChunkKey(houseId, threadId, i));
      } catch {
        /* ignore */
      }
    }
    const meta: LogMeta = { v: 1, chunks: nextChunks, count: events.length };
    metaCache.set(threadId, meta);
    await kv.set(logMetaKey(houseId, threadId), meta);
  }

  return {
    async readAll(threadId) {
      const events = await loadEvents(threadId);
      return events.map((event, index) => ({ seq: index + 1, event }));
    },
    async readAfter(threadId, afterSeq) {
      const events = await loadEvents(threadId);
      return events.slice(Math.max(0, afterSeq)).map((event, index) => ({ seq: afterSeq + index + 1, event }));
    },
    async append(threadId, events) {
      const persistable = events.filter(shouldPersistEvent);
      if (persistable.length === 0) return;
      try {
        const existing = await loadEvents(threadId);
        const previousCount = existing.length;
        const next = existing.concat(persistable);
        eventCache.set(threadId, next);
        await writeChunks(threadId, next, previousCount);

        const indexEvents = persistable.filter(isThreadIndexEvent);
        if (indexEvents.length === 0) return;
        const index = await loadIndex();
        let updated = index;
        for (const event of indexEvents) updated = applyIndexEvent(updated, event);
        if (updated === index) return;
        indexCache = updated;
        await kv.set(indexKey(houseId), updated);
      } catch {
        /* ignore */
      }
    },
    async list() {
      const index = await loadIndex();
      return index.map((entry) => entry.threadId);
    },
    async remove(threadId) {
      const previousMeta = metaCache.get(threadId);
      eventCache.delete(threadId);
      metaCache.delete(threadId);
      try {
        await deleteIdbLogChunks(houseId, threadId, kv, previousMeta);
        await kv.del(logKey(houseId, threadId));
        await kv.del(logMetaKey(houseId, threadId));
        const index = indexCache ?? (await loadIndex());
        const updated = index.filter((entry) => entry.threadId !== threadId);
        if (updated.length !== index.length || indexCache) {
          indexCache = updated;
          await kv.set(indexKey(houseId), updated);
        }
      } catch {
        /* ignore */
      }
    },
  };
}

function canUseIdb(): boolean {
  return typeof indexedDB !== "undefined";
}

export async function readIdbIndex(houseId: string, kv: PersistKv = idbKv): Promise<ThreadIndexEntry[]> {
  if (!canUseIdb() && kv === idbKv) return [];
  try {
    return ((await kv.get(indexKey(houseId))) as ThreadIndexEntry[] | undefined) ?? [];
  } catch {
    return [];
  }
}

export async function writeIdbIndex(
  houseId: string,
  entries: ThreadIndexEntry[],
  kv: PersistKv = idbKv,
): Promise<void> {
  if (!canUseIdb() && kv === idbKv) return;
  try {
    await kv.set(indexKey(houseId), entries);
  } catch {
    /* private mode / missing indexedDB */
  }
}

export async function deleteIdbThread(
  houseId: string,
  threadId: ThreadId,
  kv: PersistKv = idbKv,
): Promise<void> {
  if (!canUseIdb() && kv === idbKv) return;
  await createIdbLog(houseId, kv).remove?.(threadId);
}

/** Rows of a log read back from the app, as log lines (a row with no `seq` is numbered after `baseSeq`). */
export function toThreadLogLines(rows: unknown[], baseSeq = 0): ThreadLogLine[] {
  return rows.flatMap((row, index) => {
    const event = asEvent(row);
    if (!event) return [];
    const seq = row && typeof row === "object" && typeof (row as { seq?: unknown }).seq === "number"
      ? (row as { seq: number }).seq
      : baseSeq + index + 1;
    return [{ seq, event } satisfies ThreadLogLine];
  });
}

const STUDIO_LOG_CACHE_LIMIT = 8;
const studioLogCache = new Map<string, ThreadLogStore>();

function cacheStudioLog(key: string, create: () => ThreadLogStore): ThreadLogStore {
  const hit = studioLogCache.get(key);
  if (hit) {
    studioLogCache.delete(key);
    studioLogCache.set(key, hit);
    return hit;
  }
  const log = create();
  studioLogCache.set(key, log);
  while (studioLogCache.size > STUDIO_LOG_CACHE_LIMIT) {
    const oldest = studioLogCache.keys().next().value;
    if (oldest === undefined) break;
    studioLogCache.delete(oldest);
  }
  return log;
}

export function createStudioLog(houseId: string, projectPath?: string): ThreadLogStore {
  const cacheKey = `${houseId}\u0000${projectPath ?? ""}`;
  return cacheStudioLog(cacheKey, () => {
    if (typeof window === "undefined") return createMemoryLog(houseId);
    return platform().conversations.log(houseId, projectPath);
  });
}

/** The browser's own log of a house's conversations: IndexedDB, or memory where there is none. */
export function createBrowserLog(houseId: string): ThreadLogStore {
  if (typeof indexedDB === "undefined") return createMemoryLog(houseId);
  return createIdbLog(houseId);
}

function isHearthThreadKey(key: IDBValidKey): key is string {
  return (
    typeof key === "string" &&
    (key.startsWith("hearth.threads.") ||
      key.startsWith("hearth.threadlog.") ||
      key.startsWith("hearth.thread."))
  );
}

export async function clearHearthThreadStorage(kv: PersistKv = idbKv): Promise<void> {
  if (!kv.keys) return;
  try {
    const all = await kv.keys();
    await Promise.all(all.filter(isHearthThreadKey).map((key) => kv.del(key)));
  } catch {
    /* private mode / missing indexedDB */
  }
}
