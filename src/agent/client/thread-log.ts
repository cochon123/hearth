import type { AgentEvent, ThreadId } from "@/agent/contracts";
import { INITIAL_THREAD_USER_TURN_LIMIT, OLDER_THREAD_PAGE_USER_TURN_LIMIT } from "./constants";

export interface ThreadLogLine {
  event: AgentEvent;
  seq?: number;
}

interface ThreadWindow {
  startIndex: number;
  hasEarlier: boolean;
}

export interface ThreadLogStore {
  readAll(threadId: ThreadId): Promise<ThreadLogLine[]>;
  /** Read rows appended after a 1-based log sequence. Adapters may fall back to readAll. */
  readAfter?(threadId: ThreadId, afterSeq: number): Promise<ThreadLogLine[]>;
  append(threadId: ThreadId, events: AgentEvent[]): Promise<void>;
  list?(): Promise<ThreadId[]>;
  /** Drop a conversation so a later reload or late event cannot bring it back. */
  remove?(threadId: ThreadId): Promise<void>;
}

/** Token deltas are live-only; completed items already carry the full text. */
export function shouldPersistEvent(event: AgentEvent): boolean {
  if (event.type === "item.delta") return false;
  if (event.type === "host.ready" || event.type === "host.auth.changed" || event.type === "host.login.pending") {
    return false;
  }
  return true;
}

function userTurnIndexes(events: readonly AgentEvent[]): number[] {
  const indexes: number[] = [];
  for (let i = 0; i < events.length; i++) {
    if (events[i]?.type === "turn.started") indexes.push(i);
  }
  return indexes;
}

export function initialThreadWindow(events: readonly AgentEvent[]): ThreadWindow {
  const indexes = userTurnIndexes(events);
  if (indexes.length <= INITIAL_THREAD_USER_TURN_LIMIT) {
    return { startIndex: 0, hasEarlier: false };
  }
  const startIndex = indexes[indexes.length - INITIAL_THREAD_USER_TURN_LIMIT]!;
  return { startIndex, hasEarlier: startIndex > 0 };
}

export function olderThreadWindow(events: readonly AgentEvent[], currentStart: number): ThreadWindow {
  const earlier = userTurnIndexes(events).filter((index) => index < currentStart);
  if (earlier.length === 0) return { startIndex: 0, hasEarlier: false };
  const take = earlier.slice(-OLDER_THREAD_PAGE_USER_TURN_LIMIT);
  const startIndex = take[0] ?? 0;
  return { startIndex, hasEarlier: startIndex > 0 };
}

const memory = new Map<string, AgentEvent[]>();

function memoryLogKey(houseId: string, threadId: ThreadId): string {
  return `${houseId}:${threadId}`;
}

function memoryAppend(houseId: string, threadId: ThreadId, event: AgentEvent): void {
  const key = memoryLogKey(houseId, threadId);
  const list = memory.get(key) ?? [];
  list.push(event);
  memory.set(key, list);
}

function memoryRead(houseId: string, threadId: ThreadId): AgentEvent[] {
  return [...(memory.get(memoryLogKey(houseId, threadId)) ?? [])];
}

function memoryList(houseId: string): ThreadId[] {
  const prefix = `${houseId}:`;
  const ids: ThreadId[] = [];
  for (const key of memory.keys()) {
    if (key.startsWith(prefix)) ids.push(key.slice(prefix.length));
  }
  return ids;
}

export function resetMemoryLogs(): void {
  memory.clear();
}

export function createMemoryLog(houseId = "memory"): ThreadLogStore {
  return {
    async readAll(threadId) {
      return memoryRead(houseId, threadId).map((event, index) => ({ seq: index + 1, event }));
    },
    async readAfter(threadId, afterSeq) {
      return memoryRead(houseId, threadId)
        .slice(Math.max(0, afterSeq))
        .map((event, index) => ({ seq: afterSeq + index + 1, event }));
    },
    async append(threadId, events) {
      for (const event of events) memoryAppend(houseId, threadId, event);
    },
    async list() {
      return memoryList(houseId);
    },
    async remove(threadId) {
      memory.delete(memoryLogKey(houseId, threadId));
    },
  };
}
