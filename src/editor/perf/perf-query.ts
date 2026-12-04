export const VILLA_PERF_QUERY = "villa";
export const CANVAS_PERF_QUERY = "canvas";
const WORKLOAD_PERF_QUERY = "workload";

function perfQuery(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return new URLSearchParams(window.location.search).get("perf");
  } catch {
    return null;
  }
}

export function isVillaPerfQuery(): boolean {
  return perfQuery() === VILLA_PERF_QUERY;
}

export function isCanvasPerfQuery(): boolean {
  return perfQuery() === CANVAS_PERF_QUERY;
}

export function isWorkloadPerfQuery(): boolean {
  return perfQuery() === WORKLOAD_PERF_QUERY;
}
