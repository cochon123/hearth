"use client";

import { startTransition, useEffect, useState, useSyncExternalStore } from "react";
import type { HouseModel } from "@/core/model/types";
import { noteAgentBurst } from "@/editor/agent-draw";
import { useEditorStore } from "@/editor/store";
import type { AgentHighlight } from "@/editor/store";
import { viewModelOf } from "@/editor/view-line";

function agentTurnOpen(state = useEditorStore.getState()) {
  return state.drawing;
}

/** What is painted is the line the canvases draw (`viewModelOf`, `view-line.ts`): the main line, or the preview of an AI turn working on a branch of it. */
let snapshot: HouseModel = viewModelOf(useEditorStore.getState());
let settledSnapshot: HouseModel = snapshot;
let settledHighlightsSnapshot: AgentHighlight[] = useEditorStore.getState().agentHighlights;
let raf = 0;
let busy = false;
let lastEmitMs = 0;
let paintStartedMs = 0;
let paintIntervalMs = 32;
let lastInputMs = -Infinity;
/** Minimum time between canvas paints while an agent turn is open (~30fps).
 * The per-frame render (not scheduling) is the bottleneck, so during bursts
 * we skip frames and paint the latest model on the next slot instead of
 * falling behind with back-to-back full renders. Idle editing is unthrottled. */
const TURN_PAINT_INTERVAL_MS = 32;
let editorUnsub: (() => void) | null = null;
/**
 * How the latest snapshot should paint. A design pass's streamed revisions
 * render as a transition that typing and other input can interrupt. The
 * person's own edits and house switches render urgently: a drop clears its
 * drag preview in the same update, and a deferred house would paint the
 * pre-drop position for a frame.
 */
let urgent = true;
const listeners = new Set<() => void>();
const settledListeners = new Set<() => void>();

function emit(isUrgent: boolean) {
  urgent = isUrgent;
  for (const listener of listeners) listener();
}

function emitSettled() {
  for (const listener of settledListeners) listener();
}

function pull() {
  raf = 0;
  const next = viewModelOf(useEditorStore.getState());
  if (next === snapshot) {
    busy = false;
    return;
  }
  if (agentTurnOpen()) {
    const now = performance.now();
    const inputPending = (navigator as Navigator & { scheduling?: { isInputPending?: () => boolean } }).scheduling?.isInputPending?.();
    if (now - lastEmitMs < paintIntervalMs || now - lastInputMs < 250 || inputPending) {
      // Skip this frame; the next store event or markPaintedModelIdle
      // reschedules and paints the latest model then.
      raf = requestAnimationFrame(pull);
      return;
    }
    lastEmitMs = now;
  }
  paintStartedMs = performance.now();
  snapshot = next;
  busy = true;
  emit(false);
}

function attachEditor() {
  if (editorUnsub || typeof document === "undefined") return;
  snapshot = viewModelOf(useEditorStore.getState());
  if (!agentTurnOpen() || settledSnapshot.id !== snapshot.id) {
    settledSnapshot = snapshot;
    settledHighlightsSnapshot = useEditorStore.getState().agentHighlights;
  }
  // Typing and opening controls take priority over a live design preview.
  // Canvas gestures still update the camera and selection immediately.
  const noteInput = (event: Event) => {
    if (event.target instanceof Element && !event.target.closest("[data-hearth-canvas]")) {
      lastInputMs = performance.now();
    }
  };
  document.addEventListener("keydown", noteInput, { capture: true, passive: true });
  document.addEventListener("pointerdown", noteInput, { capture: true, passive: true });
  editorUnsub = useEditorStore.subscribe((state, prev) => {
    const shown = viewModelOf(state);
    const shownBefore = viewModelOf(prev);
    if (shown.id !== snapshot.id) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      busy = false;
      paintIntervalMs = TURN_PAINT_INTERVAL_MS;
      snapshot = settledSnapshot = shown;
      settledHighlightsSnapshot = state.agentHighlights;
      emit(true);
      emitSettled();
      return;
    }
    if (!agentTurnOpen(state)) {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      busy = false;
      paintIntervalMs = TURN_PAINT_INTERVAL_MS;
      paintStartedMs = 0;
      if (shown !== snapshot) {
        snapshot = shown;
        lastEmitMs = performance.now();
        emit(true);
      }
      if (
        shown !== settledSnapshot ||
        state.agentHighlights !== settledHighlightsSnapshot
      ) {
        settledSnapshot = shown;
        settledHighlightsSnapshot = state.agentHighlights;
        emitSettled();
      }
      return;
    }
    if (shown === shownBefore) return;
    if (state.agentEditSeq === prev.agentEditSeq) {
      // The person edited mid-pass (a move, an undo): paint it now, with
      // whatever the pass has drawn so far, instead of on the pass's schedule.
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      snapshot = shown;
      emit(true);
      return;
    }
    const burst = noteAgentBurst();
    if (burst.rateLimited && (busy || raf)) {
      return;
    }
    if (busy || raf) return;
    raf = requestAnimationFrame(pull);
  });
}

export function markPaintedModelIdle() {
  if (paintStartedMs && busy) {
    // Spend at most roughly a quarter of the input thread on streamed
    // previews. A large house updates less often, with the latest revision,
    // instead of rendering continuously and starving the surrounding UI.
    const cost = performance.now() - paintStartedMs;
    paintIntervalMs = Math.min(1_000, Math.max(TURN_PAINT_INTERVAL_MS, cost * 4));
  }
  busy = false;
  if (!agentTurnOpen()) return;
  if (viewModelOf(useEditorStore.getState()) === snapshot) return;
  if (raf) return;
  raf = requestAnimationFrame(pull);
}

export function usePaintedModel(): HouseModel {
  // State instead of an external-store read: an external store always renders
  // synchronously, and a pass's revisions must be interruptible. React rebases
  // an urgent update over a pending transition, so a later urgent paint is
  // never overwritten by an earlier streamed one.
  const [model, setModel] = useState(() => {
    attachEditor();
    return snapshot;
  });
  useEffect(() => {
    attachEditor();
    const listener = () => {
      const next = snapshot;
      if (urgent) setModel(next);
      else startTransition(() => setModel(next));
    };
    listeners.add(listener);
    // Catch a revision published between the first render and this effect.
    // The external-store hook would force streamed revisions to render synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Reconcile the external snapshot after subscribing without making streamed updates synchronous.
    setModel((current) => (current === snapshot ? current : snapshot));
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return model;
}

/** Model/highlights published only after an agent turn closes. */
export function useSettledModel(): HouseModel {
  return useSyncExternalStore(
    (onStoreChange) => {
      attachEditor();
      settledListeners.add(onStoreChange);
      return () => settledListeners.delete(onStoreChange);
    },
    () => settledSnapshot,
    () => settledSnapshot,
  );
}

export function useSettledAgentHighlights(): AgentHighlight[] {
  return useSyncExternalStore(
    (onStoreChange) => {
      attachEditor();
      settledListeners.add(onStoreChange);
      return () => settledListeners.delete(onStoreChange);
    },
    () => settledHighlightsSnapshot,
    () => settledHighlightsSnapshot,
  );
}
