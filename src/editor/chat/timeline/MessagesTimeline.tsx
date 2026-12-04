"use client";

import { LegendList, type LegendListRef } from "@legendapp/list/react";
import { ChevronDownIcon } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, memo } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { useCanvasEffects } from "@/editor/canvas/agent-effects";
import { useActions, useProfile } from "@/shell/LayoutProvider";
import { usePrefersReducedMotion } from "@/editor/experience/motion";
import { useEditorStore } from "@/editor/store";
import { JUMP_TO_LATEST } from "./copy";
import {
  collapseRevertedRows,
  expandFoldedWork,
  lastSettledTurnId,
  latestRowTurnId,
  mergeTurnMeta,
  resolveTimelineIsAtEnd,
  scrollFollowStep,
  simplifyRows,
  timelineIsLive,
  type DisplayRow,
} from "./MessagesTimeline.logic";
import { TimelineListFooter, TimelineRowView } from "./rows";
import {
  TIMELINE_FOLLOW_END_EVENT,
  TimelineDisclosureContext,
  TimelineHandlersContext,
  type TimelineDisclosure,
  type TimelineRowHandlers,
} from "./timeline-context";
import type { TimelineRow } from "./types";
import "./timeline.css";

interface MessagesTimelineProps {
  rows: TimelineRow[];
  onRevertTurn?: (turnId: string) => void;
  onAnswer?: (requestId: string, answers: Record<string, { answers: string[] }>) => void;
  onRetry?: (turnId?: string) => void;
  onSwitchCapacity?: (turnId?: string) => void;
  capacitySwitch?: { id: string; displayName: string };
  onHoverIds?: (ids: string[] | null) => void;
  onClickIds?: (ids: string[]) => void;
  onLoadEarlier?: () => void;
}

// T3 Code's end-follow triggers. `layout` keeps the end in view when the
// viewport itself shrinks, as when the composer grows a line or gains a
// picture; the footer is a fixed spacer and never needs it.
const MAINTAIN_SCROLL_AT_END = {
  animated: false,
  on: { dataChange: true, itemLayout: true, layout: true, footerLayout: false },
} as const;
// While the AI writes, each landed paragraph glides into view instead of
// jumping. Thread opens and settles keep the instant variant.
const MAINTAIN_SCROLL_AT_END_SMOOTH = { ...MAINTAIN_SCROLL_AT_END, animated: true } as const;
// Scrolling to an item that is not in the list resolves without moving, and
// starting it drops any follow scroll LegendList still has queued.
const SCROLL_CANCEL_SENTINEL = Symbol("timeline-scroll-cancel") as unknown as DisplayRow;

