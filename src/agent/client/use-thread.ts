"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { AgentEvent, ThreadId, TurnId, UserInputPart } from "@/agent/contracts";
import { newThreadId, newTurnId } from "@/agent/ids";
import { buildDeveloperInstructions, buildHouseContext } from "@/agent/prompt";
import { useExploreStore } from "@/explore/store";
import type { ThreadView } from "@/editor/chat/timeline/project";
import { analysisIsCurrent, useEditorStore } from "@/editor/store";
import { isWholeHouseTurnInput } from "./use-agent";
import { discardServedTurn, isClaimed, openServedTurn, prepareHouseForTurn, revertServedTurn } from "@/editor/served-turns";
import { platform } from "@/platform";
import { experienceProjectId } from "@/editor/experience/recents";
import { useExperienceStore } from "@/editor/experience/store";
import type { ShellThread, ShellThreadStatus } from "@/editor/shell/types";
import type { WorkingThreads } from "./agent-client";
import type { UseAgentResult } from "./use-agent";
import { inJournalOrder, ThreadSession } from "./thread-session";
import { HouseThreadLru } from "./thread-session-cache";
import { createStudioLog, deleteIdbThread, readIdbIndex, writeIdbIndex } from "./persist";
import { shouldPersistEvent } from "./thread-log";
import {
  applyIndexEvent,
  emptyThreadEntry,
  findThreadEntry,
  isThreadIndexEvent,
  sameIndexThread,
  threadDiscussionStarted,
  upsertThreadEntry,
  type ThreadIndexEntry,
  providerThreadOf,
} from "./thread-index";
import { loadAiSettings, toAgentSettings } from "@/editor/ai/settings";

const SEEN_THREAD_ERRORS_KEY = "hearth.thread-error-seen.v1";

function errorSeenKey(projectId: string, threadId: string): string {
  return `${projectId}\u0000${threadId}`;
}

function readSeenThreadErrors(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(SEEN_THREAD_ERRORS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(([, value]) => typeof value === "number" && Number.isFinite(value)),
    );
  } catch {
    return {};
  }
}

function entryErrorAt(entry: ThreadIndexEntry): number {
  // Older saved indexes predate errorAt; updatedAt is their best available marker.
  return entry.errorAt ?? entry.updatedAt;
}

function statusFromEntry(
  entry: ThreadIndexEntry | undefined,
  running: boolean,
  seenErrorAt: number,
): ShellThreadStatus {
  if (running) return "running";
  if (entry?.lastStatus === "failed" && entryErrorAt(entry) > seenErrorAt) return "error";
  if (entry?.lastStatus === "inProgress") return "attention";
  return "idle";
}

function currentProjectStamp(): { projectId: string; projectName: string } {
  const project = useExperienceStore.getState().project;
  const model = useEditorStore.getState().model;
  return {
    projectId: project ? experienceProjectId(project) : model.id,
    projectName: project?.name || model.name,
  };
}

function withProject(entry: ThreadIndexEntry, stamp = currentProjectStamp()): ThreadIndexEntry {
  return {
    ...entry,
    projectId: entry.projectId || stamp.projectId,
    projectName: entry.projectName || stamp.projectName,
  };
}

function toShellThread(
  entry: ThreadIndexEntry,
  runningId: string | null,
  working: WorkingThreads,
  sharedIds: ReadonlySet<string>,
  seenErrors: Record<string, number>,
): ShellThread {
  const stamp = currentProjectStamp();
  const projectId = entry.projectId || stamp.projectId;
  // A pass keeps working while another house is open. Copied houses can share
  // a conversation id; then the house the pass works on says whose it is.
  const houses = working.get(entry.threadId);
  const running =
    (runningId === entry.threadId && projectId === stamp.projectId) ||
    (houses !== undefined && (houses.has(projectId) || !sharedIds.has(entry.threadId)));
  return {
    id: entry.threadId,
    title: entry.title.trim() || "New conversation",
    untitled: !entry.title.trim(),
    updatedAt: entry.updatedAt,
    status: statusFromEntry(
      entry,
      running,
      seenErrors[errorSeenKey(projectId, entry.threadId)] ?? 0,
    ),
    projectId,
    projectName: entry.projectName || stamp.projectName,
  };
}

