import type { AgentEvent, UserInputPart } from "@/agent/contracts";
import { HEARTH_DEFAULT_CODEX_MODEL } from "@/agent/default-model";

export interface RehearsalEvent {
  atMs: number;
  event: AgentEvent;
}

interface RehearsalSeedInput {
  threadId: string;
  turnId: string;
  parts?: UserInputPart[];
  model?: string;
  effort?: string;
}

export function parseRehearsalJsonl(raw: string): RehearsalEvent[] {
  const out: RehearsalEvent[] = [];
  let fallback = 0;
  for (const line of raw.split(/\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parsed = JSON.parse(trimmed) as { atMs?: number; event?: AgentEvent } & AgentEvent;
    if (parsed.event && typeof parsed.event === "object" && "type" in parsed.event) {
      out.push({ atMs: parsed.atMs ?? fallback, event: parsed.event });
    } else if ("type" in parsed) {
      out.push({ atMs: fallback, event: parsed as AgentEvent });
    }
    fallback += 80;
  }
  return out;
}

function remapRehearsalEvents(
  events: RehearsalEvent[],
  threadId: string,
  turnId: string,
): RehearsalEvent[] {
  return events.map((row) => ({
    atMs: row.atMs,
    event: remapEventIds(row.event, threadId, turnId),
  }));
}

/** Ensure a rehearsal stream looks like a fresh thread, not a truncated log. */
export function seedRehearsalTurn(events: RehearsalEvent[], seed: RehearsalSeedInput): RehearsalEvent[] {
  const remapped = remapRehearsalEvents(events, seed.threadId, seed.turnId);
  const hasThreadStart = remapped.some((row) => row.event.type === "thread.started");
  const hasUser = remapped.some((row) => {
    if (row.event.type !== "item.started" && row.event.type !== "item.completed") return false;
    return row.event.item.type === "userMessage";
  });
  const t0 = remapped[0]?.atMs ?? 0;
  const prefix: RehearsalEvent[] = [];
  if (!hasThreadStart) {
    prefix.push({
      atMs: Math.max(0, t0 - 2),
      event: {
        type: "thread.started",
        threadId: seed.threadId,
        providerThread: { provider: "codex", id: "rehearsal" },
        model: seed.model ?? HEARTH_DEFAULT_CODEX_MODEL,
        effort: seed.effort ?? "medium",
      },
    });
  }
  const parts = seed.parts?.filter((part) => part.type !== "text" || part.text.trim()) ?? [];
  if (!hasUser && parts.length > 0) {
    const atMs = Math.max(0, t0 - 1);
    prefix.push({
      atMs,
      event: {
        type: "item.started",
        threadId: seed.threadId,
        turnId: seed.turnId,
        atMs,
        item: { type: "userMessage", id: "it_user_rehearsal", parts },
      },
    });
  }
  return prefix.length ? [...prefix, ...remapped] : remapped;
}

function remapEventIds(event: AgentEvent, threadId: string, turnId: string): AgentEvent {
  if (!("threadId" in event)) return event;
  const next = { ...event, threadId } as AgentEvent;
  if ("turnId" in next && typeof next.turnId === "string") {
    (next as { turnId: string }).turnId = turnId;
  }
  return next;
}

/** Default pause between thinking / tool-start events during studio playback. */
const DEFAULT_REHEARSAL_ACTIVITY_GAP_MS = 500;

interface PlayRehearsalOptions {
  speed?: number;
  minItemStartedGapMs?: number;
  signal?: AbortSignal;
}

function rehearsalSpeed(speed: number | undefined): number {
  if (speed === Number.POSITIVE_INFINITY) return Number.POSITIVE_INFINITY;
  return speed && speed > 0 ? speed : 1;
}

function defaultActivityGapMs(explicit: number | undefined): number {
  if (explicit !== undefined) return Math.max(0, explicit);
  if (typeof process !== "undefined" && process.env.VITEST) return 0;
  return DEFAULT_REHEARSAL_ACTIVITY_GAP_MS;
}

function isRehearsalActivityStart(event: AgentEvent): boolean {
  return event.type === "item.started" || event.type === "tool.call";
}

/** Play timestamps that keep recorded order, scaled by speed, with a floor between activity starts. */
export function rehearsalPlayTimes(
  events: RehearsalEvent[],
  options: { speed?: number; minItemStartedGapMs?: number } = {},
): number[] {
  const speed = rehearsalSpeed(options.speed);
  const minGap = defaultActivityGapMs(options.minItemStartedGapMs);
  const scaledGap = speed === Number.POSITIVE_INFINITY ? 0 : minGap / speed;
  let lastRecorded = events[0]?.atMs ?? 0;
  let playMs = 0;
  let lastActivityPlay = Number.NEGATIVE_INFINITY;
  const times: number[] = [];
  for (const row of events) {
    const recordedDelta =
      speed === Number.POSITIVE_INFINITY ? 0 : Math.max(0, (row.atMs - lastRecorded) / speed);
    playMs += recordedDelta;
    if (isRehearsalActivityStart(row.event) && Number.isFinite(lastActivityPlay)) {
      const padded = lastActivityPlay + scaledGap;
      if (playMs < padded) playMs = padded;
    }
    if (isRehearsalActivityStart(row.event)) lastActivityPlay = playMs;
    times.push(playMs);
    lastRecorded = row.atMs;
  }
  return times;
}

export async function playRehearsal(
  events: RehearsalEvent[],
  emit: (event: AgentEvent) => void,
  options: PlayRehearsalOptions = {},
): Promise<void> {
  const times = rehearsalPlayTimes(events, options);
  const wall0 = Date.now();
  for (let i = 0; i < events.length; i += 1) {
    if (options.signal?.aborted) return;
    const wait = Math.max(0, times[i]! - (Date.now() - wall0));
    if (wait > 0) await sleep(wait, options.signal);
    if (options.signal?.aborted) return;
    emit(events[i]!.event);
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}
