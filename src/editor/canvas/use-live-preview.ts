"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { compilerParts, type CompiledHouse } from "@/editor/compiled-house";
import { previewLive } from "@/editor/store";
import { canPreview, compilePreview, noteCost, type Preview } from "./new-plan-preview";

/** How long the last preview stays on screen after the gesture ends without anything committed (an aborted drag): long enough for a commit's own building to arrive, short enough to look like a cancel. */
const HOLD_MS = 300;

/**
 * The building the person's gesture would make (`new-plan-preview.ts`), for as long as they are in the middle of it; null when they are not, when there is nothing to build on, and when the
 * house is too large or has proved too slow to keep up with the pointer (the marks that follow the pointer are the preview there).
 *
 * One frame at a time and the newest wins: the preview for the latest pointer position is made in the next animation frame, and a position that was replaced before its turn is never made.
 * When the gesture ends in an edit the committed building replaces it (`base` changes); when it ends in nothing it is dropped after a moment.
 */
export function useLivePreview(base: CompiledHouse | null, preview: Preview | null): CompiledHouse | null {
  const [shown, setShown] = useState<{ base: CompiledHouse; compiled: CompiledHouse } | null>(null);
  const wanted = useRef<Preview | null>(null);
  const frame = useRef<number | null>(null);
  const hold = useRef<number | null>(null);
  const baseRef = useRef<CompiledHouse | null>(null);
  useLayoutEffect(() => {
    baseRef.current = base;
  }, [base]);

  useEffect(() => {
    wanted.current = preview;
    if (hold.current != null) {
      window.clearTimeout(hold.current);
      hold.current = null;
    }
    if (!preview) {
      if (frame.current != null) {
        window.cancelAnimationFrame(frame.current);
        frame.current = null;
      }
      hold.current = window.setTimeout(() => {
        hold.current = null;
        setShown(null);
      }, HOLD_MS);
      return;
    }
    if (frame.current != null) return;
    frame.current = window.requestAnimationFrame(() => {
      frame.current = null;
      const request = wanted.current;
      const from = baseRef.current;
      const parts = compilerParts();
      if (!request || !parts || !canPreview(from)) return;
      const result = compilePreview(parts, from, previewLive, request);
      if (!result) return;
      noteCost(from.house.id, result.ms);
      setShown({ base: from, compiled: result.compiled });
    });
  }, [preview]);

  useEffect(
    () => () => {
      if (frame.current != null) window.cancelAnimationFrame(frame.current);
      if (hold.current != null) window.clearTimeout(hold.current);
    },
    [],
  );

  // a preview made from a building that has since been replaced is the old building's: the committed one is on screen
  return shown && shown.base === base ? shown.compiled : null;
}