function commitPendingReverts(session: ThreadSession): TurnId[] {
  const currentId = useEditorStore.getState().model.id;
  const reverted = Object.values(useEditorStore.getState().agentTurns)
    .filter((turn) => turn.reverted && (!turn.modelId || turn.modelId === currentId))
    .map((turn) => turn.turnId);
  if (reverted.length === 0) return [];
  const ids = session.forgetTurns(reverted);
  const rollbackTurnIds = ids.length > 0 ? ids : reverted;
  useEditorStore.getState().commitRevertedTurns(rollbackTurnIds);
  return rollbackTurnIds;
}

function eventFromUnknown(value: unknown): AgentEvent | null {
  if (!value || typeof value !== "object") return null;
  const rec = value as { event?: AgentEvent; type?: string };
  if (rec.event && typeof rec.event === "object" && "type" in rec.event) return rec.event;
  if (typeof rec.type === "string") return rec as AgentEvent;
  return null;
}

/**
 * Timestamp carried by a persisted log row. Desktop rows are `{ atMs, event }`
 * while browser rows are `{ event }` (time lives inside the event, if at all).
 * Returns undefined when the row carries no time so callers can preserve the
 * file mtime instead of falling back to `Date.now()`.
 */
function rowEventTime(row: unknown, event: AgentEvent): number | undefined {
  if (row && typeof row === "object") {
    const outer = (row as { atMs?: unknown }).atMs;
    if (typeof outer === "number" && Number.isFinite(outer)) return outer;
  }
  if ("atMs" in event && typeof event.atMs === "number" && Number.isFinite(event.atMs)) {
    return event.atMs;
  }
  return undefined;
}

/**
 * Replay persisted index events without moving the conversation timestamp.
 * Starts from the file mtime (last activity, including non-index rows) and
 * only moves forward when a replayed row carries an explicit newer timestamp.
 */
export function replayIndexEvents(
  threadId: string,
  lines: unknown[],
  updatedAtMs: number,
  project?: { projectId: string; projectName: string },
): ThreadIndexEntry {
  let entry = emptyThreadEntry(threadId, updatedAtMs, project);
  // In the journal's order, as the conversation itself is read (`inJournalOrder`): a pass saved end first must not read as still at work.
  const rowOf = new Map<AgentEvent, unknown>();
  for (const line of lines) {
    const event = eventFromUnknown(line);
    if (event && isThreadIndexEvent(event)) rowOf.set(event, line);
  }
  for (const event of inJournalOrder([...rowOf.keys()])) {
    const line = rowOf.get(event);
    const at = rowEventTime(line, event);
    const before = entry.updatedAt;
    const next = applyIndexEvent([entry], event, at ?? before)[0] ?? entry;
    // Never let an old replayed row move the timestamp backwards, and never
    // let a missing timestamp (defaulting to `before`) move it either. Clamp
    // to the file mtime floor so the sidebar matches last file activity.
    next.updatedAt = Math.max(next.updatedAt, before, updatedAtMs);
    entry = next;
  }
  entry.updatedAt = Math.max(entry.updatedAt, updatedAtMs);
  return entry;
}

function eventBelongsToProject(
  event: AgentEvent,
  projectId: string,
  activeThreadId: ThreadId,
  entries: readonly ThreadIndexEntry[],
): boolean {
  if (!("threadId" in event) || !event.threadId) return true;
  const owners = [...new Set(
    entries
      .filter((entry) => entry.threadId === event.threadId && entry.projectId)
      .map((entry) => entry.projectId!),
  )];
  if (owners.length === 1) return owners[0] === projectId;
  // Legacy house switches could reuse a thread id. Keep the selected house
  // responsive while those duplicate histories still exist on disk.
  return event.threadId === activeThreadId && currentProjectStamp().projectId === projectId;
}

interface CachedIndexRow {
  signature: string;
  entry: ThreadIndexEntry;
}

interface CachedAggregateIndex {
  rows: Map<string, CachedIndexRow>;
  entries: ThreadIndexEntry[];
  checkedAt: number;
  stale: boolean;
}

const AGGREGATED_INDEX_CACHE_LIMIT = 4;
const AGGREGATED_INDEX_FRESH_MS = 15_000;
const aggregatedIndexCache = new Map<string, CachedAggregateIndex>();
const hydratedSessions = new HouseThreadLru<ThreadSession>(3, 4);