function toggled(current: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(current);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export const MessagesTimeline = memo(function MessagesTimeline({
  rows,
  onRevertTurn,
  onAnswer,
  onRetry,
  onSwitchCapacity,
  capacitySwitch,
  onHoverIds,
  onClickIds,
  onLoadEarlier,
}: MessagesTimelineProps) {
  const canvasEffects = useCanvasEffects();
  const plain = useProfile().timeline === "plain";
  const switchAtCapacity = useActions().has("ai.switch-at-capacity");
  const reducedMotion = usePrefersReducedMotion();
  const listRef = useRef<LegendListRef | null>(null);
  // Live-follow mirrors T3 Code: stay pinned to the live edge while the AI
  // works, and stop only when the person scrolls away to read. The boolean
  // gates LegendList's own maintainScrollAtEnd, so it flips off on the
  // gesture itself; a scroll event alone never turns it off.
  const [liveFollowEnabled, setLiveFollowEnabled] = useState(true);
  const [showJump, setShowJump] = useState(false);
  const showJumpTimerRef = useRef<number | null>(null);
  const liveFollowRef = useRef(true);
  const [expandedGroupIds, setExpandedGroupIds] = useState<ReadonlySet<string>>(() => new Set());
  const [expandedFoldIds, setExpandedFoldIds] = useState<ReadonlySet<string>>(() => new Set());
  const [openDetailIds, setOpenDetailIds] = useState<ReadonlySet<string>>(() => new Set());
  const [stepScroll] = useState(() => new Map<string, number>());
  const revertedKey = useEditorStore((s) =>
    Object.values(s.agentTurns)
      .filter((turn) => turn.reverted)
      .map((turn) => turn.turnId)
      .sort()
      .join("\0"),
  );
  const revertedTurnIds = useMemo(
    () => new Set(revertedKey ? revertedKey.split("\0") : []),
    [revertedKey],
  );

  useLayoutEffect(() => {
    liveFollowRef.current = liveFollowEnabled;
  }, [liveFollowEnabled]);

  // Callbacks from the chat change identity on every streamed frame. Rows read
  // them through one stable set of wrappers instead, so a frame of new text
  // re-renders the row that grew and nothing else.
  const latest = useRef({ onRevertTurn, onAnswer, onRetry, onSwitchCapacity, onHoverIds, onClickIds, onLoadEarlier, canvasEffects });
  useLayoutEffect(() => {
    latest.current = { onRevertTurn, onAnswer, onRetry, onSwitchCapacity, onHoverIds, onClickIds, onLoadEarlier, canvasEffects };
  });
  const stable = useMemo(
    () => ({
      onRevertTurn: (turnId: string) => latest.current.onRevertTurn?.(turnId),
      onAnswer: (requestId: string, answers: Record<string, { answers: string[] }>) =>
        latest.current.onAnswer?.(requestId, answers),
      onRetry: (turnId?: string) => latest.current.onRetry?.(turnId),
      onSwitchCapacity: (turnId?: string) => latest.current.onSwitchCapacity?.(turnId),
      onHoverIds: (ids: string[] | null) => {
        const { onHoverIds: hover, canvasEffects: effects } = latest.current;
        if (hover) hover(ids);
        else effects.onHover(ids ?? []);
      },
      onClickIds: (ids: string[]) => {
        const { onClickIds: click, canvasEffects: effects } = latest.current;
        if (click) click(ids);
        else effects.onClick(ids);
      },
      onLoadEarlier: () => latest.current.onLoadEarlier?.(),
    }),
    [],
  );
  const hasRevert = Boolean(onRevertTurn);
  const hasAnswer = Boolean(onAnswer);
  const hasRetry = Boolean(onRetry);
  const hasSwitchCapacity = Boolean(onSwitchCapacity);
  const hasLoadEarlier = Boolean(onLoadEarlier);

  const visibleRows = useMemo(
    () => (hasLoadEarlier ? rows : rows.filter((row) => row.kind !== "load-earlier")),
    [hasLoadEarlier, rows],
  );
  const settledRows = useMemo(
    () => collapseRevertedRows(visibleRows, revertedTurnIds),
    [revertedTurnIds, visibleRows],
  );
  const modeRows = useMemo(() => (plain ? simplifyRows(settledRows) : mergeTurnMeta(settledRows)), [settledRows, plain]);
  const displayRows = useMemo(() => expandFoldedWork(modeRows, expandedFoldIds), [expandedFoldIds, modeRows]);
  const latestTurnId = useMemo(() => lastSettledTurnId(displayRows), [displayRows]);
  const live = useMemo(() => timelineIsLive(displayRows), [displayRows]);

  // The caller builds this target afresh on every streamed frame; keyed by
  // its values it no longer re-renders every row.
  const capacityId = capacitySwitch?.id;
  const capacityName = capacitySwitch?.displayName;
  const stableCapacitySwitch = useMemo(
    () => (capacityId === undefined ? undefined : { id: capacityId, displayName: capacityName ?? "" }),
    [capacityId, capacityName],
  );

  const handlers = useMemo<TimelineRowHandlers>(
    () => ({
      onRevertTurn: hasRevert ? stable.onRevertTurn : undefined,
      latestTurnId,
      onAnswer: hasAnswer ? stable.onAnswer : undefined,
      onRetry: hasRetry ? stable.onRetry : undefined,
      onSwitchCapacity: hasSwitchCapacity ? stable.onSwitchCapacity : undefined,
      capacitySwitch: stableCapacitySwitch,
      onHoverIds: stable.onHoverIds,
      onClickIds: stable.onClickIds,
      onLoadEarlier: hasLoadEarlier ? stable.onLoadEarlier : undefined,
      switchAtCapacity,
    }),
    [stableCapacitySwitch, hasAnswer, hasLoadEarlier, hasRetry, hasRevert, hasSwitchCapacity, latestTurnId, switchAtCapacity, stable],
  );

  // A row opened at the end keeps the end in view while it re-measures;
  // anywhere else the row holds its place (T3 Code disclosure settle).
  const pinFrameRef = useRef<number | null>(null);
  const pinEndAfterDisclosure = useCallback(() => {
    const atEnd = resolveTimelineIsAtEnd(listRef.current?.getState?.()) === true;
    if (!atEnd) return;
    if (pinFrameRef.current !== null) cancelAnimationFrame(pinFrameRef.current);
    const pin = () => {
      if (!liveFollowRef.current) return;
      const node = listRef.current?.getScrollableNode?.() as unknown as HTMLElement | null;
      if (node) node.scrollTop = node.scrollHeight;
    };
    pinFrameRef.current = requestAnimationFrame(() => {
      pin();
      pinFrameRef.current = requestAnimationFrame(() => {
        pinFrameRef.current = null;
        pin();
      });
    });
  }, []);
  useEffect(() => () => {
    if (pinFrameRef.current !== null) cancelAnimationFrame(pinFrameRef.current);
  }, []);

  const onToggleGroup = useCallback((id: string) => {
    pinEndAfterDisclosure();
    setExpandedGroupIds((current) => toggled(current, id));
  }, [pinEndAfterDisclosure]);
  const onToggleFold = useCallback((id: string) => {
    pinEndAfterDisclosure();
    setExpandedFoldIds((current) => toggled(current, id));
  }, [pinEndAfterDisclosure]);
  const onToggleDetail = useCallback((id: string) => {
    pinEndAfterDisclosure();
    setOpenDetailIds((current) => toggled(current, id));
  }, [pinEndAfterDisclosure]);

  const disclosure = useMemo<TimelineDisclosure>(
    () => ({
      expandedGroupIds,
      expandedFoldIds,
      openDetailIds,
      onToggleGroup,
      onToggleFold,
      onToggleDetail,
      stepScroll,
    }),
    [expandedFoldIds, expandedGroupIds, onToggleDetail, onToggleFold, onToggleGroup, openDetailIds, stepScroll],
  );

  // No closure dependencies: rows read shared state from context, which
  // reaches through LegendList's memoized containers.
  const renderItem = useCallback(
    ({ item }: { item: DisplayRow }) => (
      <div className="mx-auto w-full min-w-0 max-w-3xl overflow-x-clip">
        <TimelineRowView row={item} />
      </div>
    ),
    [],
  );

  const keyExtractor = useCallback((item: DisplayRow) => item.id, []);

  const cancelPendingShowJump = useCallback(() => {
    if (showJumpTimerRef.current !== null) {
      window.clearTimeout(showJumpTimerRef.current);
      showJumpTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => cancelPendingShowJump(), [cancelPendingShowJump]);

  // Debounce *showing* the pill so it does not flash while the list settles
  // its first scroll to the end. Hiding is always immediate.
  const scheduleShowJump = useCallback(() => {
    if (showJumpTimerRef.current !== null) return;
    showJumpTimerRef.current = window.setTimeout(() => {
      showJumpTimerRef.current = null;
      setShowJump(true);
    }, 150);
  }, []);

  const followEnd = useCallback(() => {
    liveFollowRef.current = true;
    cancelPendingShowJump();
    setShowJump(false);
    setLiveFollowEnabled(true);
  }, [cancelPendingShowJump]);

  const endFrameRef = useRef<number | null>(null);
  const cancelQueuedFollow = useCallback(() => {
    if (endFrameRef.current !== null) cancelAnimationFrame(endFrameRef.current);
    endFrameRef.current = null;
    if (pinFrameRef.current !== null) cancelAnimationFrame(pinFrameRef.current);
    pinFrameRef.current = null;
  }, []);
  useEffect(() => cancelQueuedFollow, [cancelQueuedFollow]);

  const breakFollowForUserNavigation = useCallback(() => {
    // A frame queued by a send, "Jump to latest" or an opened row must not
    // pull the view back after the person scrolled away.
    cancelQueuedFollow();
    if (!liveFollowRef.current) {
      scheduleShowJump();
      return;
    }
    liveFollowRef.current = false;
    setLiveFollowEnabled(false);
    // Follow scrolls can sit in LegendList's queue while layout settles and
    // fire later with a stale target, yanking the view back after the person
    // scrolled away. Starting a new scroll drops the queue, and a same-place
    // write halts a glide that is already running.
    void listRef.current?.scrollToItem?.({ item: SCROLL_CANCEL_SENTINEL, animated: false });
    const node = listRef.current?.getScrollableNode?.() as unknown as HTMLElement | null;
    if (node) node.scrollTop = node.scrollTop;
    scheduleShowJump();
  }, [cancelQueuedFollow, scheduleShowJump]);

  const scrollToEnd = useCallback((animated: boolean) => {
    followEnd();
    // Wait a frame so the rows that triggered this are measured first.
    if (endFrameRef.current !== null) cancelAnimationFrame(endFrameRef.current);
    endFrameRef.current = requestAnimationFrame(() => {
      endFrameRef.current = null;
      if (!liveFollowRef.current) return;
      void listRef.current?.scrollToEnd?.({ animated });
    });
  }, [followEnd]);

  const jumpToLatest = useCallback(() => scrollToEnd(!reducedMotion), [reducedMotion, scrollToEnd]);

  const onScroll = useCallback(() => {
    const atEnd = resolveTimelineIsAtEnd(listRef.current?.getState?.());
    const step = scrollFollowStep(liveFollowRef.current, atEnd);
    if (step === "rearm") followEnd();
    else if (step === "show-jump") scheduleShowJump();
    else if (atEnd) {
      cancelPendingShowJump();
      setShowJump(false);
    }
  }, [cancelPendingShowJump, followEnd, scheduleShowJump]);

  // Sending a message always brings the live edge back, even from history.
  // The chat says so the moment it sends (T3 Code scrolls to the end from
  // its send path); a new message row is the fallback for other senders.
  useEffect(() => {
    const onFollow = () => scrollToEnd(false);
    window.addEventListener(TIMELINE_FOLLOW_END_EVENT, onFollow);
    return () => window.removeEventListener(TIMELINE_FOLLOW_END_EVENT, onFollow);
  }, [scrollToEnd]);
  const lastUserId = useMemo(() => {
    for (let index = displayRows.length - 1; index >= 0; index -= 1) {
      if (displayRows[index]?.kind === "user") return displayRows[index]!.id;
    }
    return undefined;
  }, [displayRows]);
  const lastUserIdRef = useRef(lastUserId);
  useEffect(() => {
    if (!lastUserId || lastUserId === lastUserIdRef.current) return;
    lastUserIdRef.current = lastUserId;
    scrollToEnd(false);
  }, [lastUserId, scrollToEnd]);

  // A turn nobody typed, such as Hearth double-checking the plan, starts right
  // after the previous one folded away. Shrinking content can leave the list
  // short of the end, so a following view is pinned explicitly.
  const newestTurnId = useMemo(() => latestRowTurnId(displayRows), [displayRows]);
  const newestTurnIdRef = useRef(newestTurnId);
  useEffect(() => {
    if (newestTurnId === newestTurnIdRef.current) return;
    newestTurnIdRef.current = newestTurnId;
    if (liveFollowRef.current) scrollToEnd(false);
  }, [newestTurnId, scrollToEnd]);

  // Break follow on the gesture itself, before LegendList's
  // maintainScrollAtEnd can re-pin on the next streamed chunk. Only an
  // upward wheel is a navigation intent; wheeling down while following either
  // does nothing (at the end) or moves toward it and re-arms via onScroll.
  useEffect(() => {
    let removeListeners: (() => void) | null = null;
    let frame: number | null = null;
    const attach = (remainingAttempts: number) => {
      frame = requestAnimationFrame(() => {
        frame = null;
        const scrollNode = listRef.current?.getScrollableNode?.() as unknown as HTMLElement | null;
        if (!scrollNode) {
          if (remainingAttempts > 0) attach(remainingAttempts - 1);
          return;
        }
        const contentScrollsUp = () => scrollNode.scrollHeight - scrollNode.clientHeight > 8;
        // The follow re-arm band, not a strict zero: streaming growth makes
        // the end flag flicker for a frame before the follow scroll catches
        // up, and a gesture landing in that window while still pinned must not
        // break follow with no scroll event left to re-arm it.
        const viewportIsAwayFromEnd = () => resolveTimelineIsAtEnd(listRef.current?.getState?.()) === false;
        const nestedScrollConsumesUpward = (target: EventTarget | null) => {
          const elementTarget = target instanceof Element ? target : null;
          if (!elementTarget) return false;
          for (
            let element: Element | null = elementTarget;
            element && element !== scrollNode;
            element = element.parentElement
          ) {
            const html = element as HTMLElement;
            if (html.scrollTop > 0) {
              const overflowY = getComputedStyle(element).overflowY;
              if (overflowY === "auto" || overflowY === "scroll") return true;
            }
          }
          return false;
        };
        const handleWheel = (event: WheelEvent) => {
          if (event.deltaY < 0 && contentScrollsUp() && !nestedScrollConsumesUpward(event.target)) {
            breakFollowForUserNavigation();
          }
        };
        // Touch direction isn't observable here, so break only once the drag
        // has actually carried the viewport out of the end band.
        const handleTouchMove = () => {
          if (viewportIsAwayFromEnd()) breakFollowForUserNavigation();
        };
        // Scrollbar drags produce no wheel/touch events; they are the only
        // pointerdowns whose target is the scroll node itself.
        const handlePointerDown = (event: PointerEvent) => {
          if (event.target === scrollNode && contentScrollsUp()) breakFollowForUserNavigation();
        };
        // Keyboard scrolling bypasses wheel and pointer events entirely;
        // without this the timeline yanks back to the end on the next chunk.
        const handleKeyDown = (event: globalThis.KeyboardEvent) => {
          if (
            !(event.target instanceof Node) ||
            (!scrollNode.contains(event.target) &&
              event.target !== document.body &&
              event.target !== document.documentElement) ||
            event.defaultPrevented ||
            event.isComposing ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey
          ) {
            return;
          }
          if (
            (event.key === "PageUp" || event.key === "Home" || event.key === "ArrowUp") &&
            contentScrollsUp() &&
            !nestedScrollConsumesUpward(event.target)
          ) {
            breakFollowForUserNavigation();
          }
        };
        scrollNode.addEventListener("wheel", handleWheel, { passive: true });
        scrollNode.addEventListener("touchmove", handleTouchMove, { passive: true });
        scrollNode.addEventListener("pointerdown", handlePointerDown, { passive: true });
        document.addEventListener("keydown", handleKeyDown);
        removeListeners = () => {
          scrollNode.removeEventListener("wheel", handleWheel);
          scrollNode.removeEventListener("touchmove", handleTouchMove);
          scrollNode.removeEventListener("pointerdown", handlePointerDown);
          document.removeEventListener("keydown", handleKeyDown);
        };
      });
    };
    attach(12);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      removeListeners?.();
    };
  }, [breakFollowForUserNavigation]);

  const maintainScrollAtEnd = !liveFollowEnabled
    ? false
    : live && !reducedMotion
      ? MAINTAIN_SCROLL_AT_END_SMOOTH
      : MAINTAIN_SCROLL_AT_END;

  return (
    <TimelineHandlersContext value={handlers}>
      <TimelineDisclosureContext value={disclosure}>
        <div
          data-timeline
          data-scroll-mode={liveFollowEnabled ? "following-end" : "free-scrolling"}
          data-timeline-mode={plain ? "simple" : "architect"}
          className="relative h-full min-h-0"
        >
          <LegendList
            ref={listRef}
            data={displayRows}
            renderItem={renderItem}
            keyExtractor={keyExtractor}
            estimatedItemSize={48}
            drawDistance={280}
            // Rows keep small local state (a copied tick, an opened picture);
            // a recycled container would carry it to another message.
            recycleItems={false}
            initialScrollAtEnd
            maintainScrollAtEnd={maintainScrollAtEnd}
            maintainVisibleContentPosition
            maintainScrollAtEndThreshold={1}
            contentInsetEndAdjustment={0}
            ListFooterComponent={TimelineListFooter}
            onScroll={onScroll}
            className="hearth-overlay-scroll h-full min-h-0 overflow-x-hidden overflow-y-auto overscroll-y-contain ps-3 pe-1 [overflow-anchor:none] [scrollbar-gutter:stable]"
          />
          {showJump ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-2 z-20 flex justify-center">
              <Button
                type="button"
                size="xs"
                variant="outline"
                aria-label={JUMP_TO_LATEST}
                onClick={jumpToLatest}
                className={cn(
                  "hearth-jump-latest pointer-events-auto gap-1.5 rounded-full px-3 text-muted-foreground transition-colors duration-(--duration-quick) ease-out hover:text-foreground",
                )}
              >
                <ChevronDownIcon className="size-3.5" aria-hidden />
                {JUMP_TO_LATEST}
              </Button>
            </div>
          ) : null}
        </div>
      </TimelineDisclosureContext>
    </TimelineHandlersContext>
  );
});
