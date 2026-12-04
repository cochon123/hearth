"use client";

import { useEffect } from "react";
import { runCanvasBench } from "./canvas-bench";

declare global {
  interface Window {
    __HEARTH_PERF_DONE?: boolean;
    __HEARTH_PERF_RESULT?: unknown;
    __HEARTH_PERF_ERROR?: string;
    __HEARTH_PERF_STATUS?: string;
  }
}

function isDemo(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return new URLSearchParams(window.location.search).get("demo") === "1";
  } catch {
    return false;
  }
}

export function CanvasBenchRunner({ label = "canvas" }: { label?: string }) {
  useEffect(() => {
    const ac = new AbortController();
    window.__HEARTH_PERF_DONE = false;
    window.__HEARTH_PERF_RESULT = undefined;
    window.__HEARTH_PERF_ERROR = undefined;
    window.__HEARTH_PERF_STATUS = "boot";
    void (async () => {
      try {
        const result = await runCanvasBench(label, undefined, ac.signal, { demo: isDemo() });
        if (ac.signal.aborted) return;
        window.__HEARTH_PERF_STATUS = "done";
        window.__HEARTH_PERF_RESULT = result;
      } catch (err) {
        if (ac.signal.aborted) return;
        window.__HEARTH_PERF_ERROR = err instanceof Error ? err.message : String(err);
      } finally {
        if (!ac.signal.aborted) window.__HEARTH_PERF_DONE = true;
      }
    })();
    return () => {
      ac.abort();
    };
  }, [label]);
  return null;
}
