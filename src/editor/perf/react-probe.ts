"use client";

type ReactPerfArea = "plan" | "three" | "chat";

declare global {
  interface Window {
    __HEARTH_PERF_REACT_COMMIT?: (area: ReactPerfArea, durationMs: number) => void;
  }
}

export function recordReactPerf(area: ReactPerfArea, durationMs: number): void {
  window.__HEARTH_PERF_REACT_COMMIT?.(area, durationMs);
}
