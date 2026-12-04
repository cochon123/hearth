import { useEditorStore } from "@/editor/store";
import type { ViewMode } from "@/editor/view-mode";
import type { Profile } from "@/shell/layout";

/**
 * Where "Leave" goes: 3D, or the view the person was in before they stepped
 * into the walkthrough. Remembered here, outside the walkthrough's own mount,
 * because the switch happens before the overlay exists.
 */

let previous: ViewMode = "three";
let tracked = false;

/** Start remembering view changes. Safe to call from several places; runs once. */
export function trackPreviousView(): void {
  if (tracked || typeof window === "undefined") return;
  tracked = true;
  let last = useEditorStore.getState().viewMode;
  useEditorStore.subscribe((state) => {
    const mode = state.viewMode;
    if (mode === last) return;
    if (mode === "explore" && last !== "explore") previous = last;
    last = mode;
  });
}

/** The view to go back to. */
export function previousView(backFromWalk: Profile["backFromWalk"]): ViewMode {
  if (backFromWalk === "three") return "three";
  return previous === "explore" ? "three" : previous;
}

export function leaveExplore(backFromWalk: Profile["backFromWalk"]): void {
  useEditorStore.getState().setViewMode(previousView(backFromWalk));
}

trackPreviousView();
