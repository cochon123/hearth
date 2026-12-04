"use client";

import { useEffect } from "react";
import { fetchVillaTools, runVillaBench } from "./villa-bench";

declare global {
  interface Window {
    __HEARTH_PERF_DONE?: boolean;
    __HEARTH_PERF_RESULT?: unknown;
    __HEARTH_PERF_ERROR?: string;
  }
}

export function VillaBenchRunner({ label = "run" }: { label?: string }) {
  useEffect(() => {
    const ac = new AbortController();
    window.__HEARTH_PERF_DONE = false;
    window.__HEARTH_PERF_RESULT = undefined;
    window.__HEARTH_PERF_ERROR = undefined;
    void (async () => {
      try {
        const tools = await fetchVillaTools();
        if (ac.signal.aborted) return;
        const result = await runVillaBench(tools, label, ac.signal);
        if (ac.signal.aborted) return;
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