function invalidateAggregatedIndexCache(): void {
  for (const cached of aggregatedIndexCache.values()) cached.stale = true;
}

function touchAggregateCache(key: string, value: CachedAggregateIndex): void {
  aggregatedIndexCache.delete(key);
  aggregatedIndexCache.set(key, value);
  while (aggregatedIndexCache.size > AGGREGATED_INDEX_CACHE_LIMIT) {
    const oldest = aggregatedIndexCache.keys().next().value;
    if (oldest === undefined) break;
    aggregatedIndexCache.delete(oldest);
  }
}

async function loadAggregatedIndex(houseId: string): Promise<ThreadIndexEntry[]> {
  const recentOnDisk = platform().conversations.recent;
  const stamp = currentProjectStamp();
  const { recents, project } = useExperienceStore.getState();
  const houses = recents.length > 0 ? recents : project ? [project] : [];

  if (recentOnDisk) {
    const scope = houses.map((house) => experienceProjectId(house)).sort().join("|");
    const previous = aggregatedIndexCache.get(scope);
    const now = Date.now();
    if (previous && !previous.stale && now - previous.checkedAt < AGGREGATED_INDEX_FRESH_MS) {
      touchAggregateCache(scope, previous);
      return previous.entries;
    }
    const listed = await recentOnDisk.list();
    const nextRows = new Map<string, CachedIndexRow>();
    const entries: ThreadIndexEntry[] = [];
    for (const row of listed) {
      // Stamp by library house id — the same key the switcher and the open
      // house use. Stamping by folder path orphans every conversation.
      const stampForRow = { projectId: row.projectId ?? row.projectPath, projectName: row.projectName };
      const rowKey = `${stampForRow.projectId}\u0000${row.threadId}`;
      const signature = `${row.updatedAtMs}:${row.bytes}:${row.projectPath}:${row.projectName}`;
      const cached = previous?.rows.get(rowKey);
      const entry = cached?.signature === signature
        ? cached.entry
        : replayIndexEvents(
            row.threadId,
            await recentOnDisk.read(row.threadId, row.projectPath),
            row.updatedAtMs,
            stampForRow,
          );
      const stamped = { ...withProject(entry, stampForRow), projectPath: row.projectPath };
      nextRows.set(rowKey, { signature, entry: stamped });
      entries.push(stamped);
    }
    const sorted = entries.sort((a, b) => b.updatedAt - a.updatedAt);
    if (previous && previous.rows.size === nextRows.size && [...nextRows].every(([key, row]) => {
      const old = previous.rows.get(key);
      return old?.signature === row.signature;
    })) {
      previous.checkedAt = now;
      previous.stale = false;
      touchAggregateCache(scope, previous);
      return previous.entries;
    }
    const result = { rows: nextRows, entries: sorted, checkedAt: now, stale: false };
    touchAggregateCache(scope, result);
    return sorted;
  }

  const entries: ThreadIndexEntry[] = [];
  const seen = new Set<string>();
  for (const house of houses) {
    const indexHouseId = house.houseId || (sameHouse(house, stamp) ? houseId : null);
    if (!indexHouseId || seen.has(indexHouseId)) continue;
    seen.add(indexHouseId);
    const stored = await readIdbIndex(indexHouseId);
    const houseStamp = { projectId: experienceProjectId(house), projectName: house.name };
    for (const entry of stored) entries.push(withProject(entry, houseStamp));
  }
  if (entries.length === 0) {
    const stored = await readIdbIndex(houseId);
    return stored.map((entry) => withProject(entry, stamp));
  }
  return entries.sort((a, b) => b.updatedAt - a.updatedAt);
}

function sameHouse(
  house: { path: string | null; houseId?: string; name: string },
  stamp: { projectId: string; projectName: string },
): boolean {
  return experienceProjectId(house) === stamp.projectId || house.name === stamp.projectName;
}

