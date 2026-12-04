"use client";

import { createContext, useCallback, useContext, useEffect, useSyncExternalStore } from "react";

/**
 * The turn the pointer is over. A turn's answer and its footer are separate rows of the list, so the footer (copy,
 * the time) learns from here that its answer is being pointed at. Only the footers of the turn that changed re-render.
 */
let hoveredTurn: string | null = null;
const hoverListeners = new Set<() => void>();

export function setHoveredTurn(turnId: string | null): void {
  if (hoveredTurn === turnId) return;
  hoveredTurn = turnId;
  for (const listener of hoverListeners) listener();
}

/**
 * Marks the turn as pointed at while a row of it is mounted under the pointer, and lets go when that row goes away
 * (scrolled out of the list, a mode change): an unmounted row never hears the pointer leave.
 */
export function useTurnPointer(turnId: string, active = true): { onPointerEnter: () => void; onPointerLeave: () => void } {
  useEffect(
    () => () => {
      if (hoveredTurn === turnId) setHoveredTurn(null);
    },
    [turnId],
  );
  return {
    onPointerEnter: () => {
      if (active) setHoveredTurn(turnId);
    },
    onPointerLeave: () => {
      if (active && hoveredTurn === turnId) setHoveredTurn(null);
    },
  };
}

export function useTurnHovered(turnId: string): boolean {
  const subscribe = useCallback((listener: () => void) => {
    hoverListeners.add(listener);
    return () => {
      hoverListeners.delete(listener);
    };
  }, []);
  return useSyncExternalStore(
    subscribe,
    () => hoveredTurn === turnId,
    () => false,
  );
}

export interface TimelineRowHandlers {
  onRevertTurn?: (turnId: string) => void;
  latestTurnId?: string;
  onAnswer?: (requestId: string, answers: Record<string, { answers: string[] }>) => void;
  onRetry?: (turnId?: string) => void;
  onSwitchCapacity?: (turnId?: string) => void;
  capacitySwitch?: { id: string; displayName: string };
  onHoverIds?: (ids: string[] | null) => void;
  onClickIds?: (ids: string[]) => void;
  onLoadEarlier?: () => void;
  /** The layout offers switching model when one is at capacity (the error row's own button). */
  switchAtCapacity?: boolean;
}

/**
 * Shared row state, read through context like T3 Code's TimelineRowCtx so
 * rows stay memoized: a streamed frame re-renders only the row that changed,
 * and opening one group re-renders only the rows that can open.
 */
export interface TimelineDisclosure {
  expandedGroupIds: ReadonlySet<string>;
  expandedFoldIds: ReadonlySet<string>;
  /** Long messages the person opened in full, and steps showing their pictures. */
  openDetailIds: ReadonlySet<string>;
  onToggleGroup: (id: string) => void;
  onToggleFold: (id: string) => void;
  onToggleDetail: (id: string) => void;
  /** Where each steps box was scrolled, so it reopens there after leaving the screen. */
  stepScroll: Map<string, number>;
}

export const TIMELINE_FOLLOW_END_EVENT = "hearth:timeline-follow-end";

/** The person just sent something: the timeline goes back to following its end. */
export function followTimelineEnd(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(TIMELINE_FOLLOW_END_EVENT));
}

const NO_IDS: ReadonlySet<string> = new Set();
const noop = () => undefined;

export const TimelineHandlersContext = createContext<TimelineRowHandlers>({});

export const TimelineDisclosureContext = createContext<TimelineDisclosure>({
  expandedGroupIds: NO_IDS,
  expandedFoldIds: NO_IDS,
  openDetailIds: NO_IDS,
  onToggleGroup: noop,
  onToggleFold: noop,
  onToggleDetail: noop,
  stepScroll: new Map(),
});

export function useTimelineDisclosure(): TimelineDisclosure {
  return useContext(TimelineDisclosureContext);
}
