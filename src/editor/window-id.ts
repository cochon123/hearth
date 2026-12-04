"use client";

/**
 * The id this window keeps for its life: kept per tab (session storage), so it is the same after a reload. The house service knows a window by it, so that a window that reloaded in the middle of its own
 * request is still the one that began that request, and is the one asked for its screen. Made once, when first asked for.
 */
let kept: string | null = null;
const KEY = "hearth.window-id";

export function windowId(): string {
  if (kept) return kept;
  try {
    const saved = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(KEY) : null;
    if (saved) return (kept = saved);
  } catch {
    /* no session storage: this page's id lasts as long as the page */
  }
  const made = `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  kept = made;
  try {
    if (typeof sessionStorage !== "undefined") sessionStorage.setItem(KEY, made);
  } catch {
    /* as above */
  }
  return made;
}

/** Tests: forget the id held in memory (the one in session storage stays, as a reload keeps it). */
export function forgetWindowIdForTests(): void {
  kept = null;
}