export interface ThreadChromeResult {
  session: ThreadSession;
  agent: UseAgentResult;
  threadId: ThreadId;
  running: boolean;
  stopping: boolean;
  blockingQuestion: boolean;
  hasEarlier: boolean;
  threads: ShellThread[];
  title: string;
  discussionStarted: boolean;
  threadModel?: string;
  threadEffort?: string;
  send: (input: UserInputPart[]) => Promise<TurnId>;
  steer: (input: UserInputPart[]) => Promise<void>;
  stop: () => Promise<void>;
  answer: (requestId: string, answers: Record<string, { answers: string[] }>) => Promise<void>;
  revert: (turnId: TurnId) => void;
  retry: (turnId?: TurnId) => Promise<TurnId | null>;
  loadEarlier: () => Promise<void>;
  newThread: () => ThreadId;
  selectThread: (id: ThreadId, projectId?: string) => void;
  renameThread: (id: ThreadId, title: string, projectId?: string) => void;
  deleteThread: (id: ThreadId, projectId?: string) => void;
}

export interface ThreadStreamResult {
  events: AgentEvent[];
  view: ThreadView;
  running: boolean;
  blockingQuestion: boolean;
  hasEarlier: boolean;
}

export function useThreadChrome(agent: UseAgentResult): ThreadChromeResult {
  const houseId = useEditorStore((s) => s.model.id);
  const recents = useExperienceStore((s) => s.recents);
  const projectPath = useExperienceStore((s) => s.project?.path ?? null);
  const sessionHouseId = currentProjectStamp().projectId;
  const agentClient = agent.client;
  const log = useMemo(() => createStudioLog(houseId, projectPath ?? undefined), [houseId, projectPath]);
  const [threadIdsByProject, setThreadIdsByProject] = useState<Record<string, ThreadId>>(
    () => ({ [sessionHouseId]: newThreadId() }),
  );
  const fallbackThreadId = useMemo(() => {
    void sessionHouseId;
    return newThreadId();
  }, [sessionHouseId]);
  const threadId = threadIdsByProject[sessionHouseId] ?? fallbackThreadId;
  const setThreadId = useCallback((
    next: ThreadId | ((current: ThreadId) => ThreadId),
    ownerId = currentProjectStamp().projectId,
  ) => {
    setThreadIdsByProject((current) => {
      const previous = current[ownerId] ?? (ownerId === sessionHouseId ? fallbackThreadId : newThreadId());
      const id = typeof next === "function" ? next(previous) : next;
      return id === previous && current[ownerId] ? current : { ...current, [ownerId]: id };
    });
  }, [fallbackThreadId, sessionHouseId]);
  const [index, setIndex] = useState<ThreadIndexEntry[]>([]);
  const indexRef = useRef(index);
  const [, bump] = useState(0);
  const [seenErrors, setSeenErrors] = useState<Record<string, number>>(readSeenThreadErrors);
  const housesKey = recents.map((row) => experienceProjectId(row)).join("|");

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(SEEN_THREAD_ERRORS_KEY, JSON.stringify(seenErrors));
    } catch {
      /* Private browsing or storage limits: the current view still clears the alert. */
    }
  }, [seenErrors]);

  useEffect(() => {
    indexRef.current = index;
  }, [index]);

  const sessionFor = useCallback((sessionHouseId: string, threadId: ThreadId, log: ReturnType<typeof createStudioLog>) => {
    const cached = hydratedSessions.get(sessionHouseId, threadId);
    if (cached) return cached;
    const ownsOpenHouse = () => currentProjectStamp().projectId === sessionHouseId;
    const next = new ThreadSession({
      threadId,
      ownerId: sessionHouseId,
      client: agentClient,
      log,
      getSettings: () => toAgentSettings(loadAiSettings()),
      getDeveloperInstructions: () =>
        buildDeveloperInstructions(),
      getHouseContext: () => {
        const s = useEditorStore.getState();
        const explore = s.viewMode === "explore" ? useExploreStore.getState() : null;
        return buildHouseContext(s.model, {
          levelId: s.activeLevelId,
          systemId: s.activeSystemId,
          selection: s.selection,
          issues: s.issues,
          issuesChecking: !analysisIsCurrent(s),
          walkthrough: explore
            ? {
                pose: explore.pose,
                lookingAt: explore.lookingAt,
                picked: explore.picked,
                xrayOn: explore.xray.on,
                xrayLayers: explore.xray.layers,
                panels: explore.panels.map((panel) => ({ id: panel.id, title: panel.title })),
                annotationCount: explore.annotations.length,
              }
            : undefined,
        });
      },
      // Cached sessions outlive this render: read the open house when asked, never the id seen at creation.
      getModelId: () => useEditorStore.getState().model.id,
      beforeTurnStart: async (id, label, modelId, input) => {
        if (!modelId) throw new Error("Open a house before starting a request.");
        try {
          const offline = agentClient.isOfflinePractice();
          const house = await prepareHouseForTurn(modelId, offline);
          if (house !== modelId) throw new Error("Your browser’s version is now a separate house. Open it to ask for another change.");
          if (!await openServedTurn(id, house, label, isWholeHouseTurnInput(input), offline)) {
            throw new Error("Hearth could not start this request. Try again in a moment.");
          }
        } catch (error) {
          agentClient.injectEvent({
            type: "error", threadId, turnId: id, willRetry: false,
            message: error instanceof Error ? error.message : "Wait for the design check to finish before asking again.",
          });
          throw error;
        }
      },
      onTurnCompleted: (id, _status, abandoned) => {
        if (abandoned && isClaimed(id)) discardServedTurn(id);
      },
      onRevert: (id) => {
        if (ownsOpenHouse()) void revertServedTurn(id);
      },
    });
    hydratedSessions.set(sessionHouseId, threadId, next);
    return next;
  }, [agentClient]);
  const session = useMemo(() => sessionFor(sessionHouseId, threadId, log), [sessionFor, sessionHouseId, threadId, log]);

  useEffect(() => {
    session.setEventFilter((event) =>
      eventBelongsToProject(event, sessionHouseId, threadId, indexRef.current),
    );
    session.activateLogOwner();
    void session.hydrate();
  }, [session, sessionHouseId, threadId]);

  useEffect(() => {
    return session.subscribeMeta(() => bump((n) => n + 1));
  }, [session]);

  useEffect(() => {
    agent.client.setLog(log, { fallbackForUnmappedThreads: false });
    return agent.client.onEvent((event) => {
      if (shouldPersistEvent(event)) invalidateAggregatedIndexCache();
      // An effect from the previous house can briefly overlap the next one.
      // Never let it apply live state through a session owned by that house.
      if (useEditorStore.getState().model.id !== houseId) return;
      session.pushEvent(event);
      if ("threadId" in event && event.threadId && isThreadIndexEvent(event)) {
        const eventThreadId = event.threadId;
        // Deleted conversations stay deleted: late host events must not
        // re-add them to the sidebar (or the persisted index) mid-session.
        if (agent.client.isForgotten(eventThreadId)) return;
        const matches = indexRef.current.filter((entry) => entry.threadId === eventThreadId);
        const ownerIds = [...new Set(matches.map((entry) => entry.projectId).filter(Boolean))];
        if (ownerIds.length !== 1 && eventThreadId !== threadId) return;
        setIndex((current) => {
          // Attribute late events to the house that owns the thread, never to
          // whatever house happens to be open when the event arrives. Only
          // brand-new threads (no entry anywhere) inherit the current stamp.
          const owner = matches.find((entry) => entry.projectId === sessionHouseId) ??
            matches[0] ?? current.find((entry) => entry.threadId === eventThreadId);
          const ownerProjectId = owner?.projectId;
          const stamp = ownerProjectId
            ? { projectId: ownerProjectId, projectName: owner.projectName ?? "" }
            : currentProjectStamp();
          const next = applyIndexEvent(current, event, Date.now(), stamp.projectId);
          const updated = ownerProjectId ? next : next.map((entry) =>
            sameIndexThread(entry, eventThreadId, stamp.projectId)
              ? withProject(entry, stamp)
              : entry,
          );
          indexRef.current = updated;
          return updated;
        });
      }
    });
  }, [agent.client, houseId, log, session, sessionHouseId, threadId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const entries = await loadAggregatedIndex(houseId);
      if (cancelled) return;
      indexRef.current = entries;
      setIndex(entries);
      setThreadId((current) => {
        if (entries.some((entry) => sameIndexThread(entry, current, sessionHouseId))) {
          return current;
        }
        // Never jump to another house's conversation. Stay on the current
        // thread (it will be created/stamped on send) or pick this house's
        // most recent thread.
        const mine = entries.filter((entry) =>
          entry.projectId === sessionHouseId &&
          (providerThreadOf(entry) || !entries.some((other) =>
            other.threadId === entry.threadId &&
            other.projectId !== sessionHouseId &&
            providerThreadOf(other),
          )),
        );
        return mine[0]?.threadId ?? current;
      }, sessionHouseId);
    })();
    return () => {
      cancelled = true;
    };
  }, [houseId, log, housesKey, projectPath, sessionHouseId, setThreadId]);

  useEffect(() => {
    const stamp = currentProjectStamp();
    // Persist only this house's stamped threads. Unstamped legacy entries stay
    // visible via display fallback but must not be copied into every house.
    const mine = index.filter((entry) => entry.projectId === stamp.projectId);
    void writeIdbIndex(houseId, mine).catch(() => undefined);
  }, [houseId, index]);

  const state = session.state();
  const running = state.view.running;
  const blockingQuestion = hasBlockingQuestion(state.view);

  const send = useCallback(
    async (input: UserInputPart[]) => {
      const turnId = newTurnId();
      const original = useEditorStore.getState().model.id;
      const target = await prepareHouseForTurn(original, agentClient.isOfflinePractice());
      if (useEditorStore.getState().model.id !== target) {
        const message = "Open the house again before sending this request.";
        useEditorStore.setState({ houseMoveMessage: message });
        throw new Error(message);
      }
      if (target === original) return session.send(input, turnId, commitPendingReverts(session));
      const project = currentProjectStamp().projectId;
      const next = newThreadId();
      setThreadId(next, project);
      const movedSession = sessionFor(project, next, createStudioLog(target));
      return movedSession.send(input, turnId);
    },
    [agentClient, session, sessionFor, setThreadId],
  );

  const steer = useCallback((input: UserInputPart[]) => session.steer(input), [session]);
  const stop = useCallback(() => session.stop(), [session]);
  const answer = useCallback(
    (requestId: string, answers: Record<string, { answers: string[] }>) => session.answer(requestId, answers),
    [session],
  );
  const revert = useCallback((id: TurnId) => session.revert(id), [session]);
  const retry = useCallback(
    (id?: TurnId) => session.retry(id, commitPendingReverts(session)),
    [session],
  );
  const loadEarlier = useCallback(() => session.loadEarlier(), [session]);

  useEffect(() => {
    const entry = findThreadEntry(index, threadId, sessionHouseId);
    if (!entry || entry.lastStatus !== "failed") return;
    const key = errorSeenKey(sessionHouseId, threadId);
    const failedAt = entryErrorAt(entry);
    if ((seenErrors[key] ?? 0) >= failedAt) return;
    queueMicrotask(() => {
      setSeenErrors((current) =>
        (current[key] ?? 0) >= failedAt ? current : { ...current, [key]: failedAt },
      );
    });
  }, [index, seenErrors, sessionHouseId, threadId]);

  const newThread = useCallback(() => {
    const id = newThreadId();
    const stamp = currentProjectStamp();
    setThreadId(id);
    invalidateAggregatedIndexCache();
    setIndex((current) => {
      const next = upsertThreadEntry(current, emptyThreadEntry(id, Date.now(), stamp));
      indexRef.current = next;
      return next;
    });
    return id;
  }, [setThreadId]);

  const selectThread = useCallback((id: ThreadId, projectId?: string) => {
    setThreadId(id, projectId);
  }, [setThreadId]);

  const renameThread = useCallback(
    (id: ThreadId, title: string, projectId?: string) => {
      const stamp = currentProjectStamp();
      const ownerId = projectId || stamp.projectId;
      const existing = findThreadEntry(index, id, ownerId);
      const ownerLog =
        ownerId === sessionHouseId
          ? log
          : createStudioLog(ownerId, existing?.projectPath);
      agent.client.setThreadLog(id, ownerLog);
      setIndex((current) => {
        const entry =
          findThreadEntry(current, id, ownerId) ??
          emptyThreadEntry(id, Date.now(), { projectId: ownerId, projectName: stamp.projectName });
        const next = upsertThreadEntry(current, {
          ...entry,
          title,
          updatedAt: Date.now(),
          projectId: entry.projectId || ownerId,
        });
        indexRef.current = next;
        return next;
      });
      invalidateAggregatedIndexCache();
      agent.client.send({ type: "thread.setTitle", threadId: id, title });
    },
    [agent.client, index, log, sessionHouseId],
  );

  const deleteThread = useCallback(
    (id: ThreadId, projectId?: string) => {
      const stamp = currentProjectStamp();
      const ownerId = projectId || stamp.projectId;
      const ownerPath = index.find((entry) => sameIndexThread(entry, id, ownerId))?.projectPath;
      // Stop a running turn first, then tombstone the id so late host events
      // can neither recreate the log on disk nor re-add the sidebar entry.
      const cachedSession = hydratedSessions.get(ownerId, id);
      if (cachedSession) void cachedSession.stop();
      else agent.client.send({ type: "turn.interrupt", threadId: id });
      const forgetPendingWrites = agent.client.forget(id);
      invalidateAggregatedIndexCache();
      setIndex((current) => {
        const next = current.filter((entry) => !sameIndexThread(entry, id, ownerId));
        indexRef.current = next;
        return next;
      });
      void forgetPendingWrites.then(async () => {
        if (await platform().conversations.remove(id, { projectId: ownerId, ...(ownerPath ? { projectPath: ownerPath } : {}) })) {
          return;
        } else if (ownerId === stamp.projectId && log.remove) {
          await log.remove(id);
        } else {
          await deleteIdbThread(ownerId, id);
        }
      }).catch(() => undefined);
      hydratedSessions.delete(ownerId, id);
      if (id === threadId && ownerId === stamp.projectId) setThreadId(newThreadId());
    },
    [agent.client, index, log, setThreadId, threadId],
  );

  const subscribeWorking = useCallback(
    (listener: () => void) => agentClient.onWorkingChange(listener),
    [agentClient],
  );
  const readWorking = useCallback(() => agentClient.workingThreads(), [agentClient]);
  const working = useSyncExternalStore(subscribeWorking, readWorking, readWorking);

  const threads = useMemo(() => {
    const seen = new Set<string>();
    const sharedIds = new Set<string>();
    for (const entry of index) {
      if (seen.has(entry.threadId)) sharedIds.add(entry.threadId);
      seen.add(entry.threadId);
    }
    return index
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((entry) => toShellThread(entry, running ? threadId : null, working, sharedIds, seenErrors));
  }, [index, running, seenErrors, threadId, working]);

  const currentEntry = findThreadEntry(index, threadId, currentProjectStamp().projectId);
  const title = currentEntry?.title.trim() || "New conversation";
  const discussionStarted =
    running || state.view.turns.length > 0 || threadDiscussionStarted(currentEntry);

  return {
    session,
    agent,
    threadId,
    running,
    stopping: state.stopping,
    blockingQuestion,
    hasEarlier: state.hasEarlier,
    threads,
    title,
    discussionStarted,
    threadModel: currentEntry?.model,
    threadEffort: currentEntry?.effort,
    send,
    steer,
    stop,
    answer,
    revert,
    retry,
    loadEarlier,
    newThread,
    selectThread,
    renameThread,
    deleteThread,
  };
}

export function useThreadStream(session: ThreadSession): ThreadStreamResult {
  const [, bump] = useState(0);
  useEffect(() => {
    let scheduled = 0;
    let cancelled = false;
    const flush = () => {
      scheduled = 0;
      if (!cancelled) bump((n) => n + 1);
    };
    const unsubscribe = session.subscribe(() => {
      // Transport deltas often arrive much faster than the display can paint.
      // T3 Code follows the same principle: collapse the burst to one visible
      // update per animation frame so chat cannot monopolize the main thread.
      if (scheduled) return;
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        scheduled = window.requestAnimationFrame(flush);
      } else {
        scheduled = -1;
        queueMicrotask(flush);
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
      if (scheduled > 0 && typeof window !== "undefined") window.cancelAnimationFrame(scheduled);
    };
  }, [session]);
  const state = session.state();
  return {
    events: state.events,
    view: state.view,
    running: state.view.running,
    blockingQuestion: hasBlockingQuestion(state.view),
    hasEarlier: state.hasEarlier,
  };
}

function hasBlockingQuestion(view: ThreadView): boolean {
  return view.turns.some((turn) => turn.status === "inProgress" && Boolean(turn.questionRequestId));
}
