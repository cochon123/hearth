"use client";

import { useEffect, useRef, useState } from "react";
import { isComposerTarget, isTypingTarget } from "@/editor/shell/keybindings";
import { pickInWalkthrough } from "../pick";
import { useExploreStore } from "../store";
import { useLeaveExplore } from "./use-leave-explore";
import { useExploreUiStore } from "./ui-store";
import { cancelOpenTape, toggleTape } from "./walkthrough-tools";

/** How long the first Esc waits for a second one. */
export const LEAVE_WINDOW_MS = 1800;

/** Is a menu or popover open that Esc should close first? */
function menuIsOpen(): boolean {
  return document.querySelector('[data-state="open"]:is([data-slot="popover-content"], [role="dialog"], [role="menu"], [role="listbox"])') !== null;
}

/**
 * Overlay shortcuts: X x-ray, F walk or fly, T tape measure, M map, H hide or show the controls (not on a phone), Esc closes what is open and
 * then, pressed twice, leaves. W A S D, arrows and Space belong to walking, so
 * they are never touched. Returns whether the first Esc is waiting for a second.
 */
export function useExploreKeys(enabled: boolean): { leaveArmed: boolean } {
  const [leaveArmed, setLeaveArmed] = useState(false);
  const armed = useRef(false);
  const { leave } = useLeaveExplore();

  useEffect(() => {
    if (!enabled) return;
    let armTimer = 0;
    const disarm = () => {
      window.clearTimeout(armTimer);
      armed.current = false;
      setLeaveArmed(false);
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target) || isComposerTarget(event.target)) return;
      const explore = useExploreStore.getState();

      if (event.key === "Escape") {
        if (explore.pointerLocked) {
          event.preventDefault();
          event.stopImmediatePropagation();
          disarm();
          // A tape in the air goes first, so the person keeps walking with the mouse still captured.
          if (cancelOpenTape()) return;
          document.exitPointerLock?.();
          return;
        }
        if (menuIsOpen()) return;
        if (explore.tool !== "select" || explore.measureFrom || explore.noteDraft) {
          explore.clearTool();
          return;
        }
        if (explore.picked) {
          pickInWalkthrough(null);
          return;
        }
        if (armed.current) {
          disarm();
          leave();
          return;
        }
        armed.current = true;
        setLeaveArmed(true);
        armTimer = window.setTimeout(disarm, LEAVE_WINDOW_MS);
        return;
      }
      if (event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === "x") explore.toggleXray();
      else if (key === "f") explore.setNavMode(explore.navMode === "walk" ? "fly" : "walk");
      else if (key === "t") toggleTape();
      else if (key === "m") useExploreUiStore.getState().toggleMinimap();
      else if (key === "h" && !useExploreUiStore.getState().narrow) useExploreUiStore.getState().toggleClearView();
      else return;
      event.preventDefault();
    };

    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      disarm();
    };
  }, [enabled, leave]);

  return { leaveArmed };
}
