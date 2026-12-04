/** The finish of the 3D view, in tiers, and when a page steps between them: by how long the GPU takes for a frame. Pure numbers: whoever draws brings the passes. */

/**
 * Finish tiers, best first. Each step down roughly halves the finish's cost;
 * the last draws straight to the screen with the canvas's own smoothing.
 */
export const FINISH_TIERS = [
  { aoSamples: 16, denoiseSamples: 4, multisampling: 4 },
  { aoSamples: 8, denoiseSamples: 4, multisampling: 2 },
  null,
] as const;
export type FinishTier = 0 | 1 | 2;
export const PLAIN_TIER: FinishTier = 2;

/** GPU time per frame above which the finish steps down: 120 a second with room for the page. */
export const FRAME_GPU_BUDGET_MS = 6;
/** GPU time per frame below which there is room to step the finish back up. */
export const FRAME_GPU_ROOM_MS = 3;
/** After this many changes the finish stays put for the page, so it can never seesaw. */
export const MAX_TIER_CHANGES = 6;
/** Frames measured per decision; the first few after a change only warm up. */
export const FRAME_SAMPLES = 36;
export const FRAME_WARMUP = 6;

/** Which finish the next frames should get, given how long the last ones took. */
export function nextFinishTier(tier: FinishTier, medianGpuMs: number, changes: number): FinishTier {
  if (changes >= MAX_TIER_CHANGES) return tier;
  // Far over budget, one step cannot be enough: go straight to the plain finish.
  if (medianGpuMs > FRAME_GPU_BUDGET_MS * 1.5 && tier < PLAIN_TIER) return PLAIN_TIER;
  if (medianGpuMs > FRAME_GPU_BUDGET_MS && tier < PLAIN_TIER) return (tier + 1) as FinishTier;
  if (medianGpuMs < FRAME_GPU_ROOM_MS && tier > 0) return (tier - 1) as FinishTier;
  return tier;
}

