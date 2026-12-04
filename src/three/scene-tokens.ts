/** Geometry + lights. Hover and selection must not appear here — they don't move shadows. */
export function sceneShadowToken(input: {
  activeLevelId: string;
  showAllLevels: boolean;
  activeSystemId: string;
  background: string;
  hiddenSystems: string;
  hiddenElements: string;
}): string {
  return [
    input.activeLevelId,
    input.showAllLevels ? "1" : "0",
    input.activeSystemId,
    input.background,
    input.hiddenSystems,
    input.hiddenElements,
  ].join("|");
}

/**
 * Frame invalidation. Visual-only state (selection) belongs here, not in the
 * shadow token. Hover stays out of both: it repaints through the hovered
 * element alone (see `SceneHoverLabel`).
 */
export function sceneFrameToken(
  shadowToken: string,
  visual: {
    selection: string;
    previewPulse: string;
    agentHighlights: string;
  } | null,
): string {
  if (!visual) return shadowToken;
  return `${shadowToken}|${visual.selection}|${visual.previewPulse}|${visual.agentHighlights}`;
}
