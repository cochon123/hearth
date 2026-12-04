type OrbitDrawSample = { calls: number; triangles: number };

type OrbitDrawStats = { calls: number; triangles: number; maxCalls: number };

/** Median draw-call sample, so one cheap tick cannot hide a heavier typical frame. */
export function typicalOrbitStats(samples: readonly OrbitDrawSample[]): OrbitDrawStats | null {
  if (samples.length === 0) return null;
  const byCalls = [...samples].sort((a, b) => a.calls - b.calls);
  const mid = byCalls[Math.floor((byCalls.length - 1) / 2)]!;
  const max = byCalls[byCalls.length - 1]!;
  return { calls: mid.calls, triangles: mid.triangles, maxCalls: max.calls };
}
