"use client";

import { uniqueIds } from "@/editor/element-visibility";
import { useEditorStore } from "@/editor/store";

/** Arrivals in this window count as one burst. */
const AGENT_BURST_WINDOW_MS = 280;
/** Isolated tools animate one-by-one; more than this in the window share a frame. */
const AGENT_BURST_LIMIT = 10;

let arrivals: number[] = [];
let pendingAdded: string[] = [];
let pendingChanged: string[] = [];
let flushRaf = 0;
let changedTimer: number | undefined;

export function noteAgentBurst(): { count: number; rateLimited: boolean } {
  const now = performance.now();
  arrivals.push(now);
  arrivals = arrivals.filter((t) => now - t < AGENT_BURST_WINDOW_MS);
  const count = arrivals.length;
  return { count, rateLimited: count > AGENT_BURST_LIMIT };
}

export function scheduleAgentDraw(addedIds: readonly string[], changedIds: readonly string[]): void {
  if (addedIds.length === 0 && changedIds.length === 0) return;
  pendingAdded.push(...addedIds);
  pendingChanged.push(...changedIds);
  if (typeof window === "undefined") {
    flushAgentDraw();
    return;
  }
  // New geometry should appear immediately. Repeated changes already repaint
  // the live plan; debounce their accent pulse so it does not cause a second
  // whole-canvas commit after every streamed edit.
  if (addedIds.length > 0) {
    if (flushRaf) return;
    flushRaf = window.requestAnimationFrame(() => {
      flushRaf = 0;
      if (changedTimer !== undefined) window.clearTimeout(changedTimer);
      changedTimer = undefined;
      flushAgentDraw();
    });
    return;
  }
  if (changedTimer !== undefined) window.clearTimeout(changedTimer);
  changedTimer = window.setTimeout(() => {
    changedTimer = undefined;
    flushAgentDraw();
  }, 220);
}

function flushAgentDraw(): void {
  const added = uniqueIds(pendingAdded);
  const changed = uniqueIds(pendingChanged);
  pendingAdded = [];
  pendingChanged = [];
  const store = useEditorStore.getState();
  if (added.length) store.addAgentHighlights(added, "added");
  if (changed.length) store.addAgentHighlights(changed, "changed");
}
